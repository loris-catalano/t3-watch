import { execFileSync } from 'node:child_process'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { writeFileSync } from 'node:fs'
import { loadKey, port } from './config.js'

function localAddress() {
  const nic = process.env.WATCH_INTERFACE || 'en0'
  return networkInterfaces()[nic]?.find(entry => entry.family === 'IPv4' && !entry.internal)?.address
}

export function watchHosts() {
  const ip = localAddress()
  if (process.env.T3_WATCH_TAILSCALE === '1') {
    let tailnetIp
    try { tailnetIp = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8' }).trim() } catch {}
    if (!isIPv4(tailnetIp)) throw new Error('Attiva Tailscale sul Mac e riprova.')
    // Al massimo due tentativi, entrambi entro il timeout Zepp.
    return { hosts: ip ? [tailnetIp, ip] : [tailnetIp], remote: true }
  }
  if (!ip) throw new Error('Collega il Mac alla rete locale e riprova.')
  // Il nome .local è la riserva se il router assegna un altro indirizzo.
  const name = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim()
  return { hosts: [ip, name + '.local'], remote: false }
}

if (import.meta.main) {
  const connect = process.env.T3_WATCH_CONNECT === '1'
  const { hosts } = connect ? { hosts: [] } : watchHosts()
  const urls = hosts.map(host => 'http://' + host + ':' + port)
  writeFileSync('watch/app-side/host.js', '// Privato, generato da bridge/host.js\n' +
    'export const urls = ' + JSON.stringify(urls) + '\n' +
    'export const key = ' + JSON.stringify(connect ? '' : loadKey()) + '\n')
}
