import { networkInterfaces } from 'node:os'
import { writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const nic = process.env.WATCH_INTERFACE || 'en0'
const ip = networkInterfaces()[nic]?.find(entry => entry.family === 'IPv4' && !entry.internal)?.address
if (!ip) console.warn('Wi-Fi assente. Disponibile solo il collegamento manuale.')
writeFileSync('watch/app-side/host.js', 'export const address = ' + JSON.stringify(ip || '') + '\n' +
  '// Privato, diverso per ogni build\nexport const secret = ' + JSON.stringify(randomBytes(32).toString('hex')) + '\n')
