import { seal, open } from '../shared/wire.js'

export function limit(job, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tempo scaduto')), ms)
    job.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) }
    )
  })
}

async function post(url, key, request, storage, send) {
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
  if (!result || !result.data) return null
  return open(key, nonce, result.data, true)
}

// Prova prima l'indirizzo che ha funzionato l'ultima volta. Ripetere un invio
// su un altro indirizzo è sicuro: il biglietto vale una volta sola.
export async function exchange(request, { urls, key }, storage, send, ms = 6000) {
  const good = storage.getItem('url')
  let refused = false
  for (const url of urls.slice().sort((a, b) => (b === good) - (a === good))) {
    try {
      const result = await limit(post(url, key, request, storage, send), ms)
      if (result === null) {
        refused = true
        continue
      }
      storage.setItem('url', url)
      return result
    } catch {}
  }
  if (refused) return { error: 'Richiesta rifiutata. Controlla data e ora, poi reinstalla T3 Watch.' }
  return { error: 'Mac non raggiungibile. Verifica che sia sveglio e che telefono e Mac siano sulla stessa rete o connessi a Tailscale.' }
}
