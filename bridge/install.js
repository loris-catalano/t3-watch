import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import qr from 'qrcode-terminal'
import { watchHosts } from './host.js'

export function roundPackage(dir = 'watch/dist') {
  const file = readdirSync(dir).filter(name => name.endsWith('.zab')).sort().pop()
  if (!file) throw new Error('Run npm run build first.')
  const read = path => execFileSync('/usr/bin/unzip', ['-p', dir + '/' + file, path])
  const { zpks } = JSON.parse(read('manifest.json'))
  const pkg = zpks.find(p => p.platforms.some(entry =>
    entry.screenType === 'round' && entry.screenResolution === '466x466'))
  if (!pkg) throw new Error('The 466 px package is missing.')
  const archive = read(pkg.name)
  // The macOS tar (libarchive) reads nested ZIPs directly from stdin.
  const entry = (input, name) => execFileSync('/usr/bin/tar', ['-xOf', '-', name], { input })
  for (const part of ['device.zip', 'app-side.zip']) {
    const info = JSON.parse(entry(entry(archive, part), 'app.json'))
    if (info.packageInfo?.mode !== 'preview' || info.app?.appType !== 'app') {
      throw new Error(part + ' is not a Mini Program preview. Run npm run setup again.')
    }
  }
  return archive
}

// Same format as the Zeus local preview. Serve only the round package
// from memory and close the server after ten minutes.
const packagePath = '/dist/T3-Watch.zip'

export function installer(pkg, path = '/' + randomBytes(16).toString('hex') + packagePath) {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url.split('?')[0] !== path) {
      return res.writeHead(404).end()
    }
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': pkg.length })
    res.end(pkg)
  })
  server.packagePath = path
  return server
}

if (import.meta.main) {
  if (process.env.T3_WATCH_TAILSCALE !== '1') {
    throw new Error('To install safely, turn on Tailscale on the Mac and the phone, then use npm run setup or npm run setup:connect.')
  }
  const { hosts: [host] } = watchHosts()
  // The random path is needed on the local network too.
  const server = installer(roundPackage())
  server.listen(0, host, () => {
    qr.generate('zpkd1://' + host + ':' + server.address().port + server.packagePath, { small: true })
    console.log('In Zepp: Developer mode → Scan → Mini Program. QR valid for 10 minutes.')
    console.log('When T3 Watch is on the watch, press Ctrl+C. Nothing else is needed.')
    setTimeout(() => process.exit(), 600000).unref()
  })
}
