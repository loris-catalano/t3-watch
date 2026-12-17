import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once, EventEmitter } from 'node:events'
import { roundPackage, installer } from '../bridge/install.js'
import { watchServer } from '../bridge/server.js'
import { session } from '../bridge/session.js'
import { key, urls } from '../watch/app-side/host.js'
import { fakeT3 } from './fake.js'

test('la versione è la stessa ovunque', () => {
  const json = name => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'))
  const { version } = json('package.json')
  assert.equal(json('watch/app.json').app.version.name, version)
  assert.equal(json('package-lock.json').version, version)
})

test('il pacchetto Active 2 parla con il ponte locale e con T3 Connect', async t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const packages = installer(roundPackage())
  packages.listen(0, '127.0.0.1')
  await once(packages, 'listening')
  t.after(() => packages.close())
  const response = await fetch('http://127.0.0.1:' + packages.address().port + packages.packagePath)
  const pkg = join(dir, 't3.zip')
  const side = join(dir, 'app-side.zip')
  const device = join(dir, 'device.zip')
  const read = (file, name) => execFileSync('/usr/bin/unzip', ['-p', file, name])
  writeFileSync(pkg, new Uint8Array(await response.arrayBuffer()))
  writeFileSync(side, read(pkg, 'app-side.zip'))
  writeFileSync(device, read(pkg, 'device.zip'))
  for (const part of [device, side]) {
    const manifest = JSON.parse(read(part, 'app.json'))
    assert.equal(manifest.packageInfo.mode, 'preview')
    assert.equal(manifest.app.appType, 'app')
  }
  const { platforms } = JSON.parse(read(device, 'app.json'))
  for (const id of [8913152, 8913155, 10092800, 10092803]) {
    assert.ok(platforms.some(item => item.deviceSource === id))
  }
  // Il pacchetto contiene già indirizzo e chiave: nessun abbinamento.
  const fake = fakeT3()
  const api = watchServer(key, session(fake.agent))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const storage = { getItem(k) { return this[k] }, setItem(k, v) { this[k] = v }, removeItem(k) { delete this[k] } }
  let service
  const contacted = []
  const toolCalls = []
  const endpoint = 'https://t3-connect.example/mcp'
  const token = 'token-di-test'
  const peerSocket = new EventEmitter()
  runInNewContext(read(side, 'app-side.js').toString(), {
    Buffer, setTimeout, clearTimeout, setInterval, clearInterval,
    console, messaging: { peerSocket }, Logger: { getLogger: () => ({}) },
    sideService: { appInfo: JSON.parse(read(side, 'app.json')) }, getApp: () => ({ port2: 21 }),
    settings: { settingsStorage: storage },
    AppSideService(s) { service = s },
    async fetch({ url, ...opts }) {
      contacted.push(url)
      if (url === endpoint) {
        const { method, params } = JSON.parse(opts.body)
        assert.equal(method, 'tools/call')
        assert.equal(opts.headers.Authorization, 'Bearer ' + token)
        assert.equal(opts.headers['Mcp-Protocol-Version'], '2026-07-28')
        assert.equal(opts.headers['Mcp-Name'], params.name)
        toolCalls.push(params)
        const content = {
          t3_project_list: { projects: [{ id: 'p1', title: 'Casa' }] },
          orchestrator_capabilities: { providers: [{ providerInstanceId: 'codex', models: [{ id: 'model-1' }] }] },
          t3_thread_launch: { threadId: 'remote-chat' },
          t3_thread_list: { threads: [{ threadId: 'remote-chat', title: 'Caffè', status: 'running' }], nextCursor: 10 },
          t3_thread_read: {
            thread: { threadId: 'remote-chat', title: 'Caffè', latestRunId: 'run', status: 'completed' },
            items: [
              { type: 'assistant_message', runId: 'previous', text: 'Vecchio messaggio' },
              { type: 'assistant_message', runId: 'run', text: 'Arriva' },
              { type: 'assistant_message', runId: 'run', text: 'Ricevuto caffè' }
            ]
          },
          t3_thread_send: { threadId: 'remote-chat' }
        }[params.name]
        const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent: content } })
        return { body: params.name === 't3_thread_read' ? 'event: message\ndata: ' + payload + '\n\n' : payload }
      }
      return { body: await (await fetch('http://127.0.0.1:' + api.address().port + '/watch', opts)).text() }
    }
  })
  service.onInit()
  t.after(() => service.onDestroy())
  const call = req => new Promise((resolve, reject) =>
    service.onRequest(req, (e, data) => e ? reject(e) : resolve(data)))
  if (urls.length) {
    const { ticket, projects } = await call({ method: 'menu' })
    assert.equal(contacted[0], urls[0] + '/watch')
    const { state, chat } = await call({ method: 'ask', ticket, project: projects[0].id, text: 'caffè' })
    assert.equal(state, 'running')
    fake.reply('mcp:0', 'Ricevuto caffè')
    assert.equal((await call({ method: 'show', chat })).text, 'Ricevuto caffè')
  } else {
    assert.equal(key, '')
    assert.match((await call({ method: 'menu' })).error, /impostazioni di Zepp/)
  }
  const firstRemote = contacted.length

  let settingsPage
  runInNewContext(read(side, 'setting.js').toString(), {
    AppSettingsPage(page) { settingsPage = page }, TextInput: props => props, Button: props => props
  })
  settingsPage.build({ settingsStorage: storage }).onChange(JSON.stringify({ url: endpoint, token, expiresAt: Date.now() + 60000 }))
  const menu = await call({ method: 'menu' })
  assert.equal(menu.state, 'menu')
  assert.equal(menu.voice, false)
  assert.equal(menu.projects[0].title, 'Casa')
  assert.equal(menu.provider, 'codex')
  const request = { method: 'ask', ticket: menu.ticket, project: 'p1', provider: 'codex', text: 'caffè' }
  assert.equal((await call(request)).chat, 'remote-chat')
  assert.equal((await call(request)).chat, 'remote-chat')
  const launches = toolCalls.filter(tool => tool.name === 't3_thread_launch')
  assert.equal(launches[0].arguments.clientRequestId, menu.ticket)
  assert.equal(launches[1].arguments.clientRequestId, menu.ticket)
  assert.equal(launches[0].arguments.modelSelection.instanceId, 'codex')
  const list = await call({ method: 'chats', after: 10 })
  assert.equal(list.chats[0].id, 'remote-chat')
  assert.equal(toolCalls.at(-1).arguments.cursor, 10)
  const shown = await call({ method: 'show', chat: 'remote-chat' })
  assert.equal(shown.text, 'Ricevuto caffè')
  await call({ method: 'ask', ticket: shown.ticket, chat: shown.chat, text: 'grazie' })
  assert.equal(toolCalls.at(-1).name, 't3_thread_send')
  assert.equal(toolCalls.at(-1).arguments.threadId, shown.chat)
  assert.equal(contacted.slice(firstRemote).every(url => url === endpoint), true)
  settingsPage.build({ settingsStorage: storage }).onClick()
  if (urls.length) {
    assert.equal((await call({ method: 'menu' })).state, 'menu')
    assert.equal(contacted.at(-1), urls[0] + '/watch')
  } else {
    assert.match((await call({ method: 'menu' })).error, /impostazioni di Zepp/)
  }
})
