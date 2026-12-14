import { pairingServer } from '../bridge/pair.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { once, EventEmitter } from 'node:events'
import { roundPackage, installer } from '../bridge/install.js'
import { watchServer } from '../bridge/server.js'
import { conversation } from '../bridge/conversation.js'

test('il pacchetto installabile include Active 2 e il servizio Zepp compilato parla col ponte', async t => {
  const dir = mkdtempSync(join(tmpdir(), 't3w-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const packages = installer(roundPackage())
  packages.listen(0, '127.0.0.1')
  await once(packages, 'listening')
  t.after(() => packages.close())
  const response = await fetch('http://127.0.0.1:' + packages.address().port + '/dist/T3-Watch.zip')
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
  const key = randomBytes(32).toString('hex')
  const api = watchServer(key, conversation({
    inspect: async () => ({ status: 'idle' }),
    send: async text => ({ status: 'completed', reply: 'Ricevuto ' + text })
  }, 'Chat di prova'))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const storage = {
    getItem(k) { return this[k] }, setItem(k, v) { this[k] = v }
  }
  let settingsPage, field, service
  runInNewContext(read(side, 'setting.js').toString(), {
    AppSettingsPage(p) { settingsPage = p },
    View() {}, Text() {}, TextInput(f) { field = f }
  })
  settingsPage.build({ settingsStorage: storage })
  field.onChange('T3W1 http://127.0.0.1:' + api.address().port + ' ' + key)
  const config = storage.mac
  delete storage.mac
  let confirm, expected
  const pair = pairingServer(config, code => new Promise(resolve => {
    expected = code
    confirm = resolve
  }))
  pair.listen(0, '127.0.0.1')
  await once(pair, 'listening')
  t.after(() => pair.close())
  const peerSocket = new EventEmitter()
  runInNewContext(read(side, 'app-side.js').toString(), {
    Buffer, setTimeout, clearTimeout, setInterval, clearInterval,
    console, messaging: { peerSocket }, Logger: { getLogger: () => ({}) },
    sideService: { appInfo: JSON.parse(read(side, 'app.json')) }, getApp: () => ({ port2: 21 }),
    settings: { settingsStorage: storage },
    AppSideService(s) { service = s },
    async fetch({ url, ...opts }) {
      if (url.endsWith('/pair')) url = 'http://127.0.0.1:' + pair.address().port + '/pair'
      return { body: await (await fetch(url, opts)).text() }
    }
  })
  service.onInit()
  t.after(() => service.onDestroy())
  assert.equal(peerSocket.listenerCount('message'), 1)
  const call = req => new Promise((resolve, reject) =>
    service.onRequest(req, (e, data) => e ? reject(e) : resolve(data)))
  assert.equal((await call({ method: 'ping' })).state, 'pong')
  const first = await call({ method: 'pair', start: true })
  assert.equal(first.state, 'pair', first.error)
  assert.equal(first.code, expected)
  assert.match(first.code, /^[0-9]{8}$/)
  assert.equal(storage.mac, undefined)
  confirm(false)
  const second = await call({ method: 'pair', start: true })
  assert.equal(second.code, expected)
  // Se l'app si riapre prima della conferma ritrova lo stesso codice.
  assert.equal((await call({ method: 'pair', start: true })).code, expected)
  assert.equal(storage.mac, undefined)
  assert.equal((await call({ method: 'pair' })).state, 'pair')
  confirm(true)
  // La configurazione non si accetta senza aver prima mostrato il codice.
  await call({ method: 'ping' })
  assert.equal((await call({ method: 'pair', start: true })).code, expected)
  assert.equal(storage.mac, undefined)
  assert.equal((await call({ method: 'pair' })).state, 'linked')
  assert.equal(storage.mac, config)
  const { ticket } = await call({ method: 'latest' })
  assert.ok(ticket)
  assert.equal((await call({ method: 'ask', ticket, text: 'caffè' })).state, 'running')
  assert.equal((await call({ method: 'latest' })).text, 'Ricevuto caffè')
})
