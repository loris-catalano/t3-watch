import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { identity, pairing } from '../watch/shared/pair.js'
import { seal } from '../watch/shared/wire.js'

// Una sola richiesta in attesa. Il codice si inserisce esclusivamente sul Mac.
// La porta di abbinamento resta sulla LAN anche quando si usa il tunnel.
export function pairingServer(config, approve) {
  let pending
  return createServer({ headersTimeout: 5000, requestTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    const reply = data => res.end(JSON.stringify(data))
    if (req.method !== 'POST' || req.url !== '/pair') return res.writeHead(404).end('{}')
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk.toString('ascii')
        if (body.length > 256) return res.writeHead(413).end('{}')
      }
      const { pub } = JSON.parse(body)
      if (typeof pub !== 'string' || !/^[0-9a-f]{64}$/.test(pub)) return reply({ error: 'Richiesta non valida.' })
      if (!pending) {
        const mac = identity(randomBytes(32).toString('hex'))
        const { key, code } = pairing(mac, pub, true)
        const state = { pub, result: { peer: mac.pub } }
        pending = state
        Promise.resolve().then(() => approve(code)).then(ok => {
          if (!ok) {
            state.result = { error: 'Codice errato. Riprova dal Mac.' }
            pending = null
            return
          }
          const nonce = randomBytes(23).toString('hex')
          state.result = { peer: mac.pub, nonce, data: seal(key, nonce, { config }, true) }
        }).catch(() => { state.result = { error: 'Abbinamento interrotto.' } })
      }
      if (pub !== pending.pub) return reply({ error: 'Altro abbinamento in corso. Riavvia il ponte sul Mac.' })
      reply(pending.result)
    } catch { reply({ error: 'Abbinamento non valido.' }) }
  })
}
