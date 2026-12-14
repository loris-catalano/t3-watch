import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once, EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { t3Agent } from '../bridge/t3.js'
import { conversation } from '../bridge/conversation.js'
import { watchServer } from '../bridge/server.js'
import { exchange } from '../watch/app-side/client.js'
import { seal } from '../watch/shared/wire.js'
import { quickTunnel } from '../bridge/tunnel.js'
import { installer } from '../bridge/install.js'

async function local(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port
}

test('Zepp → HTTP cifrato → CLI simulata → risposta, senza doppio invio', async t => {
  const id = randomUUID()
  const key = randomBytes(32).toString('hex')
  const prompt = 'È pronto?\n--help $(echo esegui) 😃'
  let sends = 0
  const agent = t3Agent(id, async (args, input) => {
    if (args[0] === 'show') return { thread: { threadId: id, status: 'idle' } }
    sends++
    assert.deepEqual(args, ['send', '--wait', '--json', id, '-'])
    assert.equal(input, prompt)
    return { threadId: id, status: 'completed', reply: 'Sì, è pronto! 🎉' }
  })
  const handle = conversation(agent, 'Prova')
  const url = await local(t, watchServer(key, handle))
  const storage = {
    mac: 'T3W1 ' + url + ' ' + key,
    getItem(k) { return this[k] }, setItem(k, v) { this[k] = v }
  }
  let packet
  async function send({ url, ...opts }) {
    assert.ok(!opts.body.includes('esegui'))
    packet = opts
    const response = await fetch(url, opts)
    assert.equal(response.status, 200)
    return { body: sends ? await response.text() : await response.json() }
  }
  const ask = req => exchange(req, storage, send)
  const first = await ask({ method: 'latest' })
  assert.equal(first.title, 'Prova')
  const req = { method: 'ask', ticket: first.ticket, text: prompt }
  assert.equal((await ask(req)).state, 'running')
  assert.equal((await fetch(url + '/watch', packet)).status, 409)
  assert.equal((await ask(req)).text, 'Sì, è pronto! 🎉')
  assert.ok((await ask({ ...req, text: 'altro' })).error)
  assert.equal((await ask({ method: 'latest' })).state, 'reply')
  assert.equal(sends, 1)
})

test('rifiuta chiave sbagliata, pacchetti scaduti e modificati', async t => {
  const key = randomBytes(32).toString('hex')
  let called = false
  const url = await local(t, watchServer(key, () => { called = true }))
  for (const kind of ['wrong', 'expired', 'changed']) {
    const nonce = randomBytes(23).toString('hex')
    const data = seal(kind === 'wrong' ? randomBytes(32).toString('hex') : key, nonce, {
      now: kind === 'expired' ? 1000 : Date.now(), request: { method: 'latest' }
    }) + (kind === 'changed' ? 'ff' : '')
    const response = await fetch(url + '/watch', { method: 'POST', body: JSON.stringify({ nonce, data }) })
    assert.ok(response.status >= 400)
  }
  assert.equal(called, false)
})

test('nessun invio su richiesta di approvazione o chat occupata', async () => {
  for (const thread of [{ status: 'running' }, { status: 'idle', pendingRequestCount: 1 }]) {
    let calls = 0
    const handle = conversation({ inspect: () => thread, send() { calls++ } }, 'Test')
    const latest = () => handle({ method: 'latest' })
    handle({ method: 'ask', ticket: latest().ticket, text: 'continua' })
    await setImmediate()
    assert.equal(latest().state, 'blocked')
    assert.equal(calls, 0)
  }
})

test('nessuna esecuzione parallela o riuso di ticket dopo riavvio', async () => {
  const agent = { inspect: () => ({ status: 'idle' }), send: () => new Promise(() => {}) }
  const handle = conversation(agent, 'Test')
  const ask = { method: 'ask', text: 'ciao', ticket: handle({ method: 'latest' }).ticket }
  const next = handle(ask)
  assert.equal(next.state, 'running')
  assert.ok(handle({ ...ask, ticket: next.ticket }).error)
  assert.ok(conversation(agent, 'Test')(ask).error)
  assert.ok(handle({ ...ask, text: 'x'.repeat(1001) }).error)
})

test('il tunnel dedicato espone solo il ponte locale e si ferma una volta', () => {
  const child = new EventEmitter()
  child.stderr = new EventEmitter()
  let stops = 0
  let url
  child.kill = () => { child.emit('exit') }
  const stop = quickTunnel(47863, endpoint => { url = endpoint }, () => { stops++ }, (_, args) => {
    assert.deepEqual(args, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:47863'])
    return child
  })
  child.stderr.emit('data', 'URL https://esempio.tryclou')
  child.stderr.emit('data', 'dflare.com |')
  assert.equal(url, 'https://esempio.trycloudflare.com')
  stop()
  assert.equal(stops, 1)
})

test('il QR di installazione serve un solo archivio', async t => {
  const url = await local(t, installer(Buffer.from('zip')))
  assert.equal((await fetch(url + '/package.json')).status, 404)
  const result = await fetch(url + '/dist/T3-Watch.zip')
  assert.equal(result.headers.get('content-type'), 'application/zip')
  assert.equal(await result.text(), 'zip')
})

test('dopo una conferma in T3 recupera solo la risposta del turno originale', async () => {
  const id = randomUUID()
  const runId = randomUUID()
  let approved = false
  const agent = t3Agent(id, async ([cmd]) => {
    if (cmd === 'send') return { threadId: id, status: 'waiting', runId }
    return {
      thread: { threadId: id, status: approved ? 'completed' : 'idle', latestRunId: runId },
      messages: [
        { runId, role: 'assistant', text: 'Finito' },
        { runId: randomUUID(), role: 'assistant', text: 'Altro' }
      ]
    }
  })
  const handle = conversation(agent, 'Prova')
  const ticket = handle({ method: 'latest' }).ticket
  handle({ method: 'ask', ticket, text: 'esegui i test' })
  await setImmediate()
  assert.ok(handle({ method: 'ask', ticket, text: 'sì' }).error)
  approved = true
  const result = await handle({ method: 'latest' })
  assert.equal(result.text, 'Finito')
})
