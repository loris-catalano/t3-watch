import { identity, pairing } from '../shared/pair.js'
import { open } from '../shared/wire.js'
import { address } from './host.js'

let device
let serverKey

export async function connect(seed, storage, send, host = address) {
  if (seed) {
    device = identity(seed)
    serverKey = null
  }
  if (!device || !host) return { error: 'Riapri T3 Watch e riprova.' }
  const { body } = await send({
    url: 'http://' + host + ':47864/pair', method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pub: device.pub })
  })
  const msg = typeof body === 'string' ? JSON.parse(body) : body
  if (msg.error) return { error: msg.error }
  if (serverKey && serverKey !== msg.peer) return { error: 'Il Mac è cambiato. Riprova.' }
  serverKey = msg.peer
  const { key, code } = pairing(device, msg.peer, false)
  if (!msg.data) return { state: 'pair', code }
  const { config } = open(key, msg.nonce, msg.data, true)
  storage.setItem('mac', config)
  device = null
  return { state: 'linked' }
}
