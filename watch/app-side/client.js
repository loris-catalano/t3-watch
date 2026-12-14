import { seal, open } from '../shared/wire.js'

export async function exchange(request, storage, send) {
  const config = (storage.getItem('mac') || '').trim()
  const match = /^T3W1 (https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?) ([0-9a-f]{64})$/.exec(config)
  if (!match) return { error: 'Incolla il codice del Mac nelle impostazioni di T3 Watch in Zepp.' }
  const [, url, key] = match
  const now = Date.now()
  const counter = Math.max(now, Number(storage.getItem('counter') || 0) + 1)
  storage.setItem('counter', String(counter))
  // Il suffisso riduce il rischio di collisioni se si azzerano le impostazioni.
  let nonce = counter.toString(16).padStart(14, '0')
  for (let i = 0; i < 4; i++) {
    nonce += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0')
  }
  const data = seal(key, nonce, { now, request })
  const { body } = await send({
    url: url + '/watch', method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonce, data })
  })
  const result = typeof body === 'string' ? JSON.parse(body) : body
  if (!result || !result.data) return { error: 'Verifica il codice del Mac e gli orari dei dispositivi.' }
  return open(key, nonce, result.data, true)
}
