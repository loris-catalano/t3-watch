import { networkInterfaces } from 'node:os'
import { writeFileSync } from 'node:fs'

const nic = process.env.WATCH_INTERFACE || 'en0'
const ip = networkInterfaces()[nic]?.find(entry => entry.family === 'IPv4' && !entry.internal)?.address
if (!ip) console.warn('Wi-Fi assente. Disponibile solo il collegamento manuale.')
writeFileSync('watch/app-side/host.js', 'export const address = ' + JSON.stringify(ip || '') + '\n')
