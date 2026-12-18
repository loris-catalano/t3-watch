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

test('new chat from the wrist, reply and next message in the same chat', async t => {
  const fake = fakeT3()
  const key = randomBytes(32).toString('hex')
  const url = await local(t, watchServer(key, session(fake.agent)))
  const storage = phone()
  const ask = req => exchange(req, { urls: ['http://127.0.0.1:1', url], key }, storage, send)
  assert.deepEqual(await ask({ method: 'chats' }), { state: 'chats', chats: [] })
  assert.equal(storage.url, url)
  fake.add('vecchia')
  const menu = await ask({ method: 'menu' })
  assert.deepEqual(menu.projects.map(p => p.title), ['home', 'No project'])
  const text = 'Is it ready?\n--help $(echo run) 😃'
  const sent = await ask({ method: 'ask', ticket: menu.ticket, project: 'p1', text })
  assert.equal(sent.state, 'running')
  assert.equal(sent.chat, 'mcp:1')
  const start = fake.calls.find(c => c.args[0] === 'start')
  assert.equal(start.input, text)
  assert.deepEqual(start.args, ['start', '--json', '--generate-title', '--provider', 'claudeAgent', '--model', 'm1', '--option', 'effort=medium', 'p1', '-'])
  fake.reply('mcp:1', 'Yes, it is ready! 🎉')
  const first = await ask({ method: 'show', chat: sent.chat })
  assert.equal(first.text, 'Yes, it is ready! 🎉')
  // The previous reply must not reappear while it works on the new message.
  assert.equal((await ask({ method: 'ask', ticket: first.ticket, chat: first.chat, text: 'continue' })).state, 'running')
  fake.reply('mcp:1', 'Done')
  assert.equal((await ask({ method: 'show', chat: sent.chat })).text, 'Done')
  assert.equal(fake.count('start'), 1)
  assert.equal(fake.count('send'), 1)
})

test('3000 characters of any kind pass encrypted within the bridge limit', async t => {
  const fake = fakeT3()
  const key = randomBytes(32).toString('hex')
  const url = await local(t, watchServer(key, session(fake.agent)))
  const ask = req => exchange(req, { urls: [url], key }, phone(), send)
  // Quotes and newlines double in the JSON, control characters take six places.
  for (const part of ['x', 'è', '漢', '😃', '"', 'a\n', 'a\u0001']) {
    const text = part.repeat(3000 / part.length - 1) + 'x'.repeat(part.length)
    assert.equal(text.length, 3000)
    const { ticket } = await ask({ method: 'menu' })
    const sent = await ask({ method: 'ask', ticket, project: 'p1', text })
    assert.equal(sent.state, 'running', JSON.stringify(part) + JSON.stringify(sent))
    assert.equal(fake.calls.findLast(c => c.args[0] === 'start').input, text)
  }
})

test('a repeated request opens only one chat', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'hello' }
  const replies = await Promise.all([handle(req), handle(req)])
  assert.ok(replies.every(r => r.state === 'running'))
  assert.equal((await handle(req)).state, 'running')
  assert.ok((await handle({ ...req, text: 'other' })).error)
  assert.equal(fake.count('start'), 1)
})

test('if T3 is closed you can retry, if the outcome is uncertain you cannot', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'hello' }
  fake.fail = new Error('T3 closed')
  assert.match((await handle(req)).error, /try again/)
  fake.fail = Object.assign(new Error('timeout'), { uncertain: true })
  assert.match((await handle(req)).error, /uncertain/)
  fake.fail = null
  assert.match((await handle(req)).error, /uncertain/)
  assert.equal(fake.count('start'), 2)
})

test('no send to a busy chat, one awaiting confirmation or an invalid destination', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.add('a')
  for (const status of ['running', 'waiting']) {
    fake.threads.get('a').status = status
    const { ticket, state } = await handle({ method: 'show', chat: 'a' })
    assert.equal(state, status)
    assert.match((await handle({ method: 'ask', ticket, chat: 'a', text: 'hello' })).error, /busy/)
  }
  fake.threads.get('a').status = 'completed'
  const { ticket } = await handle({ method: 'menu' })
  const ask = request => handle({ method: 'ask', ticket, text: 'hello', ...request })
  assert.ok((await ask({ project: 'other' })).error)
  assert.ok((await ask({ project: 'p1', text: 'x'.repeat(3001) })).error)
  // Without a single, explicit destination nothing is sent.
  assert.ok((await ask({})).error)
  assert.ok((await ask({ project: 'p1', chat: 'a' })).error)
  assert.equal(fake.count('send') + fake.count('start'), 0)
})

test('list of 10 chats at a time, with no duplicates or chats hidden by T3', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  for (let i = 0; i < 23; i++) fake.add('c' + String(i).padStart(2, '0'), { project: i === 22 ? 'p2' : 'p1' })
  // Same instant as c12: the id decides, even across two pages.
  fake.db.exec(`UPDATE orchestration_v2_projection_threads SET updated_at = (
    SELECT updated_at FROM orchestration_v2_projection_threads WHERE thread_id = 'c12') WHERE thread_id = 'c13'`)
  fake.add('fork', { lineage: { parentThreadId: 'c01', relationshipToParent: 'fork' } })
  fake.add('sub', { lineage: { parentThreadId: 'c01', relationshipToParent: 'subagent' } })
  fake.add('side', { lineage: { parentThreadId: 'c01', relationshipToParent: 'fork', sideChat: true } })
  fake.add('flow', { lineage: { workflowStep: true } })
  fake.add('deleted', { deleted: '2026-01-01' })
  fake.add('archived', { archived: '2026-01-01' })
  fake.db.exec("INSERT INTO orchestration_v2_projection_runs VALUES ('c22', 'completed'), ('c22', 'running'), ('c21', 'waiting')")
  const first = await handle({ method: 'chats' })
  assert.deepEqual(first.chats.slice(0, 3).map(c => c.id), ['fork', 'c22', 'c21'])
  assert.equal(first.chats.length, 10)
  assert.equal(first.chats[1].info, 'No project · working')
  assert.equal(first.chats[2].info, 'home · waiting')
  assert.match(first.chats[3].info, /^home · \d+ d ago$/)
  // A chat already shown and a new one move to the top while reading.
  fake.touch('c21')
  fake.add('fresh')
  const second = await handle({ method: 'chats', after: first.next })
  const third = await handle({ method: 'chats', after: second.next })
  const ids = [first, second, third].flatMap(page => page.chats.map(c => c.id))
  assert.equal(third.next, undefined)
  assert.deepEqual(ids, ['fork', ...Array.from({ length: 23 }, (_, i) => 'c' + String(22 - i).padStart(2, '0'))])
  // The list opens no chat.
  assert.equal(fake.calls.length, 0)
})

test('provider: only those ready in T3, with the model you use there', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.provider('claudeAgent')
  fake.provider('codex', { displayName: 'Codex Talmur' })
  fake.provider('claude_work', { driver: 'claudeAgent', displayName: 'Claude Work' })
  fake.provider('claude_removed', { driver: 'claudeAgent' })
  fake.provider('cursor', { enabled: false })
  fake.provider('pi', { installed: false })
  fake.provider('grok', { auth: { status: 'unauthenticated' } })
  fake.provider('opencode', { models: [] })
  fake.write('caches/codex-probe.json', '{"version":1}')
  fake.write('caches/rotto.json', '{')
  fake.write('userdata/settings.json', JSON.stringify({ providerInstances: { claude_work: {} } }))
  fake.add('a', { selection: { instanceId: 'codex', model: 'base', options: [{ id: 'reasoningEffort', value: 'high' }] } })
  fake.add('b')
  // A chat opened by an agent does not change the model you use.
  fake.add('c', { by: 'agent', selection: { instanceId: 'codex', model: 'other' } })
  const { providers, provider, projects, ticket } = await handle({ method: 'menu' })
  assert.equal(projects.length, 2)
  assert.equal(provider, 'claudeAgent')
  assert.deepEqual(providers, [
    { id: 'claudeAgent', title: 'Name claudeAgent', info: 'Model 1' },
    { id: 'codex', title: 'Codex Talmur', info: 'Base' },
    { id: 'claude_work', title: 'Claude Work', info: 'Model 1' }
  ])
  for (const id of ['cursor', 'claude_removed', '--help', '', null]) {
    assert.match((await handle({ method: 'ask', ticket, project: 'p1', text: 'hello', provider: id })).error, /Provider/)
  }
  assert.equal(fake.calls.length, 0)
  const start = async (id, text) => {
    const { ticket } = await handle({ method: 'menu' })
    assert.equal((await handle({ method: 'ask', ticket, project: 'p1', text, provider: id })).state, 'running')
    return fake.calls.findLast(c => c.args[0] === 'start').args.slice(3, -2)
  }
  assert.deepEqual(await start('codex', 'one'), ['--provider', 'codex', '--model', 'base', '--option', 'reasoningEffort=high'])
  // Never used: the provider's default model, without options.
  assert.deepEqual(await start('claude_work', 'two'), ['--provider', 'claude_work', '--model', 'm1'])
})

test('the provider choice is kept, and without a choice it follows T3', async () => {
  const fake = fakeT3()
  const codex = { instanceId: 'codex', model: 'm1' }
  fake.provider('claudeAgent')
  fake.provider('codex')
  let handle = session(fake.agent)
  const current = async () => (await handle({ method: 'menu' })).provider
  const start = async provider => {
    const { ticket } = await handle({ method: 'menu' })
    await handle({ method: 'ask', ticket, project: 'p1', text: 'hello', provider })
    return fake.calls.findLast(c => c.args[0] === 'start').args[4]
  }
  fake.add('a')
  assert.equal(await start('claudeAgent'), 'claudeAgent')
  // Confirming the proposed one is not a choice.
  assert.ok(!existsSync(fake.choice))
  fake.add('b', { selection: codex })
  assert.equal(await current(), 'codex')
  // A failed send does not change the choice.
  fake.fail = new Error('T3 closed')
  await start('claudeAgent')
  assert.ok(!existsSync(fake.choice))
  fake.fail = null
  await start('claudeAgent')
  handle = session(fake.open())
  fake.add('c', { selection: codex })
  assert.equal(await current(), 'claudeAgent')
  // The old app does not send the provider: the saved choice applies.
  assert.equal(await start(), 'claudeAgent')
  // If the chosen provider disappears from T3, go back to the one in use.
  fake.provider('claudeAgent', { enabled: false })
  assert.equal(await current(), 'codex')
})

test('the same ticket is not valid for another provider', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.provider('claudeAgent')
  fake.provider('codex')
  const { ticket } = await handle({ method: 'menu' })
  const req = { method: 'ask', ticket, project: 'p1', text: 'hello', provider: 'codex' }
  assert.ok((await Promise.all([handle(req), handle(req)])).every(r => r.state === 'running'))
  assert.match((await handle({ ...req, provider: 'claudeAgent' })).error, /expired/)
  assert.equal(fake.count('start'), 1)
})

test('only visible chat ids reach the CLI', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  fake.add('a')
  fake.add('sub', { lineage: { relationshipToParent: 'subagent' } })
  fake.add('deleted', { deleted: '2026-01-01' })
  const { ticket } = await handle({ method: 'menu' })
  for (const chat of ['--help', '-a', 'another', 'sub', 'deleted', '', ['a'], { id: 'a' }, undefined]) {
    assert.ok((await handle({ method: 'show', chat })).error)
    assert.ok((await handle({ method: 'ask', ticket, chat, text: 'hello' })).error)
  }
  assert.equal(fake.calls.length, 0)
  assert.equal((await handle({ method: 'show', chat: 'a' })).chat, 'a')
})

test('the reply goes to the open chat, and the ticket is valid only for that one', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  for (const id of ['a', 'b']) {
    fake.add(id)
    fake.reply(id, 'I am ' + id)
  }
  assert.equal((await handle({ method: 'show', chat: 'b' })).text, 'I am b')
  const { ticket, text } = await handle({ method: 'show', chat: 'a' })
  assert.equal(text, 'I am a')
  // Meanwhile another chat is worked on from T3.
  fake.touch('b')
  const req = { method: 'ask', ticket, chat: 'a', text: 'hello' }
  const replies = await Promise.all([handle(req), handle(req)])
  assert.ok(replies.every(r => r.state === 'running' && r.chat === 'a'))
  assert.equal((await handle(req)).chat, 'a')
  // Same ticket and text to another destination: not a repetition.
  assert.match((await handle({ ...req, chat: 'b' })).error, /expired/)
  assert.match((await handle({ ...req, chat: undefined, project: 'p1' })).error, /expired/)
  assert.deepEqual(fake.calls.filter(c => c.args[0] !== 'show').map(c => c.args), [['send', '--json', 'a', '-']])
  fake.reply('a', 'Done')
  assert.equal((await handle({ method: 'show', chat: 'a' })).text, 'Done')
})

test('imported, interrupted or never-answered chats can be read and continued', async () => {
  const fake = fakeT3()
  const handle = session(fake.agent)
  const prompt = { role: 'user', runId: 2, text: 'Are you there?' }
  fake.add('imported', { status: 'idle', run: null, messages: [{ role: 'user', text: 'x' }, { role: 'assistant', runId: null, text: 'Old reply' }] })
  fake.add('interrupted', { status: 'interrupted', run: 2, messages: [{ role: 'assistant', runId: 1, text: 'First' }, prompt] })
  fake.add('empty', { status: 'idle', run: null })
  const read = async chat => (await handle({ method: 'show', chat })).text
  assert.equal(await read('imported'), 'Old reply')
  assert.equal(await read('interrupted'), 'No reply (interrupted).\nLast message: Are you there?')
  assert.equal(await read('empty'), 'No reply.')
  for (const chat of fake.threads.keys()) {
    const { ticket } = await handle({ method: 'show', chat })
    assert.equal((await handle({ method: 'ask', ticket, chat, text: 'continue' })).state, 'running')
  }
  assert.equal(fake.count('send'), 3)
})

test('rejects wrong key, expired, modified and repeated packets', async t => {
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

test('an intercepted request stays unusable after the bridge restarts', async t => {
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

test('the default path of the install package is not guessable', async t => {
  const server = installer(Buffer.from('zip'))
  const url = await local(t, server)
  assert.equal((await fetch(url + '/dist/T3-Watch.zip')).status, 404)
  assert.match(server.packagePath, /^\/[0-9a-f]{32}\/dist\/T3-Watch\.zip$/)
  assert.equal(await (await fetch(url + server.packagePath)).text(), 'zip')
})

test('the package with the key is not served on the local network without a VPN', () => {
  const env = { ...process.env, T3_WATCH_TAILSCALE: '0', T3_WATCH_CONNECT: '0' }
  const result = spawnSync(process.execPath, ['bridge/install.js'], { cwd: join(import.meta.dirname, '..'), env, encoding: 'utf8', timeout: 1000 })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Tailscale/)
})

test('Mac off: clear message even if the network never answers', async () => {
  const result = await exchange({ method: 'menu' }, { urls: ['http://a', 'http://b'], key: 'a'.repeat(64) },
    phone(), () => new Promise(() => {}), 20)
  assert.match(result.error, /unreachable/)
})

test('network change: a stray reply on the old local IP does not block Tailscale', async t => {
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

test('the key persists after a restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(loadKey(dir), loadKey(dir))
  assert.equal(statSync(join(dir, 'key')).mode & 0o777, 0o600)
})

test('the install QR serves a single archive', async t => {
  const server = installer(Buffer.from('zip'))
  const url = await local(t, server)
  assert.equal(await (await fetch(url + server.packagePath)).text(), 'zip')
  assert.equal((await fetch(url + '/other')).status, 404)
})

test('the remote QR serves the package only on the private path', async t => {
  const path = '/token/dist/T3-Watch.zip'
  const url = await local(t, installer(Buffer.from('zip'), path))
  assert.equal((await fetch(url + '/dist/T3-Watch.zip')).status, 404)
  assert.equal(await (await fetch(url + path)).text(), 'zip')
})
