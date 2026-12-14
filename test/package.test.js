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
  // Il pacchetto contiene già indirizzo e chiave: nessun abbinamento.
  const fake = fakeT3()
  const api = watchServer(key, session(fake.agent))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const storage = { getItem(k) { return this[k] }, setItem(k, v) { this[k] = v } }
  let service
  const contacted = []
  const peerSocket = new EventEmitter()
  runInNewContext(read(side, 'app-side.js').toString(), {
    Buffer, setTimeout, clearTimeout, setInterval, clearInterval,
    console, messaging: { peerSocket }, Logger: { getLogger: () => ({}) },
    sideService: { appInfo: JSON.parse(read(side, 'app.json')) }, getApp: () => ({ port2: 21 }),
    settings: { settingsStorage: storage },
    AppSideService(s) { service = s },
    async fetch({ url, ...opts }) {
      contacted.push(url)
      return { body: await (await fetch('http://127.0.0.1:' + api.address().port + '/watch', opts)).text() }
    }
  })
  service.onInit()
  t.after(() => service.onDestroy())
  const call = req => new Promise((resolve, reject) =>
    service.onRequest(req, (e, data) => e ? reject(e) : resolve(data)))
  const { ticket, projects } = await call({ method: 'menu' })
  assert.equal(contacted[0], urls[0] + '/watch')
  const { state, chat } = await call({ method: 'ask', ticket, project: projects[0].id, text: 'caffè' })
  assert.equal(state, 'running')
  fake.reply('mcp:0', 'Ricevuto caffè')
  assert.equal((await call({ method: 'show', chat })).text, 'Ricevuto caffè')
})
