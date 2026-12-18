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

const speech = ms => packets(ms, 'voice')
const quiet = ms => packets(ms, 'silence')
const quietLog = { log() {} }
const piece = (offset, bytes, end = false, id = 'a1') => ({ id, offset, data: Buffer.from(bytes).toString('base64'), end })

// Opens a new chat and taps Dictate. From here the microphone must start by itself.
async function dictate(mic) {
  const watch = simulatedWatch(mic)
  watch.page.build()
  watch.click('New chat')
  await watch.advance(0)
  watch.click('home')
  watch.click('Dictate')
  return watch
}

// The lines of a page are written separately: read them together.
const has = (watch, text) => watch.texts().filter(Boolean).join(' ').includes(text)
const sends = watch => watch.requests.filter(r => r.method === 'audio')

test('bridge: pieces in order, repeated, missing and repeated final', async () => {
  const heard = []
  const { handle } = dictation(async audio => { heard.push(audio.toString()); return ' hello ' }, quietLog)
  assert.deepEqual(await handle(piece(0, 'one')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(0, 'one')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(6, 'six')), { state: 'audio', next: 3 })
  assert.deepEqual(await handle(piece(3, 'two')), { state: 'audio', next: 6 })
  const last = piece(6, 'six', true)
  const replies = await Promise.all([handle(last), handle(last)])
  assert.deepEqual([...replies, await handle(last)], Array(3).fill({ state: 'draft', text: 'hello' }))
  assert.deepEqual(heard, ['onetwosix'])
  // A late piece after the end changes nothing.
  assert.deepEqual(await handle(piece(0, 'one')), { state: 'audio', next: 9 })
  // The bridge does not know this recording: start over.
  assert.deepEqual(await handle(piece(30, 'x', false, 'b2')), { state: 'audio', next: 0 })
})

test('bridge: id, position, data and sizes are checked', async () => {
  let called = 0
  const { handle, pending } = dictation(async () => { called++; return 'x' }, quietLog)
  for (const bad of [
    { id: '../../etc/passwd' }, { id: '' }, { id: 'a'.repeat(21) }, { id: 'A/b' }, { id: ['a'] }, { id: undefined },
    { offset: -1 }, { offset: 1.5 }, { offset: '0' }, { offset: undefined }, { offset: 2 ** 60 },
    { data: 'a' }, { data: 'abc$' }, { data: 'AA==AAAA' }, { data: undefined }, { data: 'A'.repeat(4004) }
  ]) assert.deepEqual(await handle({ ...piece(0, 'one', true), ...bad }), { error: 'Invalid audio.' })
  assert.equal(pending(), 0)
  let next = 0
  let got, reply
  do {
    reply = await handle(piece(next, Buffer.alloc(3000)))
    next = reply.next
    if (next) got = next
  } while (next)
  assert.equal(reply.error, 'Recording too long.')
  // Even one minute at 128 kbit/s must go through.
  assert.ok(got >= 960000, String(got))
  assert.equal(pending(), 0)
  assert.equal(called, 0)
})

test('bridge: the audio disappears after transcription, error or abandonment', async () => {
  const lines = []
  const { handle, pending } = dictation(async audio => {
    if (audio.toString() === 'broken') throw new Error('broken')
    return 'secret'
  }, { keep: 30, log: (...args) => lines.push(args.join(' ')) })
  await handle(piece(0, 'one', true, 'a'))
  const failed = await handle(piece(0, 'broken', true, 'b'))
  assert.equal(failed.state, 'draft')
  assert.match(failed.error, /transcribe/)
  assert.equal(pending(), 0)
  // At most three recordings at once, and abandoned ones expire.
  for (const id of ['c', 'd', 'e', 'f']) await handle(piece(0, 'one', false, id))
  assert.equal(pending(), 3)
  await sleep(60)
  assert.equal(pending(), 0)
  assert.equal(lines.length, 2)
  assert.ok(lines.every(line => !line.includes('secret')))
})

test('bridge: measurements end up in one line, with no stray text', async () => {
  const lines = []
  const { handle } = dictation(async () => 'secret', { log: (_, line) => lines.push(line) })
  await handle({
    ...piece(0, 'one', true),
    stats: { end: 'silence', start: 320, started: true, grew: true, packets: 512, toc: 72, silk: true, speech: 4000, ear: 80, stopped: false, ms: 1240, sends: 10 }
  })
  assert.match(lines[0], /^Dictation end=silence startup=320ms start_event=yes file_grows=yes packets=512 silk=yes toc=72 speech=4000ms compute=80ms stop_event=no bytes=3 upload=1240ms\/10 transcription=\d+ms result=text$/)
  await handle({ ...piece(0, 'one', true, 'b'), stats: { end: 'x\nfake line', start: 'hello', grew: 'dunno', packets: {} } })
  assert.match(lines[1], /^Dictation end=\? startup=\?ms start_event=\? file_grows=\? packets=\? /)
  // The trace is optional and is written only if it has the right shape.
  for (const trace of ['AB CD', 'A', 'A'.repeat(1401), ['AB'], 'AB\nfake']) await handle({ ...piece(0, 'one', true, 'c' + lines.length), stats: { trace } })
  assert.equal(lines.length, 7)
  assert.ok(lines.every(line => line.startsWith('Dictation')))
})

test('bridge: if transcription is slow the watch can ask for it again', async () => {
  let done
  const { handle } = dictation(() => new Promise(resolve => { done = resolve }), { ...quietLog, wait: 10 })
  const last = piece(0, 'one', true)
  assert.deepEqual(await handle(last), { state: 'audio', next: 3 })
  done('here')
  assert.deepEqual(await handle(last), { state: 'draft', text: 'here' })
})

test('a 3000-byte piece passes encrypted within the bridge limit, and without a transcriber everything else works', async t => {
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
  const stats = { end: 'silence', start: 99999, started: true, grew: true, packets: 99999, toc: 255, silk: true, speech: 99999, stopped: true, ms: 99999, sends: 999, error: 'x'.repeat(80), trace: 'z'.repeat(1300) }
  const request = { method: 'audio', ...piece(0, randomBytes(3000), true, 'mj3k2l1abc'), stats }
  const voice = dictation(async audio => String(audio.length), quietLog).handle
  assert.deepEqual(await ask(voice, request), { state: 'draft', text: '3000' })
  assert.equal((await ask(voice, { method: 'menu' })).voice, true)
  const menu = await ask(undefined, { method: 'menu' })
  assert.equal(menu.state, 'menu')
  assert.equal(menu.voice, false)
  assert.ok((await ask(undefined, request)).error)
})

test('the transcriber receives audio from stdin and, if it does not compile, is absent', async t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'stt')
  assert.equal(transcriber(file), undefined)
  writeFileSync(file, '#!/bin/sh\nprintf \'{"text":"%s"}\' "$(cat)"\n')
  chmodSync(file, 0o700)
  assert.equal(await transcriber(file)(Buffer.from('hello')), 'hello')
  writeFileSync(file, '#!/bin/sh\necho "model missing" >&2\nexit 1\n')
  await assert.rejects(transcriber(file)(Buffer.from('hello')), /^Error: model missing$/)
  writeFileSync(join(dir, 'broken.swift'), 'this is not Swift')
  assert.equal(buildTranscriber(file, join(dir, 'broken.swift')), undefined)
  assert.ok(!existsSync(file))
})

test('voice and silence are recognized even from randomly split pieces', () => {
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
    // Two seconds of pause, plus a block of tolerance.
    assert.equal(ear.silenceMs, 2100)
    traces.add(ear.trace)
  }
  // Two characters every 100 ms: volume, and voice with vowels.
  assert.equal(traces.size, 1)
  assert.match([...traces][0], /^(.A){4}(.j){10}(.A){12}(.j){6}(.A){20}$/)
  // An isolated bump is not voice.
  const bump = listener()
  bump.feed(Uint8Array.from([...quiet(400), ...speech(60), ...quiet(400)].flat()))
  assert.ok(bump.speechMs < 200)
})

test('a pause is heard even with other people talking farther away, and volume counts only relative to the person dictating', () => {
  const far = ms => packets(ms, 'background')
  const hear = (...parts) => { const ear = listener(); ear.feed(Uint8Array.from(parts.flat(2))); return ear }
  // The voice bit stays on the whole time.
  assert.equal(hear(far(400), speech(4000), far(2000)).silenceMs, 2100)
  // A 1.2-second pause stays as such, and a word interrupts it.
  assert.equal(hear(speech(2000), far(1200), speech(300)).silenceMs, 100)
  // A distant cough inside the pause does not reset it.
  assert.equal(hear(speech(3000), far(1000), speech(100), far(900)).silenceMs, 2000)
  // If everyone speaks at the same volume there is no pause: better the tap.
  assert.ok(hear(far(6000)).silenceMs < 200)
})

test('packets that cannot be read turn off the automatic pause', () => {
  const frame = packet => [0, 0, 0, packet.length, 0, 0, 0, 0, ...packet]
  const voice = silkPacket()
  // With padding the content is the same.
  const padded = [0x4b, 0x41, 3, ...voice.slice(1), 0, 0, 0]
  const ear = listener()
  ear.feed(Uint8Array.from(Array(50).fill(frame(padded)).flat()))
  assert.ok(ear.silk && ear.speechMs === 1000)
  const others = [
    silkPacket({ copy: true }), // previous frame repeated
    [0x40, ...voice.slice(1)], [0x50, ...voice.slice(1)], [0x28, ...voice.slice(1)], // 10 ms, 40 ms, narrow band
    [0x4c, ...voice.slice(1)], [0x49, ...voice.slice(1)], [0x4b, 2, ...voice.slice(1)], // stereo, two frames
    [0x98, ...voice.slice(1)], [0x48], [0x4b, 0x41, 255]
  ]
  for (const other of [...others.map(frame), [...Buffer.from('OggS is not the right format')]]) {
    const ear = listener()
    ear.feed(Uint8Array.from([...speech(1000).flat(), ...other, ...quiet(3000).flat()]))
    assert.equal(ear.silk, false, String(other))
    assert.ok(ear.silenceMs < 200)
  }
})

test('in a noisy place the recording stops by itself, and the trace ends up in the log', async () => {
  const far = ms => packets(ms, 'background')
  const watch = await dictate({ audio: [...far(300), ...speech(1500), ...far(1200), ...speech(1000), ...far(60000)] })
  await watch.advance(9000)
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.ok(took >= 5900 && took <= 6600, String(took))
  assert.ok(has(watch, 'hello world'))
  assert.match(watch.lines[0], /end=silence/)
  assert.match(watch.lines[1], /^Trace [A-Za-z0-9+/]{110,130}$/)
  // Even a whole minute fits within the limits.
  const long = await dictate({ audio: speech(70000) })
  await long.advance(65000)
  assert.ok(long.lines[1].length > 1150 && long.lines[1].length < 1320, String(long.lines[1].length))
})

test('Dictate records right away, a 1.2 s pause does not cut, 2 s of silence closes, and nothing is sent without Send', async () => {
  const audio = [...speech(1500), ...quiet(1200), ...speech(1000), ...quiet(20000)]
  const watch = await dictate({ audio, stopEvent: true, text: 'hello world' })
  assert.equal(watch.log.starts.length, 1)
  watch.verifyRound()
  await watch.advance(500)
  assert.ok(has(watch, 'Listening'))
  assert.equal(watch.log.buzz, 1)
  watch.verifyRound()
  await watch.advance(2100)
  assert.equal(watch.log.stops.length, 0)
  await watch.advance(2400)
  // The signal that it is about to close arrives one second earlier.
  assert.ok(has(watch, 'Almost done'))
  assert.equal(watch.log.stops.length, 0)
  watch.verifyRound()
  await watch.advance(3000)
  assert.equal(watch.log.stops.length, 1)
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.ok(took >= 5600 && took <= 6300, String(took))
  assert.ok(has(watch, 'hello world') && has(watch, 'Send'))
  watch.verifyRound()
  // The audio arrived whole, largely already during recording.
  assert.deepEqual([...watch.heard[0]], audio.slice(0, Math.floor(took / 20)).flat())
  assert.ok(sends(watch).length >= 4)
  assert.match(watch.lines[0], /end=silence .*start_event=yes file_grows=yes .*silk=yes .*stop_event=yes .*result=text/)
  assert.equal(watch.log.file, undefined)
  assert.ok(watch.requests.every(r => r.method !== 'ask'))
  watch.click('Send')
  assert.equal(watch.requests.at(-1).text, 'hello world')
  assert.equal(watch.requests.at(-1).project, 'p0')
})

test('if the file does not grow, the packets are not SILK or the microphone has no events, it ends with a tap', async () => {
  const audio = [...speech(1000), ...quiet(60000)]
  for (const mic of [{ audio, grows: false }, { audio: packets(61000, 'celt') }, { audio, grows: false, events: false }]) {
    const watch = await dictate(mic)
    await watch.advance(15000)
    assert.ok(has(watch, 'Listening') && has(watch, 'Tap when you are done'))
    assert.equal(watch.log.stops.length, 0)
    watch.touch()
    assert.ok(has(watch, 'Transcribing'))
    await watch.advance(1500)
    assert.ok(has(watch, 'hello world'), JSON.stringify(watch.texts()))
    assert.ok(watch.heard[0].length > 30000)
    assert.match(watch.lines[0], mic.grows === false ? /end=touch .*file_grows=no/ : /end=touch .*file_grows=yes .*silk=no/)
  }
})

test('after 60 seconds the recording closes by itself', async () => {
  const watch = await dictate({ audio: speech(70000) })
  await watch.advance(55000)
  assert.ok(has(watch, '5 s left') || has(watch, '6 s left'))
  await watch.advance(8000)
  assert.equal(watch.log.stops[0] - watch.log.starts[0] <= 60500, true)
  assert.ok(has(watch, 'hello world'))
  assert.match(watch.lines[0], /end=timeout/)
})

test('six seconds without voice: it stops, says so, and you can retry or use the system voice', async () => {
  const watch = await dictate({ audio: quiet(60000), text: '' })
  await watch.advance(5500)
  assert.equal(watch.log.stops.length, 0)
  await watch.advance(2500)
  assert.equal(watch.log.stops.length, 1)
  assert.ok(has(watch, 'I didn’t hear any words'))
  watch.verifyRound()
  // The second recording waits at least 2 seconds after the first.
  watch.click('Retry')
  await watch.advance(2500)
  assert.equal(watch.log.starts.length, 2)
  assert.ok(watch.log.starts[1] - watch.log.stops[0] >= 2000)
  await watch.advance(8000)
  watch.click('System voice')
  await watch.advance(2500)
  assert.equal(watch.keyboard().inputType, 4)
  watch.keyboard().onComplete(null, { data: 'said to the system' })
  assert.ok(has(watch, 'said to the system'))
})

test('microphone that does not start, denied or empty, and Mac that does not transcribe: message and ways out', async () => {
  const cases = [
    [{ start: 'never' }, /won’t start/, /end=mute .*start_event=no .*bytes=0 .*result=empty/],
    [{ start: false }, /won’t start/, /end=mute/],
    [{ audio: [] }, /recorded nothing/, /end=touch .*bytes=0/],
    [{ denied: true }, /unavailable/, /end=denied .*bytes=0 .*error=create: PERMISSION DENIED device:os.mic$/],
    [{ audio: [...speech(1000), ...quiet(9000)], text: new Error('broken') }, /Mac could not/, /result=error/]
  ]
  for (const [mic, message, line] of cases) {
    const watch = await dictate(mic)
    await watch.advance(5000)
    if (has(watch, 'Listening')) watch.touch()
    await watch.advance(5000)
    assert.ok(watch.texts().some(text => message.test(text)), message + JSON.stringify(watch.texts()))
    assert.ok(has(watch, 'Retry') && has(watch, 'System voice'))
    watch.verifyRound()
    if (line) assert.match(watch.lines[0], line)
    assert.equal(watch.log.stops.length, mic.denied ? 0 : 1)
    watch.click('Back')
    assert.ok(has(watch, 'Type'))
  }
})

test('Cancel does not send the text, frees the microphone and goes back', async () => {
  for (const after of [300, 3000]) {
    const watch = await dictate({ audio: speech(60000) })
    await watch.advance(after)
    watch.click('Cancel')
    assert.ok(has(watch, 'Type'))
    // A new recording waits for the first to close.
    watch.click('Dictate')
    assert.ok(has(watch, 'Preparing the microphone'))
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

test('Cancel while transcribing also discards the incoming text', async () => {
  for (const after of [0, 100, 600]) {
    const watch = await dictate({ audio: speech(60000), stopEvent: true })
    await watch.advance(3000)
    watch.touch()
    await watch.advance(after)
    if (has(watch, 'Transcribing')) watch.click('Cancel')
    else continue
    assert.ok(has(watch, 'Type'))
    await watch.advance(5000)
    assert.ok(has(watch, 'Type') && !has(watch, 'hello world'))
    assert.equal(watch.log.stops.length, 1)
    assert.equal(watch.log.file, undefined)
    assert.ok(watch.idle())
  }
})

test('closing the app during recording stops the microphone and every timer', async () => {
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

test('no network: the audio stays on the watch and Retry resends it without dictating again', async () => {
  const watch = await dictate({ audio: [...speech(3000), ...quiet(9000)] })
  const { request } = watch.page
  watch.page.request = async piece => piece.method === 'audio' ? { error: 'Mac unreachable.' } : request(piece)
  await watch.advance(10000)
  assert.ok(has(watch, 'Mac unreachable'))
  watch.page.request = request
  watch.click('Retry')
  assert.ok(has(watch, 'Transcribing'))
  await watch.advance(100)
  assert.ok(has(watch, 'hello world'))
  assert.equal(watch.log.starts.length, 1)
})

test('+ Dictate adds words to the draft, and Cancel leaves it as it was', async () => {
  const mic = { audio: [...speech(1000), ...quiet(9000)], text: 'first part' }
  const watch = await dictate(mic)
  await watch.advance(5000)
  watch.verifyRound()
  mic.text = 'second part'
  watch.click('+ Dictate')
  await watch.advance(8000)
  assert.ok(has(watch, 'first part second part'))
  watch.click('+ Dictate')
  await watch.advance(3000)
  watch.click('Cancel')
  assert.ok(has(watch, 'first part second part') && has(watch, 'Send'))
  mic.text = 'x'.repeat(1990)
  await watch.advance(5000)
  watch.click('+ Dictate')
  await watch.advance(8000)
  // Long draft: it starts on the first page, the actions are at the bottom.
  assert.ok(has(watch, 'first part second part') && !has(watch, 'Send'))
  watch.toEnd()
  watch.verifyRound()
  assert.ok(has(watch, 'Send'))
  // Beyond the limit the previous draft stays reachable, even after an edit that is still too long.
  watch.click('+ Dictate')
  await watch.advance(8000)
  assert.ok(has(watch, 'Too long') && has(watch, '3000'))
  watch.verifyRound()
  watch.click('Edit')
  assert.equal(watch.keyboard().text.length, 4004)
  watch.keyboard().onComplete(null, { data: 'y'.repeat(3001) })
  assert.ok(has(watch, 'Too long'))
  watch.click('Back')
  assert.ok(has(watch, 'first part second part'))
  // The same when it is the keyboard that makes a valid draft too long.
  watch.toEnd()
  watch.click('Edit')
  watch.keyboard().onComplete(null, { data: 'y'.repeat(3001) })
  watch.click('Back')
  watch.toEnd()
  watch.click('Send')
  assert.equal(watch.requests.at(-1).text, 'first part second part ' + 'x'.repeat(1990))
})

test('three recordings in a row in the same session use a single recorder', async () => {
  const mic = { audio: [...speech(1000), ...quiet(9000)], stopEvent: true, text: 'first' }
  const watch = await dictate(mic)
  await watch.advance(5000)
  assert.ok(has(watch, 'first') && has(watch, 'Send'))
  mic.text = 'second'
  watch.click('+ Dictate')
  await watch.advance(8000)
  assert.ok(has(watch, 'first second'), JSON.stringify(watch.texts()))
  watch.click('Cancel')
  watch.page.startScreen()
  watch.click('Chat')
  await watch.advance(0)
  watch.tap('0')
  await watch.advance(0)
  watch.toEnd()
  watch.click('Reply')
  mic.text = 'third'
  watch.click('Dictate')
  await watch.advance(8000)
  assert.ok(has(watch, 'third') && has(watch, 'Send'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.creates, 1)
  assert.ok(watch.lines.filter(line => line.includes('end=silence') && !line.includes('error=')).length === 3, watch.lines.join('\n'))
})

test('broken recorder: just one new attempt, and the log says which step and why', async () => {
  const audio = [...speech(1000), ...quiet(9000)]
  const broken = new Error('Invalid <path>: “voice” ' + 'x'.repeat(200))
  // Fails once: it restarts by itself with a new recorder.
  const mic = { audio, broken: [broken] }
  let watch = await dictate(mic)
  await watch.advance(6000)
  assert.ok(has(watch, 'hello world'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.creates, 2)
  assert.match(watch.lines[0], /end=silence .* error=format: Invalid path: voice x+$/)
  assert.ok(watch.lines[0].split('error=')[1].length <= 80)
  // Fails twice: message, no further attempt, and Retry works.
  Object.assign(mic, { broken: [broken, null] })
  watch = await dictate(mic)
  await watch.advance(10000)
  assert.ok(has(watch, 'Microphone unavailable'))
  assert.equal(watch.log.creates, 2)
  assert.ok(watch.idle())
  assert.match(watch.lines[0], /end=denied .*bytes=0 .*error=format: null$/)
  watch.click('Retry')
  await watch.advance(6000)
  assert.ok(has(watch, 'hello world'))
  // Leaving while waiting for the new attempt does not turn the microphone back on.
  for (const leave of [w => w.click('Cancel'), w => w.page.onDestroy()]) {
    watch = await dictate({ audio, broken: [broken] })
    await watch.advance(100)
    leave(watch)
    await watch.advance(8000)
    assert.equal(watch.log.starts.length, 0)
    assert.ok(watch.idle())
  }
})

test('START and status never arrived: if the audio only appears at the end it is still transcribed', async () => {
  const watch = await dictate({ start: 'silent', grows: false, audio: speech(60000) })
  await watch.advance(2900)
  assert.ok(has(watch, 'Opening the microphone'))
  await watch.advance(3000)
  assert.ok(has(watch, 'hello world') && has(watch, 'Send'), JSON.stringify(watch.texts()))
  assert.match(watch.lines[0], /end=mute .*start_event=no file_grows=no .*result=text/)
})

test('the bridge forgot the recording: a single Retry resends it all', async () => {
  const audio = [...speech(8000), ...quiet(9000)]
  const watch = await dictate({ audio })
  const { request } = watch.page
  await watch.advance(5000)
  watch.page.request = async () => ({ error: 'Mac unreachable.' })
  await watch.advance(12000)
  assert.ok(has(watch, 'Mac unreachable'))
  assert.ok(sends(watch).at(-1).offset >= 9000)
  const heard = []
  const restarted = dictation(async bytes => { heard.push(bytes); return 'everything' }, quietLog)
  watch.page.request = piece => piece.method === 'audio' ? restarted.handle(JSON.parse(JSON.stringify(piece))) : request(piece)
  watch.click('Retry')
  await watch.advance(100)
  assert.ok(has(watch, 'everything') && has(watch, 'Send'), JSON.stringify(watch.texts()))
  const took = watch.log.stops[0] - watch.log.starts[0]
  assert.deepEqual([...heard[0]], audio.slice(0, Math.floor(took / 20)).flat())
})

test('a bridge that keeps nothing does not cause endless retries', async () => {
  // It always answers from the start, or accepts the first piece and then forgets.
  for (const next of [() => 0, piece => piece.offset ? 0 : 3000]) {
    const watch = await dictate({ audio: [...speech(3000), ...quiet(9000)] })
    let count = 0
    watch.page.request = async piece => {
      // An endless loop of immediate replies would block the test too.
      if (++count > 200) return new Promise(() => {})
      return { state: 'audio', next: next(piece) }
    }
    await watch.advance(12000)
    for (let tap = 0; tap < 2; tap++) {
      assert.ok(has(watch, 'Audio not sent'), JSON.stringify(watch.texts()))
      assert.ok(watch.idle())
      count = 0
      watch.click('Retry')
      await watch.advance(5000)
      assert.ok(count > 1 && count < 20, String(count))
    }
  }
})

test('cancelling the system voice returns to the draft or the choice, never to a wait', async () => {
  const mic = { audio: quiet(60000), text: '' }
  const watch = await dictate(mic)
  await watch.advance(8000)
  watch.click('System voice')
  if (!watch.keyboard()) assert.ok(has(watch, 'Preparing the microphone'))
  await watch.advance(2500)
  watch.keyboard().onCancel()
  assert.ok(!has(watch, 'Preparing the microphone') && has(watch, 'Dictate') && has(watch, 'Type'), JSON.stringify(watch.texts()))
  watch.click('Type')
  watch.keyboard().onComplete(null, { data: 'my draft' })
  watch.click('+ Dictate')
  await watch.advance(10000)
  watch.click('System voice')
  await watch.advance(2500)
  watch.keyboard().onCancel()
  assert.ok(has(watch, 'my draft') && has(watch, 'Send'))
})

test('every piece sent keeps the screen on', async () => {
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

test('a bridge error during recording shows at the end, and you can dictate again', async () => {
  const watch = await dictate({ audio: [...speech(4000), ...quiet(20000)] })
  watch.page.request = async () => ({ state: 'draft', text: '', error: 'Recording too long.' })
  await watch.advance(3000)
  assert.ok(has(watch, 'Listening'))
  watch.touch()
  assert.ok(has(watch, 'Transcribing'))
  await watch.advance(3000)
  assert.ok(has(watch, 'Recording too long') && has(watch, 'Retry'), JSON.stringify(watch.texts()))
  assert.equal(watch.log.file, undefined)
  watch.click('Retry')
  await watch.advance(2500)
  assert.equal(watch.log.starts.length, 2)
})
