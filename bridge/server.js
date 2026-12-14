import { createServer } from 'node:http'
import { open, seal } from '../watch/shared/wire.js'

export function watchServer(key, handle) {
  const seen = new Map()
  const windowMs = 120000
  // Cifrato, ogni carattere del JSON ne occupa 4, e 3000 di prompt possono
  // diventare 18000 nel JSON se sono tutti di controllo.
  const maxBody = 80000
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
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
      for (const [id, expiry] of seen) if (expiry < time) seen.delete(id)
      if (seen.has(nonce)) return reject(409)
      seen.set(nonce, now + windowMs)
      const result = await handle(request)
      res.end(JSON.stringify({ data: seal(key, nonce, result, true) }))
    } catch {
      reject(400)
    }
  })
}
