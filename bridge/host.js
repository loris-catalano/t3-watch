import { execFileSync } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { writeFileSync } from 'node:fs'
import { loadKey, port } from './config.js'

export function wifiAddress() {
  const nic = process.env.WATCH_INTERFACE || 'en0'
  return networkInterfaces()[nic]?.find(entry => entry.family === 'IPv4' && !entry.internal)?.address
}

if (import.meta.main) {
  const ip = wifiAddress()
  if (!ip) throw new Error('Collega il Mac al Wi-Fi e riprova.')
  // Il nome .local è la riserva se il router assegna un altro indirizzo.
  const name = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim()
  const urls = [ip, name + '.local'].map(host => 'http://' + host + ':' + port)
  writeFileSync('watch/app-side/host.js', '// Privato, generato da bridge/host.js\n' +
    'export const urls = ' + JSON.stringify(urls) + '\n' +
    'export const key = ' + JSON.stringify(loadKey()) + '\n')
}
