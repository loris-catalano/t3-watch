import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadKey } from '../bridge/config.js'
import { session } from '../bridge/session.js'
import { watchServer } from '../bridge/server.js'
import { installer } from '../bridge/install.js'
import { exchange } from '../watch/app-side/client.js'
import { seal } from '../watch/shared/wire.js'
import { fakeT3 } from './fake.js'

async function local(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}

function phone() {
  return { getItem(k) { return this[k] }, setItem(k, v) { this[k] = v } }
}

const send = async ({ url, ...opts }) => ({ body: await (await fetch(url, opts)).text() })

test('nuova chat dal polso, risposta e messaggio successivo nella stessa chat', async t => {
  const fake = fakeT3()
  const key = randomBytes(32).toString('hex')
  const url = await local(t, watchServer(key, session(fake.agent)))
  const storage = phone()
  const ask = req => exchange(req, { urls: ['http://127.0.0.1:1', url], key }, storage, send)
  assert.deepEqual(await ask({ method: 'chats' }), { state: 'chats', chats: [] })
  assert.equal(storage.url, url)
  fake.add('vecchia')
  const menu = await ask({ method: 'menu' })
  assert.deepEqual(menu.projects.map(p => p.title), ['casa', 'Senza progetto'])
  const text = 'È pronto?\n--help $(echo esegui) 😃'
  const sent = await ask({ method: 'ask', ticket: menu.ticket, project: 'p1', text })
  assert.equal(sent.state, 'running')
  assert.equal(sent.chat, 'mcp:1')
  const start = fake.calls.find(c => c.args[0] === 'start')
  assert.equal(start.input, text)
  assert.deepEqual(start.args, ['start', '--json', '--generate-title', '--provider', 'claudeAgent', '--model', 'm1', '--option', 'effort=medium', 'p1', '-'])
  fake.reply('mcp:1', 'Sì, è pronto! 🎉')
  const first = await ask({ method: 'show', chat: sent.chat })
  assert.equal(first.text, 'Sì, è pronto! 🎉')
  // La risposta precedente non deve riapparire mentre lavora al nuovo messaggio.
  assert.equal((await ask({ method: 'ask', ticket: first.ticket, chat: first.chat, text: 'continua' })).state, 'running')
  fake.reply('mcp:1', 'Fatto')
  assert.equal((await ask({ method: 'show', chat: sent.chat })).text, 'Fatto')
  assert.equal(fake.count('start'), 1)
  assert.equal(fake.count('send'), 1)
})

test('3000 caratteri di qualsiasi tipo passano cifrati nel limite del ponte', async t => {
  const fake = fakeT3()
  const key = randomBytes(32).toString('hex')
  const url = await local(t, watchServer(key, session(fake.agent)))
  const ask = req => exchange(req, { urls: [url], key }, phone(), send)
  // Virgolette e a capo raddoppiano nel JSON, i caratteri di controllo occupano sei posti.
  for (const part of ['x', 'è', '漢', '😃', '"', 'a\n', 'a\u0001']) {
    const text = part.repeat(3000 / part.length - 1) + 'x'.repeat(part.length)
    assert.equal(text.length, 3000)
    const { ticket } = await ask({ method: 'menu' })
    const sent = await ask({ method: 'ask', ticket, project: 'p1', text })
    assert.equal(sent.state, 'running', JSON.stringify(part) + JSON.stringify(sent))
    assert.equal(fake.calls.findLast(c => c.args[0] === 'start').input, text)
  }
})

test('una richiesta ripetuta apre una sola chat', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'ciao' }
  const replies = await Promise.all([handle(req), handle(req)])
  assert.ok(replies.every(r => r.state === 'running'))
  assert.equal((await handle(req)).state, 'running')
  assert.ok((await handle({ ...req, text: 'altro' })).error)
  assert.equal(fake.count('start'), 1)
})

test('se T3 è chiuso si può riprovare, se l’esito è incerto no', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'ciao' }
  fake.fail = new Error('T3 chiuso')
  assert.match((await handle(req)).error, /riprova/)
  fake.fail = Object.assign(new Error('timeout'), { uncertain: true })
  assert.match((await handle(req)).error, /incerto/)
  fake.fail = null
  assert.match((await handle(req)).error, /incerto/)
  assert.equal(fake.count('start'), 2)
})

test('nessun invio su chat occupata, in attesa di conferma o destinazione non valida', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.add('a')
  for (const status of ['running', 'waiting']) {
    fake.threads.get('a').status = status
    const { ticket, state } = await handle({ method: 'show', chat: 'a' })
    assert.equal(state, status)
    assert.match((await handle({ method: 'ask', ticket, chat: 'a', text: 'ciao' })).error, /occupata/)
  }
  fake.threads.get('a').status = 'completed'
  const { ticket } = await handle({ method: 'menu' })
  const ask = request => handle({ method: 'ask', ticket, text: 'ciao', ...request })
  assert.ok((await ask({ project: 'altro' })).error)
  assert.ok((await ask({ project: 'p1', text: 'x'.repeat(3001) })).error)
  // Senza una destinazione sola ed esplicita non parte nulla.
  assert.ok((await ask({})).error)
  assert.ok((await ask({ project: 'p1', chat: 'a' })).error)
  assert.equal(fake.count('send') + fake.count('start'), 0)
})

test('elenco di 10 chat alla volta, senza doppioni né chat nascoste da T3', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  for (let i = 0; i < 23; i++) fake.add('c' + String(i).padStart(2, '0'), { project: i === 22 ? 'p2' : 'p1' })
  // Stesso istante di c12: decide l'id, anche a cavallo tra due pagine.
  fake.db.exec(`UPDATE orchestration_v2_projection_threads SET updated_at = (
    SELECT updated_at FROM orchestration_v2_projection_threads WHERE thread_id = 'c12') WHERE thread_id = 'c13'`)
  fake.add('fork', { lineage: { parentThreadId: 'c01', relationshipToParent: 'fork' } })
  fake.add('sub', { lineage: { parentThreadId: 'c01', relationshipToParent: 'subagent' } })
  fake.add('side', { lineage: { parentThreadId: 'c01', relationshipToParent: 'fork', sideChat: true } })
  fake.add('flusso', { lineage: { workflowStep: true } })
  fake.add('cancellata', { deleted: '2026-01-01' })
  fake.add('archiviata', { archived: '2026-01-01' })
  fake.db.exec("INSERT INTO orchestration_v2_projection_runs VALUES ('c22', 'completed'), ('c22', 'running'), ('c21', 'waiting')")
  const first = await handle({ method: 'chats' })
  assert.deepEqual(first.chats.slice(0, 3).map(c => c.id), ['fork', 'c22', 'c21'])
  assert.equal(first.chats.length, 10)
  assert.equal(first.chats[1].info, 'Senza progetto · al lavoro')
  assert.equal(first.chats[2].info, 'casa · in attesa')
  assert.match(first.chats[3].info, /^casa · \d+ g fa$/)
  // Una chat già mostrata e una nuova salgono in cima mentre si legge.
  fake.touch('c21')
  fake.add('nuova')
  const second = await handle({ method: 'chats', after: first.next })
  const third = await handle({ method: 'chats', after: second.next })
  const ids = [first, second, third].flatMap(page => page.chats.map(c => c.id))
  assert.equal(third.next, undefined)
  assert.deepEqual(ids, ['fork', ...Array.from({ length: 23 }, (_, i) => 'c' + String(22 - i).padStart(2, '0'))])
  // L'elenco non apre nessuna chat.
  assert.equal(fake.calls.length, 0)
})

test('provider: solo quelli pronti in T3, con il modello che usi lì', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.provider('claudeAgent')
  fake.provider('codex', { displayName: 'Codex Talmur' })
  fake.provider('claude_lavoro', { driver: 'claudeAgent', displayName: 'Claude Lavoro' })
  fake.provider('claude_tolto', { driver: 'claudeAgent' })
  fake.provider('cursor', { enabled: false })
  fake.provider('pi', { installed: false })
  fake.provider('grok', { auth: { status: 'unauthenticated' } })
  fake.provider('opencode', { models: [] })
  fake.write('caches/codex-probe.json', '{"version":1}')
  fake.write('caches/rotto.json', '{')
  fake.write('userdata/settings.json', JSON.stringify({ providerInstances: { claude_lavoro: {} } }))
  fake.add('a', { selection: { instanceId: 'codex', model: 'base', options: [{ id: 'reasoningEffort', value: 'high' }] } })
  fake.add('b')
  // Una chat aperta da un agente non cambia il modello che usi tu.
  fake.add('c', { by: 'agent', selection: { instanceId: 'codex', model: 'altro' } })
  const { providers, provider, projects, ticket } = await handle({ method: 'menu' })
  assert.equal(projects.length, 2)
  assert.equal(provider, 'claudeAgent')
  assert.deepEqual(providers, [
    { id: 'claudeAgent', title: 'Nome claudeAgent', info: 'Modello 1' },
    { id: 'codex', title: 'Codex Talmur', info: 'Base' },
    { id: 'claude_lavoro', title: 'Claude Lavoro', info: 'Modello 1' }
  ])
  for (const id of ['cursor', 'claude_tolto', '--help', '', null]) {
    assert.match((await handle({ method: 'ask', ticket, project: 'p1', text: 'ciao', provider: id })).error, /Provider/)
  }
  assert.equal(fake.calls.length, 0)
  const start = async (id, text) => {
    const { ticket } = await handle({ method: 'menu' })
    assert.equal((await handle({ method: 'ask', ticket, project: 'p1', text, provider: id })).state, 'running')
    return fake.calls.findLast(c => c.args[0] === 'start').args.slice(3, -2)
  }
  assert.deepEqual(await start('codex', 'uno'), ['--provider', 'codex', '--model', 'base', '--option', 'reasoningEffort=high'])
  // Mai usato: il modello predefinito del provider, senza opzioni.
  assert.deepEqual(await start('claude_lavoro', 'due'), ['--provider', 'claude_lavoro', '--model', 'm1'])
})

test('la scelta del provider resta, e senza una scelta segue T3', async () => {
  const fake = fakeT3()
  const codex = { instanceId: 'codex', model: 'm1' }
  fake.provider('claudeAgent')
  fake.provider('codex')
  let handle = session(fake.agent)
  const current = async () => (await handle({ method: 'menu' })).provider
  const start = async provider => {
    const { ticket } = await handle({ method: 'menu' })
    await handle({ method: 'ask', ticket, project: 'p1', text: 'ciao', provider })
    return fake.calls.findLast(c => c.args[0] === 'start').args[4]
  }
  fake.add('a')
  assert.equal(await start('claudeAgent'), 'claudeAgent')
  // Confermare quello proposto non è una scelta.
  assert.ok(!existsSync(fake.choice))
  fake.add('b', { selection: codex })
  assert.equal(await current(), 'codex')
  // Un invio non riuscito non cambia la scelta.
  fake.fail = new Error('T3 chiuso')
  await start('claudeAgent')
  assert.ok(!existsSync(fake.choice))
  fake.fail = null
  await start('claudeAgent')
  handle = session(fake.open())
  fake.add('c', { selection: codex })
  assert.equal(await current(), 'claudeAgent')
  // L'app vecchia non manda il provider: vale la scelta salvata.
  assert.equal(await start(), 'claudeAgent')
  // Se il provider scelto sparisce da T3 si torna a quello in uso.
  fake.provider('claudeAgent', { enabled: false })
  assert.equal(await current(), 'codex')
})

test('lo stesso biglietto non vale per un altro provider', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.provider('claudeAgent')
  fake.provider('codex')
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'ciao', provider: 'codex' }
  assert.ok((await Promise.all([handle(req), handle(req)])).every(r => r.state === 'running'))
  assert.match((await handle({ ...req, provider: 'claudeAgent' })).error, /scaduta/)
  assert.equal(fake.count('start'), 1)
})

test('alla CLI arrivano solo id di chat visibili', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.add('a')
  fake.add('sub', { lineage: { relationshipToParent: 'subagent' } })
  fake.add('cancellata', { deleted: '2026-01-01' })
  const { ticket } = await handle({ method: 'menu' })
  for (const chat of ['--help', '-a', 'altra', 'sub', 'cancellata', '', ['a'], { id: 'a' }, undefined]) {
    assert.ok((await handle({ method: 'show', chat })).error)
    assert.ok((await handle({ method: 'ask', ticket, chat, text: 'ciao' })).error)
  }
  assert.equal(fake.calls.length, 0)
  assert.equal((await handle({ method: 'show', chat: 'a' })).chat, 'a')
})

test('la risposta va alla chat aperta, e il biglietto vale solo per quella', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  for (const id of ['a', 'b']) {
    fake.add(id)
    fake.reply(id, 'Sono ' + id)
  }
  assert.equal((await handle({ method: 'show', chat: 'b' })).text, 'Sono b')
  const { ticket, text } = await handle({ method: 'show', chat: 'a' })
  assert.equal(text, 'Sono a')
  // Nel frattempo da T3 si lavora su un'altra chat.
  fake.touch('b')
  const req = { method: 'ask', ticket, chat: 'a', text: 'ciao' }
  const replies = await Promise.all([handle(req), handle(req)])
  assert.ok(replies.every(r => r.state === 'running' && r.chat === 'a'))
  assert.equal((await handle(req)).chat, 'a')
  // Stesso biglietto e testo verso un'altra destinazione: non è una ripetizione.
  assert.match((await handle({ ...req, chat: 'b' })).error, /scaduta/)
  assert.match((await handle({ ...req, chat: undefined, project: 'p1' })).error, /scaduta/)
  assert.deepEqual(fake.calls.filter(c => c.args[0] !== 'show').map(c => c.args), [['send', '--json', 'a', '-']])
  fake.reply('a', 'Fatto')
  assert.equal((await handle({ method: 'show', chat: 'a' })).text, 'Fatto')
})

test('chat importate, interrotte o mai risposte si leggono e si possono continuare', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const prompt = { role: 'user', runId: 2, text: 'Ci sei?' }
  fake.add('importata', { status: 'idle', run: null, messages: [{ role: 'user', text: 'x' }, { role: 'assistant', runId: null, text: 'Vecchia risposta' }] })
  fake.add('interrotta', { status: 'interrupted', run: 2, messages: [{ role: 'assistant', runId: 1, text: 'Prima' }, prompt] })
  fake.add('vuota', { status: 'idle', run: null })
  const read = async chat => (await handle({ method: 'show', chat })).text
  assert.equal(await read('importata'), 'Vecchia risposta')
  assert.equal(await read('interrotta'), 'Nessuna risposta (interrotta).\nUltimo messaggio: Ci sei?')
  assert.equal(await read('vuota'), 'Nessuna risposta.')
  for (const chat of fake.threads.keys()) {
    const { ticket } = await handle({ method: 'show', chat })
    assert.equal((await handle({ method: 'ask', ticket, chat, text: 'continua' })).state, 'running')
  }
  assert.equal(fake.count('send'), 3)
})

test('rifiuta chiave sbagliata, pacchetti scaduti, modificati e ripetuti', async t => {
  const key = randomBytes(32).toString('hex')
  let called = 0
  const url = await local(t, watchServer(key, () => { called++; return {} }))
  const packet = (k, now, extra = '') => {
    const nonce = randomBytes(23).toString('hex')
    return JSON.stringify({ nonce, data: seal(k, nonce, { now, request: { method: 'menu' } }) + extra })
  }
  const post = async body => (await fetch(url + '/watch', { method: 'POST', body })).status
  assert.ok(await post(packet(randomBytes(32).toString('hex'), Date.now())) >= 400)
  assert.ok(await post(packet(key, 1000)) >= 400)
  assert.ok(await post(packet(key, Date.now(), 'ff')) >= 400)
  assert.equal(called, 0)
  const valid = packet(key, Date.now())
  assert.equal(await post(valid), 200)
  assert.equal(await post(valid), 409)
  assert.equal(called, 1)
})

test('una richiesta intercettata resta inutilizzabile dopo il riavvio del ponte', async t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-replay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const key = randomBytes(32).toString('hex')
  const replayFile = join(dir, 'replay.sqlite')
  const nonce = randomBytes(23).toString('hex')
  const body = JSON.stringify({ nonce, data: seal(key, nonce, { now: Date.now(), request: { method: 'menu' } }) })
  let called = 0
  const handle = () => { called++; return {} }
  const first = watchServer(key, handle, { replayFile })
  const url = await local(t, first)
  assert.equal((await fetch(url + '/watch', { method: 'POST', body })).status, 200)
  await new Promise(resolve => first.close(resolve))
  const second = await local(t, watchServer(key, handle, { replayFile }))
  assert.equal((await fetch(second + '/watch', { method: 'POST', body })).status, 409)
  assert.equal(called, 1)
})

test('il percorso predefinito del pacchetto di installazione non è indovinabile', async t => {
  const server = installer(Buffer.from('zip'))
  const url = await local(t, server)
  assert.equal((await fetch(url + '/dist/T3-Watch.zip')).status, 404)
  assert.match(server.packagePath, /^\/[0-9a-f]{32}\/dist\/T3-Watch\.zip$/)
  assert.equal(await (await fetch(url + server.packagePath)).text(), 'zip')
})

test('il pacchetto con la chiave non viene distribuito sulla rete locale senza VPN', () => {
  const env = { ...process.env, T3_WATCH_TAILSCALE: '0', T3_WATCH_CONNECT: '0' }
  const result = spawnSync(process.execPath, ['bridge/install.js'], { cwd: join(import.meta.dirname, '..'), env, encoding: 'utf8', timeout: 1000 })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Tailscale/)
})

test('Mac spento: messaggio chiaro anche se la rete non risponde mai', async () => {
  const result = await exchange({ method: 'menu' }, { urls: ['http://a', 'http://b'], key: 'a'.repeat(64) },
    phone(), () => new Promise(() => {}), 20)
  assert.match(result.error, /non raggiungibile/)
})

test('cambio rete: una risposta estranea sul vecchio IP locale non blocca Tailscale', async t => {
  const key = randomBytes(32).toString('hex')
  const tailnet = await local(t, watchServer(key, () => ({ state: 'menu' })))
  const lan = 'http://192.168.1.10:47863'
  const storage = phone()
  storage.setItem('url', lan)
  const result = await exchange({ method: 'menu' }, { urls: [tailnet, lan], key }, storage,
    options => options.url === lan + '/watch' ? { body: '{}' } : send(options))
  assert.deepEqual(result, { state: 'menu' })
  assert.equal(storage.getItem('url'), tailnet)
})

test('la chiave resta dopo un riavvio', t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(loadKey(dir), loadKey(dir))
  assert.equal(statSync(join(dir, 'key')).mode & 0o777, 0o600)
})

test('il QR di installazione serve un solo archivio', async t => {
  const server = installer(Buffer.from('zip'))
  const url = await local(t, server)
  assert.equal(await (await fetch(url + server.packagePath)).text(), 'zip')
  assert.equal((await fetch(url + '/altro')).status, 404)
})

test('il QR remoto serve il pacchetto solo sul percorso privato', async t => {
  const path = '/token/dist/T3-Watch.zip'
  const url = await local(t, installer(Buffer.from('zip'), path))
  assert.equal((await fetch(url + '/dist/T3-Watch.zip')).status, 404)
  assert.equal(await (await fetch(url + path)).text(), 'zip')
})
