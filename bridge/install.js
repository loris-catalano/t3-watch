import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import qr from 'qrcode-terminal'
import { watchHosts } from './host.js'

export function roundPackage(dir = 'watch/dist') {
  const file = readdirSync(dir).filter(name => name.endsWith('.zab')).sort().pop()
  if (!file) throw new Error('Esegui prima npm run build.')
  const read = path => execFileSync('/usr/bin/unzip', ['-p', dir + '/' + file, path])
  const { zpks } = JSON.parse(read('manifest.json'))
  const pkg = zpks.find(p => p.platforms.some(entry =>
    entry.screenType === 'round' && entry.screenResolution === '466x466'))
  if (!pkg) throw new Error('Manca il pacchetto da 466 px.')
  const archive = read(pkg.name)
  // Il tar di macOS (libarchive) legge gli ZIP annidati direttamente da stdin.
  const entry = (input, name) => execFileSync('/usr/bin/tar', ['-xOf', '-', name], { input })
  for (const part of ['device.zip', 'app-side.zip']) {
    const info = JSON.parse(entry(entry(archive, part), 'app.json'))
    if (info.packageInfo?.mode !== 'preview' || info.app?.appType !== 'app') {
      throw new Error(part + ' non è una preview Mini Program. Riesegui npm run installa.')
    }
  }
  return archive
}

// Stesso formato della preview locale di Zeus. Esponi solo il pacchetto
// rotondo in memoria e chiudi il server dopo dieci minuti.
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
    throw new Error('Per installare in sicurezza attiva Tailscale su Mac e telefono e usa npm run installa oppure npm run installa:connect.')
  }
  const { hosts: [host] } = watchHosts()
  // Il percorso casuale è necessario anche sulla rete locale.
  const server = installer(roundPackage())
  server.listen(0, host, () => {
    qr.generate('zpkd1://' + host + ':' + server.address().port + server.packagePath, { small: true })
    console.log('In Zepp: Modalità sviluppatore → Scansiona → Mini Program. QR valido 10 minuti.')
    console.log('Quando T3 Watch è sull’orologio premi Ctrl+C. Non serve altro.')
    setTimeout(() => process.exit(), 600000).unref()
  })
}
