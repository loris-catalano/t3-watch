import { identity, pairing } from '../shared/pair.js'
import { open } from '../shared/wire.js'
import { address, secret } from './host.js'

let device
let serverKey

// La chiave del telefono nasce sul Mac a ogni build. L'orologio non la genera:
// encryptKey di @zos/crypto blocca il firmware di Active 2.
export async function connect(start, storage, send, host = address) {
  if (!host) return { error: 'Riapri T3 Watch e riprova.' }
  device = device || identity(secret)
  if (start) serverKey = null
  const { body } = await send({
    url: 'http://' + host + ':47864/pair', method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pub: device.pub })
  })
  const msg = typeof body === 'string' ? JSON.parse(body) : body
  if (msg.error) return { error: msg.error }
  if (serverKey && serverKey !== msg.peer) return { error: 'Il Mac è cambiato. Riprova.' }
  const shown = serverKey === msg.peer
  serverKey = msg.peer
  const { key, code } = pairing(device, msg.peer, false)
  // Accetta la configurazione solo da un Mac di cui il polso ha già mostrato il codice.
  if (!msg.data || !shown) return { state: 'pair', code }
  const { config } = open(key, msg.nonce, msg.data, true)
  storage.setItem('mac', config)
  serverKey = null
  return { state: 'linked' }
}
