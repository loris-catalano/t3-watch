import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline/promises'
import qr from 'qrcode-terminal'
import { chooseHost } from './lan.js'

export function roundPackage(dir = 'watch/dist') {
  const file = readdirSync(dir).filter(name => name.endsWith('.zab')).sort().pop()
  if (!file) throw new Error('Esegui prima npm run build.')
  const read = path => execFileSync('/usr/bin/unzip', ['-p', dir + '/' + file, path])
  const { zpks } = JSON.parse(read('manifest.json'))
  const pkg = zpks.find(p => p.platforms.some(entry =>
    entry.screenType === 'round' && entry.screenResolution === '466x466'))
  if (!pkg) throw new Error('Manca il pacchetto da 466 px.')
  return read(pkg.name)
}

// Stesso formato della preview locale di Zeus. Esponi solo il pacchetto
// rotondo in memoria e chiudi il server dopo dieci minuti.
export function installer(pkg) {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url.split('?')[0] !== '/dist/T3-Watch.zip') {
      return res.writeHead(404).end()
    }
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': pkg.length })
    res.end(pkg)
  })
}

if (import.meta.main) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const host = await chooseHost(rl).finally(() => rl.close())
  const server = installer(roundPackage())
  server.listen(0, host, () => {
    console.log('Apri Zepp → Modalità sviluppatore → Scansiona. QR valido 10 minuti.')
    qr.generate('zpkd1://' + host + ':' + server.address().port + '/dist/T3-Watch.zip', { small: true })
    console.log('Dopo l’installazione premi Ctrl+C.')
    setTimeout(() => server.close(), 600000).unref()
  })
}
