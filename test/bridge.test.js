import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatStore, loadKey } from '../bridge/config.js'
import { session } from '../bridge/session.js'
import { watchServer } from '../bridge/server.js'
import { installer } from '../bridge/install.js'
import { exchange } from '../watch/app-side/client.js'
import { seal } from '../watch/shared/wire.js'
import { fakeT3, memory } from './fake.js'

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
  const url = await local(t, watchServer(key, session(fake.agent, memory())))
  const storage = phone()
  const ask = req => exchange(req, { urls: ['http://127.0.0.1:1', url], key }, storage, send)
  assert.equal((await ask({ method: 'latest' })).state, 'none')
  assert.equal(storage.url, url)
  const menu = await ask({ method: 'menu' })
  assert.deepEqual(menu.projects.map(p => p.title), ['brain', 'Senza progetto'])
  const text = 'È pronto?\n--help $(echo esegui) 😃'
  const sent = await ask({ method: 'ask', ticket: menu.ticket, project: 'p1', text })
  assert.equal(sent.state, 'running')
  const start = fake.calls.find(c => c.args[0] === 'start')
  assert.equal(start.input, text)
  assert.deepEqual(start.args, ['start', '--json', '--generate-title', '--provider', 'claudeAgent', '--model', 'm1', '--option', 'effort=medium', 'p1', '-'])
  fake.reply('mcp:0', 'Sì, è pronto! 🎉')
  const first = await ask({ method: 'latest' })
  assert.equal(first.text, 'Sì, è pronto! 🎉')
  // La risposta precedente non deve riapparire mentre lavora al nuovo messaggio.
  assert.equal((await ask({ method: 'ask', ticket: first.ticket, text: 'continua' })).state, 'running')
  fake.reply('mcp:0', 'Fatto')
  assert.equal((await ask({ method: 'latest' })).text, 'Fatto')
  assert.equal(fake.count('start'), 1)
  assert.equal(fake.count('send'), 1)
})

test('una richiesta ripetuta apre una sola chat', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent, memory())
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
  const handle = session(fake.agent, memory())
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

test('nessun invio su chat occupata, in attesa di conferma o progetto sconosciuto', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent, memory({ id: 'mcp:0' }))
  fake.threads.set('mcp:0', { title: 'x', status: 'running', run: 1, messages: [] })
  for (const status of ['running', 'waiting']) {
    fake.threads.get('mcp:0').status = status
    const { ticket, state } = await handle({ method: 'latest' })
    assert.equal(state, status)
    assert.ok((await handle({ method: 'ask', ticket, text: 'ciao' })).error)
  }
  const { ticket } = await handle({ method: 'menu' })
  assert.ok((await handle({ method: 'ask', ticket, project: 'altro', text: 'ciao' })).error)
  assert.ok((await handle({ method: 'ask', ticket, project: 'p1', text: 'x'.repeat(1001) })).error)
  assert.equal(fake.count('send') + fake.count('start'), 0)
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

test('Mac spento: messaggio chiaro anche se la rete non risponde mai', async () => {
  const result = await exchange({ method: 'menu' }, { urls: ['http://a', 'http://b'], key: 'a'.repeat(64) },
    phone(), () => new Promise(() => {}), 20)
  assert.match(result.error, /non raggiungibile/)
})

test('chiave e ultima chat restano dopo un riavvio', t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(loadKey(dir), loadKey(dir))
  assert.equal(statSync(join(dir, 'key')).mode & 0o777, 0o600)
  assert.equal(chatStore(dir).load(), null)
  chatStore(dir).save({ id: 'mcp:1' })
  assert.deepEqual(chatStore(dir).load(), { id: 'mcp:1' })
})

test('il QR di installazione serve un solo archivio', async t => {
  const url = await local(t, installer(Buffer.from('zip')))
  assert.equal(await (await fetch(url + '/dist/T3-Watch.zip')).text(), 'zip')
  assert.equal((await fetch(url + '/altro')).status, 404)
})
