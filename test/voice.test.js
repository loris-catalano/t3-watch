import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildTranscriber, dictation, transcriber } from '../bridge/voice.js'
import { session } from '../bridge/session.js'
import { watchServer } from '../bridge/server.js'
import { exchange } from '../watch/app-side/client.js'
import { listener } from '../watch/page/ear.js'
import { packets, silkPacket, simulatedWatch } from './simulated.js'
import { fakeT3 } from './fake.js'

const speech = ms => packets(ms, 'voce')
const quiet = ms => packets(ms, 'silenzio')
const quietLog = { log() {} }
const piece = (offset, bytes, end = false, id = 'a1') => ({ id, offset, data: Buffer.from(bytes).toString('base64'), end })

// Apre una chat nuova e tocca Detta. Da qui il microfono deve partire da solo.
async function dictate(mic) {
  const watch = simulatedWatch(mic)
  watch.page.build()
  watch.click('Nuova chat')
  await watch.advance(0)
  watch.click('casa')
  watch.click('Detta')
  return watch
}

// Le righe di una pagina sono scritte separate: si leggono insieme.
const has = (watch, text) => watch.texts().filter(Boolean).join(' ').includes(text)
const sends = watch => watch.requests.filter(r => r.method === 'audio')

test('ponte: pezzi in ordine, ripetuti, mancanti e finale ripetuto', async () => {
  const heard = []
  const { handle } = dictation(async audio => { heard.push(audio.toString()); return ' ciao ' }, quietLog)
  assert.deepEqual(await handle(piece(0, 'uno')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(0, 'uno')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(6, 'tre')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(3, 'due')), { state: 'audio', next: 6 })
  const last = piece(6, 'tre', true)
  const replies = await Promise.all([handle(last), handle(last)])
  assert.deepEqual([...replies, await handle(last)], Array(3).fill({ state: 'draft', text: 'ciao' }))
  assert.deepEqual(heard, ['unoduetre'])
  // Un pezzo in ritardo dopo la fine non cambia nulla.
  assert.deepEqual(await handle(piece(0, 'uno')), { state: 'audio', next: 9 })
  // Il ponte non conosce questa ripresa: si ricomincia da capo.
  assert.deepEqual(await handle(piece(30, 'x', false, 'b2')), { state: 'audio', next: 0 })
})

test('ponte: id, posizione, dati e dimensioni controllati', async () => {
  let called = 0
  const { handle, pending } = dictation(async () => { called++; return 'x' }, quietLog)
  for (const bad of [
    { id: '../../etc/passwd' }, { id: '' }, { id: 'a'.repeat(21) }, { id: 'A/b' }, { id: ['a'] }, { id: undefined },
    { offset: -1 }, { offset: 1.5 }, { offset: '0' }, { offset: undefined }, { offset: 2 ** 60 },
    { data: 'a' }, { data: 'abc$' }, { data: 'AA==AAAA' }, { data: undefined }, { data: 'A'.repeat(4004) }
  ]) assert.deepEqual(await handle({ ...piece(0, 'uno', true), ...bad }), { error: 'Audio non valido.' })
  assert.equal(pending(), 0)
  let next = 0
  let got, reply
  do {
    reply = await handle(piece(next, Buffer.alloc(3000)))
    next = reply.next
    if (next) got = next
  } while (next)
  assert.equal(reply.error, 'Registrazione troppo lunga.')
  // Anche un minuto a 128 kbit/s deve passare.
  assert.ok(got >= 960000, String(got))
  assert.equal(pending(), 0)
  assert.equal(called, 0)
})

test('ponte: l’audio sparisce dopo trascrizione, errore o abbandono', async () => {
  const lines = []
  const { handle, pending } = dictation(async audio => {
    if (audio.toString() === 'rotto') throw new Error('rotto')
    return 'segreto'
  }, { keep: 30, log: (...args) => lines.push(args.join(' ')) })
  await handle(piece(0, 'uno', true, 'a'))
  const failed = await handle(piece(0, 'rotto', true, 'b'))
  assert.equal(failed.state, 'draft')
  assert.match(failed.error, /trascrivere/)
  assert.equal(pending(), 0)
  // Al massimo tre riprese insieme, e quelle abbandonate scadono.
  for (const id of ['c', 'd', 'e', 'f']) await handle(piece(0, 'uno', false, id))
  assert.equal(pending(), 3)
  await sleep(60)
  assert.equal(pending(), 0)
  assert.equal(lines.length, 2)
  assert.ok(lines.every(line => !line.includes('segreto')))
})

test('ponte: le misure finiscono in una riga, senza testo estraneo', async () => {
  const lines = []
  const { handle } = dictation(async () => 'segreto', { log: (_, line) => lines.push(line) })
  await handle({
    ...piece(0, 'uno', true),
    stats: { end: 'silenzio', start: 320, started: true, grew: true, packets: 512, toc: 72, silk: true, speech: 4000, ear: 80, stopped: false, ms: 1240, sends: 10 }
  })
  assert.match(lines[0], /^Dettatura fine=silenzio avvio=320ms evento_start=sì file_cresce=sì pacchetti=512 silk=sì toc=72 voce=4000ms calcolo=80ms evento_stop=no byte=3 invio=1240ms\/10 trascrizione=\d+ms esito=testo$/)
  await handle({ ...piece(0, 'uno', true, 'b'), stats: { end: 'x\nfinta riga', start: 'ciao', grew: 'boh', packets: {} } })
  assert.match(lines[1], /^Dettatura fine=\? avvio=\?ms evento_start=\? file_cresce=\? pacchetti=\? /)
  // La traccia è facoltativa e si scrive solo se ha la forma giusta.
  for (const trace of ['AB CD', 'A', 'A'.repeat(1401), ['AB'], 'AB\nfinta']) await handle({ ...piece(0, 'uno', true, 'c' + lines.length), stats: { trace } })
  assert.equal(lines.length, 7)
  assert.ok(lines.every(line => line.startsWith('Dettatura')))
})

test('ponte: se la trascrizione è lenta l’orologio può richiederla', async () => {
  let done
  const { handle } = dictation(() => new Promise(resolve => { done = resolve }), { ...quietLog, wait: 10 })
  const last = piece(0, 'uno', true)
  assert.deepEqual(await handle(last), { state: 'audio', next: 3 })
  done('ecco')
  assert.deepEqual(await handle(last), { state: 'draft', text: 'ecco' })
})

test('un pezzo da 3000 byte passa cifrato nel limite del ponte, e senza trascrittore tutto il resto funziona', async t => {
  const key = randomBytes(32).toString('hex')
  const fake = fakeT3()
  const ask = async (voice, request) => {
    const server = watchServer(key, session(fake.agent, voice))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const storage = { getItem(k) { return this[k] }, setItem(k, v) { this[k] = v } }
    const send = async ({ url, ...opts }) => {
      assert.ok(opts.body.length < 24000)
      return { body: await (await fetch(url, opts)).text() }
    }
    return exchange(request, { urls: ['http://127.0.0.1:' + server.address().port], key }, storage, send)
  }
  const stats = { end: 'silenzio', start: 99999, started: true, grew: true, packets: 99999, toc: 255, silk: true, speech: 99999, stopped: true, ms: 99999, sends: 999, error: 'x'.repeat(80), trace: 'z'.repeat(1300) }
  const request = { method: 'audio', ...piece(0, randomBytes(3000), true, 'mj3k2l1abc'), stats }
  const voice = dictation(async audio => String(audio.length), quietLog).handle
  assert.deepEqual(await ask(voice, request), { state: 'draft', text: '3000' })
  assert.equal((await ask(voice, { method: 'menu' })).voice, true)
  const menu = await ask(undefined, { method: 'menu' })
  assert.equal(menu.state, 'menu')
  assert.equal(menu.voice, false)
  assert.ok((await ask(undefined, request)).error)
})

test('il trascrittore riceve l’audio da stdin e, se non si compila, non c’è', async t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'stt')
  assert.equal(transcriber(file), undefined)
  writeFileSync(file, '#!/bin/sh\nprintf \'{"text":"%s"}\' "$(cat)"\n')
  chmodSync(file, 0o700)
  assert.equal(await transcriber(file)(Buffer.from('ciao')), 'ciao')
  writeFileSync(file, '#!/bin/sh\necho "manca il modello" >&2\nexit 1\n')
  await assert.rejects(transcriber(file)(Buffer.from('ciao')), /^Error: manca il modello$/)
  writeFileSync(join(dir, 'rotto.swift'), 'questo non è Swift')
  assert.equal(buildTranscriber(file, join(dir, 'rotto.swift')), undefined)
  assert.ok(!existsSync(file))
})

test('voce e silenzio si riconoscono anche da pezzi spezzati a caso', () => {
  const bytes = Uint8Array.from([...quiet(400), ...speech(1000), ...quiet(1200), ...speech(600), ...quiet(2000)].flat())
  const traces = new Set()
  for (const step of [1, 7, 54, 1000, bytes.length]) {
    const ear = listener()
    for (let i = 0; i < bytes.length; i += step) ear.feed(bytes.slice(i, i + step))
    assert.equal(ear.packets, 260)
    assert.equal(ear.ms, 5200)
    assert.equal(ear.toc, 0x48)
    assert.ok(ear.silk)
    assert.equal(ear.speechMs, 1600)
    // Due secondi di pausa, più un blocco di tolleranza.
    assert.equal(ear.silenceMs, 2100)
    traces.add(ear.trace)
  }
  // Due caratteri ogni 100 ms: volume, e voce con vocali.
  assert.equal(traces.size, 1)
  assert.match([...traces][0], /^(.A){4}(.j){10}(.A){12}(.j){6}(.A){20}$/)
  // Un colpo isolato non è voce.
  const bump = listener()
  bump.feed(Uint8Array.from([...quiet(400), ...speech(60), ...quiet(400)].flat()))
  assert.ok(bump.speechMs < 200)
})

test('una pausa si sente anche con altra gente che parla più lontano, e il volume conta solo rispetto a chi detta', () => {
  const far = ms => packets(ms, 'fondo')
  const hear = (...parts) => { const ear = listener(); ear.feed(Uint8Array.from(parts.flat(2))); return ear }
  // Il bit di voce resta acceso per tutto il tempo.
  assert.equal(hear(far(400), speech(4000), far(2000)).silenceMs, 2100)
  // Una pausa di 1,2 secondi resta tale, e una parola la interrompe.
  assert.equal(hear(speech(2000), far(1200), speech(300)).silenceMs, 100)
  // Un colpo di tosse lontano dentro la pausa non la azzera.
  assert.equal(hear(speech(3000), far(1000), speech(100), far(900)).silenceMs, 2000)
  // Se parlano tutti allo stesso volume non c'è pausa: meglio il tocco.
  assert.ok(hear(far(6000)).silenceMs < 200)
})

test('pacchetti che non si sanno leggere spengono la pausa automatica', () => {
  const frame = packet => [0, 0, 0, packet.length, 0, 0, 0, 0, ...packet]
  const voice = silkPacket()
  // Con il riempimento il contenuto è lo stesso.
  const padded = [0x4b, 0x41, 3, ...voice.slice(1), 0, 0, 0]
  const ear = listener()
  ear.feed(Uint8Array.from(Array(50).fill(frame(padded)).flat()))
  assert.ok(ear.silk && ear.speechMs === 1000)
  const others = [
    silkPacket({ copy: true }), // frame precedente ripetuto
    [0x40, ...voice.slice(1)], [0x50, ...voice.slice(1)], [0x28, ...voice.slice(1)], // 10 ms, 40 ms, banda stretta
    [0x4c, ...voice.slice(1)], [0x49, ...voice.slice(1)], [0x4b, 2, ...voice.slice(1)], // stereo, due frame
    [0x98, ...voice.slice(1)], [0x48], [0x4b, 0x41, 255]
  ]
  for (const other of [...others.map(frame), [...Buffer.from('OggS non è il formato giusto')]]) {
    const ear = listener()
    ear.feed(Uint8Array.from([...speech(1000).flat(), ...other, ...quiet(3000).flat()]))
    assert.equal(ear.silk, false, String(other))
    assert.ok(ear.silenceMs < 200)
  }
})

test('in un posto rumoroso la ripresa si ferma da sola, e la traccia finisce nel registro', async () => {
  const far = ms => packets(ms, 'fondo')
  const watch = await dictate({ audio: [...far(300), ...speech(1500), ...far(1200), ...speech(1000), ...far(60000)] })
  await watch.advance(9000)
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.ok(took >= 5900 && took <= 6600, String(took))
  assert.ok(has(watch, 'ciao mondo'))
  assert.match(watch.lines[0], /fine=silenzio/)
  assert.match(watch.lines[1], /^Traccia [A-Za-z0-9+/]{110,130}$/)
  // Anche un minuto intero sta nei limiti.
  const long = await dictate({ audio: speech(70000) })
  await long.advance(65000)
  assert.ok(long.lines[1].length > 1150 && long.lines[1].length < 1320, String(long.lines[1].length))
})

test('Detta registra subito, una pausa di 1,2 s non taglia, 2 s di silenzio chiudono, e nulla parte senza Invia', async () => {
  const audio = [...speech(1500), ...quiet(1200), ...speech(1000), ...quiet(20000)]
  const watch = await dictate({ audio, stopEvent: true, text: 'ciao mondo' })
  assert.equal(watch.log.starts.length, 1)
  watch.verifyRound()
  await watch.advance(500)
  assert.ok(has(watch, 'Ti ascolto'))
  assert.equal(watch.log.buzz, 1)
  watch.verifyRound()
  await watch.advance(2100)
  assert.equal(watch.log.stops.length, 0)
  await watch.advance(2400)
  // Il segnale che sta per chiudere arriva un secondo prima.
  assert.ok(has(watch, 'Sto per finire'))
  assert.equal(watch.log.stops.length, 0)
  watch.verifyRound()
  await watch.advance(3000)
  assert.equal(watch.log.stops.length, 1)
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.ok(took >= 5600 && took <= 6300, String(took))
  assert.ok(has(watch, 'ciao mondo') && has(watch, 'Invia'))
  watch.verifyRound()
  // L'audio è arrivato intero, in gran parte già durante la ripresa.
  assert.deepEqual([...watch.heard[0]], audio.slice(0, Math.floor(took / 20)).flat())
  assert.ok(sends(watch).length >= 4)
  assert.match(watch.lines[0], /fine=silenzio .*evento_start=sì file_cresce=sì .*silk=sì .*evento_stop=sì .*esito=testo/)
  assert.equal(watch.log.file, undefined)
  assert.ok(watch.requests.every(r => r.method !== 'ask'))
  watch.click('Invia')
  assert.equal(watch.requests.at(-1).text, 'ciao mondo')
  assert.equal(watch.requests.at(-1).project, 'p0')
})

test('se il file non cresce, i pacchetti non sono SILK o il microfono è muto di eventi, si finisce col tocco', async () => {
  const audio = [...speech(1000), ...quiet(60000)]
  for (const mic of [{ audio, grows: false }, { audio: packets(61000, 'celt') }, { audio, grows: false, events: false }]) {
    const watch = await dictate(mic)
    await watch.advance(15000)
    assert.ok(has(watch, 'Ti ascolto') && has(watch, 'Tocca quando hai finito'))
    assert.equal(watch.log.stops.length, 0)
    watch.touch()
    assert.ok(has(watch, 'Trascrivo'))
    await watch.advance(1500)
    assert.ok(has(watch, 'ciao mondo'), JSON.stringify(watch.texts()))
    assert.ok(watch.heard[0].length > 30000)
    assert.match(watch.lines[0], mic.grows === false ? /fine=tocco .*file_cresce=no/ : /fine=tocco .*file_cresce=sì .*silk=no/)
  }
})

test('dopo 60 secondi la ripresa si chiude da sola', async () => {
  const watch = await dictate({ audio: speech(70000) })
  await watch.advance(55000)
  assert.ok(has(watch, 'Ancora 5 s') || has(watch, 'Ancora 6 s'))
  await watch.advance(8000)
  assert.equal(watch.log.stops[0] - watch.log.starts[0] <= 60500, true)
  assert.ok(has(watch, 'ciao mondo'))
  assert.match(watch.lines[0], /fine=tempo/)
})

test('sei secondi senza voce: si ferma, lo dice, e si può riprovare o usare la voce di sistema', async () => {
  const watch = await dictate({ audio: quiet(60000), text: '' })
  await watch.advance(5500)
  assert.equal(watch.log.stops.length, 0)
  await watch.advance(2500)
  assert.equal(watch.log.stops.length, 1)
  assert.ok(has(watch, 'Non ho sentito parole'))
  watch.verifyRound()
  // La seconda ripresa aspetta almeno 2 secondi dalla prima.
  watch.click('Riprova')
  await watch.advance(2500)
  assert.equal(watch.log.starts.length, 2)
  assert.ok(watch.log.starts[1] - watch.log.stops[0] >= 2000)
  await watch.advance(8000)
  watch.click('Voce di sistema')
  await watch.advance(2500)
  assert.equal(watch.keyboard().inputType, 4)
  watch.keyboard().onComplete(null, { data: 'detto al sistema' })
  assert.ok(has(watch, 'detto al sistema'))
})

test('microfono che non parte, negato o vuoto, e Mac che non trascrive: messaggio e vie d’uscita', async () => {
  const cases = [
    [{ start: 'mai' }, /non parte/, /fine=muto .*evento_start=no .*byte=0 .*esito=vuoto/],
    [{ start: false }, /non parte/, /fine=muto/],
    [{ audio: [] }, /non ha registrato/, /fine=tocco .*byte=0/],
    [{ denied: true }, /non disponibile/, /fine=negato .*byte=0 .*errore=crea: PERMISSION DENIED device:os.mic$/],
    [{ audio: [...speech(1000), ...quiet(9000)], text: new Error('rotto') }, /Mac non è riuscito/, /esito=errore/]
  ]
  for (const [mic, message, line] of cases) {
    const watch = await dictate(mic)
    await watch.advance(5000)
    if (has(watch, 'Ti ascolto')) watch.touch()
    await watch.advance(5000)
    assert.ok(watch.texts().some(text => message.test(text)), message + JSON.stringify(watch.texts()))
    assert.ok(has(watch, 'Riprova') && has(watch, 'Voce di sistema'))
    watch.verifyRound()
    if (line) assert.match(watch.lines[0], line)
    assert.equal(watch.log.stops.length, mic.denied ? 0 : 1)
    watch.click('Indietro')
    assert.ok(has(watch, 'Scrivi'))
  }
})

test('Annulla non manda il testo, libera il microfono e torna indietro', async () => {
  for (const after of [300, 3000]) {
    const watch = await dictate({ audio: speech(60000) })
    await watch.advance(after)
    watch.click('Annulla')
    assert.ok(has(watch, 'Scrivi'))
    // Una nuova ripresa aspetta la chiusura della prima.
    watch.click('Detta')
    assert.ok(has(watch, 'Preparo il microfono'))
    watch.verifyRound()
    assert.equal(watch.log.starts.length, 1)
    await watch.advance(4500)
    assert.equal(watch.log.stops.length, 1)
    assert.ok(watch.log.stops[0] - watch.log.starts[0] >= 1000)
    assert.equal(watch.log.starts.length, 2)
    assert.ok(watch.log.starts[1] - watch.log.stops[0] >= 2000)
    assert.equal(watch.heard.length, 0)
  }
})

test('Annulla mentre trascrive scarta anche il testo in arrivo', async () => {
  for (const after of [0, 100, 600]) {
    const watch = await dictate({ audio: speech(60000), stopEvent: true })
    await watch.advance(3000)
    watch.touch()
    await watch.advance(after)
    if (has(watch, 'Trascrivo')) watch.click('Annulla')
    else continue
    assert.ok(has(watch, 'Scrivi'))
    await watch.advance(5000)
    assert.ok(has(watch, 'Scrivi') && !has(watch, 'ciao mondo'))
    assert.equal(watch.log.stops.length, 1)
    assert.equal(watch.log.file, undefined)
    assert.ok(watch.idle())
  }
})

test('chiudere l’app durante la ripresa ferma il microfono e ogni timer', async () => {
  for (const after of [0, 100, 3000]) {
    const watch = await dictate({ audio: speech(60000) })
    await watch.advance(after)
    watch.page.onDestroy()
    assert.equal(watch.log.stops.length, 1)
    await watch.advance(after ? 200 : 0)
    const count = watch.requests.length
    await watch.advance(10000)
    assert.ok(watch.idle())
    assert.equal(watch.requests.length, count)
    assert.equal(watch.log.stops.length, 1)
  }
})

test('rete assente: l’audio resta sull’orologio e Riprova lo rimanda senza dettare di nuovo', async () => {
  const watch = await dictate({ audio: [...speech(3000), ...quiet(9000)] })
  const { request } = watch.page
  watch.page.request = async piece => piece.method === 'audio' ? { error: 'Mac non raggiungibile.' } : request(piece)
  await watch.advance(10000)
  assert.ok(has(watch, 'Mac non raggiungibile'))
  watch.page.request = request
  watch.click('Riprova')
  assert.ok(has(watch, 'Trascrivo'))
  await watch.advance(100)
  assert.ok(has(watch, 'ciao mondo'))
  assert.equal(watch.log.starts.length, 1)
})

test('+ Detta aggiunge parole alla bozza, e Annulla la lascia com’era', async () => {
  const mic = { audio: [...speech(1000), ...quiet(9000)], text: 'prima parte' }
  const watch = await dictate(mic)
  await watch.advance(5000)
  watch.verifyRound()
  mic.text = 'seconda parte'
  watch.click('+ Detta')
  await watch.advance(8000)
  assert.ok(has(watch, 'prima parte seconda parte'))
  watch.click('+ Detta')
  await watch.advance(3000)
  watch.click('Annulla')
  assert.ok(has(watch, 'prima parte seconda parte') && has(watch, 'Invia'))
  mic.text = 'x'.repeat(1990)
  await watch.advance(5000)
  watch.click('+ Detta')
  await watch.advance(8000)
  // Bozza lunga: inizia in prima pagina, le azioni stanno in fondo.
  assert.ok(has(watch, 'prima parte seconda parte') && !has(watch, 'Invia'))
  watch.toEnd()
  watch.verifyRound()
  assert.ok(has(watch, 'Invia'))
  // Oltre il limite la bozza di prima resta raggiungibile, anche dopo una modifica ancora troppo lunga.
  watch.click('+ Detta')
  await watch.advance(8000)
  assert.ok(has(watch, 'Troppo lungo') && has(watch, '3000'))
  watch.verifyRound()
  watch.click('Modifica')
  assert.equal(watch.keyboard().text.length, 4007)
  watch.keyboard().onComplete(null, { data: 'y'.repeat(3001) })
  assert.ok(has(watch, 'Troppo lungo'))
  watch.click('Indietro')
  assert.ok(has(watch, 'prima parte seconda parte'))
  // Lo stesso quando è la tastiera ad allungare troppo una bozza valida.
  watch.toEnd()
  watch.click('Modifica')
  watch.keyboard().onComplete(null, { data: 'y'.repeat(3001) })
  watch.click('Indietro')
  watch.toEnd()
  watch.click('Invia')
  assert.equal(watch.requests.at(-1).text, 'prima parte seconda parte ' + 'x'.repeat(1990))
})

test('tre riprese di fila nella stessa sessione usano un solo registratore', async () => {
  const mic = { audio: [...speech(1000), ...quiet(9000)], stopEvent: true, text: 'prima' }
  const watch = await dictate(mic)
  await watch.advance(5000)
  assert.ok(has(watch, 'prima') && has(watch, 'Invia'))
  mic.text = 'seconda'
  watch.click('+ Detta')
  await watch.advance(8000)
  assert.ok(has(watch, 'prima seconda'), JSON.stringify(watch.texts()))
  watch.click('Annulla')
  watch.page.startScreen()
  watch.click('Chat')
  await watch.advance(0)
  watch.tap('0')
  await watch.advance(0)
  watch.toEnd()
  watch.click('Rispondi')
  mic.text = 'terza'
  watch.click('Detta')
  await watch.advance(8000)
  assert.ok(has(watch, 'terza') && has(watch, 'Invia'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.creates, 1)
  assert.ok(watch.lines.filter(line => line.includes('fine=silenzio') && !line.includes('errore=')).length === 3, watch.lines.join('\n'))
})

test('registratore guasto: un solo nuovo tentativo, e il registro dice quale passo e perché', async () => {
  const audio = [...speech(1000), ...quiet(9000)]
  const broken = new Error('Percorso <non> valido: “voce” ' + 'x'.repeat(200))
  // Guasto una volta: si riparte da soli con un registratore nuovo.
  const mic = { audio, broken: [broken] }
  let watch = await dictate(mic)
  await watch.advance(6000)
  assert.ok(has(watch, 'ciao mondo'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.creates, 2)
  assert.match(watch.lines[0], /fine=silenzio .* errore=formato: Percorso non valido: voce x+$/)
  assert.ok(watch.lines[0].split('errore=')[1].length <= 80)
  // Guasto due volte: messaggio, nessun altro tentativo, e Riprova funziona.
  Object.assign(mic, { broken: [broken, null] })
  watch = await dictate(mic)
  await watch.advance(10000)
  assert.ok(has(watch, 'Microfono non disponibile'))
  assert.equal(watch.log.creates, 2)
  assert.ok(watch.idle())
  assert.match(watch.lines[0], /fine=negato .*byte=0 .*errore=formato: null$/)
  watch.click('Riprova')
  await watch.advance(6000)
  assert.ok(has(watch, 'ciao mondo'))
  // Uscire mentre aspetta il nuovo tentativo non riaccende il microfono.
  for (const leave of [w => w.click('Annulla'), w => w.page.onDestroy()]) {
    watch = await dictate({ audio, broken: [broken] })
    await watch.advance(100)
    leave(watch)
    await watch.advance(8000)
    assert.equal(watch.log.starts.length, 0)
    assert.ok(watch.idle())
  }
})

test('START e stato mai arrivati: se l’audio compare solo alla chiusura si trascrive lo stesso', async () => {
  const watch = await dictate({ start: 'zitto', grows: false, audio: speech(60000) })
  await watch.advance(2900)
  assert.ok(has(watch, 'Apro il microfono'))
  await watch.advance(3000)
  assert.ok(has(watch, 'ciao mondo') && has(watch, 'Invia'), JSON.stringify(watch.texts()))
  assert.match(watch.lines[0], /fine=muto .*evento_start=no file_cresce=no .*esito=testo/)
})

test('il ponte ha dimenticato la ripresa: un solo Riprova la rimanda tutta', async () => {
  const audio = [...speech(8000), ...quiet(9000)]
  const watch = await dictate({ audio })
  const { request } = watch.page
  await watch.advance(5000)
  watch.page.request = async () => ({ error: 'Mac non raggiungibile.' })
  await watch.advance(12000)
  assert.ok(has(watch, 'Mac non raggiungibile'))
  assert.ok(sends(watch).at(-1).offset >= 9000)
  const heard = []
  const restarted = dictation(async bytes => { heard.push(bytes); return 'tutto' }, quietLog)
  watch.page.request = piece => piece.method === 'audio' ? restarted.handle(JSON.parse(JSON.stringify(piece))) : request(piece)
  watch.click('Riprova')
  await watch.advance(100)
  assert.ok(has(watch, 'tutto') && has(watch, 'Invia'), JSON.stringify(watch.texts()))
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.deepEqual([...heard[0]], audio.slice(0, Math.floor(took / 20)).flat())
})

test('un ponte che non tiene nulla non fa ritentare all’infinito', async () => {
  // Risponde sempre da capo, oppure accetta il primo pezzo e poi dimentica.
  for (const next of [() => 0, piece => piece.offset ? 0 : 3000]) {
    const watch = await dictate({ audio: [...speech(3000), ...quiet(9000)] })
    let count = 0
    watch.page.request = async piece => {
      // Un ciclo infinito di risposte immediate bloccherebbe anche la prova.
      if (++count > 200) return new Promise(() => {})
      return { state: 'audio', next: next(piece) }
    }
    await watch.advance(12000)
    for (let tap = 0; tap < 2; tap++) {
      assert.ok(has(watch, 'Audio non inviato'), JSON.stringify(watch.texts()))
      assert.ok(watch.idle())
      count = 0
      watch.click('Riprova')
      await watch.advance(5000)
      assert.ok(count > 1 && count < 20, String(count))
    }
  }
})

test('annullare la voce di sistema riporta alla bozza o alla scelta, mai a un’attesa', async () => {
  const mic = { audio: quiet(60000), text: '' }
  const watch = await dictate(mic)
  await watch.advance(8000)
  watch.click('Voce di sistema')
  if (!watch.keyboard()) assert.ok(has(watch, 'Preparo il microfono'))
  await watch.advance(2500)
  watch.keyboard().onCancel()
  assert.ok(!has(watch, 'Preparo il microfono') && has(watch, 'Detta') && has(watch, 'Scrivi'), JSON.stringify(watch.texts()))
  watch.click('Scrivi')
  watch.keyboard().onComplete(null, { data: 'la mia bozza' })
  watch.click('+ Detta')
  await watch.advance(10000)
  watch.click('Voce di sistema')
  await watch.advance(2500)
  watch.keyboard().onCancel()
  assert.ok(has(watch, 'la mia bozza') && has(watch, 'Invia'))
})

test('ogni pezzo inviato tiene acceso lo schermo', async () => {
  const watch = await dictate({ audio: speech(60000), grows: false })
  const { request } = watch.page
  const bright = []
  watch.page.request = piece => {
    if (piece.method === 'audio') bright.push(watch.page.bright)
    watch.page.bright = 0
    return request(piece)
  }
  await watch.advance(20000)
  watch.touch()
  await watch.advance(5000)
  assert.ok(bright.length > 10 && bright.every(ms => ms === 60000), String(bright))
})

test('un errore del ponte durante la ripresa si vede alla fine, e si può ridettare', async () => {
  const watch = await dictate({ audio: [...speech(4000), ...quiet(20000)] })
  watch.page.request = async () => ({ state: 'draft', text: '', error: 'Registrazione troppo lunga.' })
  await watch.advance(3000)
  assert.ok(has(watch, 'Ti ascolto'))
  watch.touch()
  assert.ok(has(watch, 'Trascrivo'))
  await watch.advance(3000)
  assert.ok(has(watch, 'Registrazione troppo lunga') && has(watch, 'Riprova'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.file, undefined)
  watch.click('Riprova')
  await watch.advance(2500)
  assert.equal(watch.log.starts.length, 2)
})
