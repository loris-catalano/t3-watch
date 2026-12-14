import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const port = 47863
const dir = join(homedir(), '.config/t3-watch')

// Una chiave per sempre, condivisa tra questo Mac e l'app installata.
export function loadKey(folder = dir) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const file = join(folder, 'key')
  try {
    writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (error) { if (error.code !== 'EEXIST') throw error }
  const key = readFileSync(file, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Chiave non valida in ' + file)
  return key
}

// Ricorda l'ultima chat aperta dall'orologio anche dopo un riavvio.
export function chatStore(folder = dir) {
  const file = join(folder, 'chat.json')
  return {
    load() { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } },
    save(chat) { writeFileSync(file, JSON.stringify(chat), { mode: 0o600 }) }
  }
}
