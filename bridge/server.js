import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { open, seal } from '../watch/shared/wire.js'

export function watchServer(key, handle, { replayFile = ':memory:' } = {}) {
  if (replayFile !== ':memory:') writeFileSync(replayFile, '', { flag: 'a', mode: 0o600 })
  const seen = new DatabaseSync(replayFile)
  seen.exec('CREATE TABLE IF NOT EXISTS seen (nonce TEXT PRIMARY KEY, expiry INTEGER NOT NULL)')
  const expire = seen.prepare('DELETE FROM seen WHERE expiry < ?')
  const remember = seen.prepare('INSERT OR IGNORE INTO seen (nonce, expiry) VALUES (?, ?)')
  const windowMs = 120000
  // Cifrato, ogni carattere del JSON ne occupa 4, e 3000 di prompt possono
  // diventare 18000 nel JSON se sono tutti di controllo.
  const maxBody = 80000
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    const reject = code => res.writeHead(code).end('{}')
    if (req.method !== 'POST' || req.url !== '/watch') return reject(404)
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk.toString('ascii')
        if (body.length > maxBody) return reject(413)
      }
      const { nonce, data } = JSON.parse(body)
      if (typeof nonce !== 'string' || typeof data !== 'string') return reject(400)
      const { now, request } = open(key, nonce, data)
      const time = Date.now()
      if (!Number.isSafeInteger(now) || Math.abs(time - now) > windowMs) return reject(403)
      expire.run(time)
      if (!remember.run(nonce, now + windowMs).changes) return reject(409)
      const result = await handle(request)
      res.end(JSON.stringify({ data: seal(key, nonce, result, true) }))
    } catch {
      reject(400)
    }
  })
  server.once('close', () => seen.close())
  return server
}
