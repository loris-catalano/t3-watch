import { create, id, codec } from '@zos/media'
import { openSync, readSync, closeSync, statSync, rmSync, O_RDONLY } from '@zos/fs'
import { listener } from './ear.js'

const file = 'voce.opus'
const poll = 250
const chunk = 3000
// Riprese troppo vicine o troppo brevi possono bloccare il microfono fino al
// riavvio dell'orologio (visto su Amazfit Balance).
const gap = 2000
const shortest = 1000
let freeAt = 0
let open = false
// Il firmware concede un solo registratore alla volta: finché il primo è vivo,
// un'altra create() non restituisce nulla, e un ascoltatore che cita il
// registratore lo tiene vivo per sempre. Quindi se ne usa uno solo, con
// ascoltatori aggiunti una volta che passano gli eventi alla ripresa in corso.
let mic
let events = false
let current

export const micUsed = () => { freeAt = Date.now() + gap }
export const micWait = () => open ? poll : Math.max(0, Math.min(gap, freeAt - Date.now()))

export function forget() {
  try { rmSync({ path: file }) } catch {}
}

function size() {
  try { return statSync({ path: file }).size || 0 } catch { return 0 }
}

// Riapre il file ogni volta: un file già aperto non mostra i byte nuovi.
function slice(from, max) {
  const length = Math.min(size() - from, max)
  if (length <= 0) return new Uint8Array(0)
  const fd = openSync({ path: file, flag: O_RDONLY })
  try {
    const buffer = new ArrayBuffer(length)
    const got = readSync({ fd, buffer, options: { offset: 0, length, position: from } })
    return new Uint8Array(buffer, 0, Math.max(0, got))
  } finally { closeSync({ fd }) }
}

function connect() {
  const made = create(id.RECORDER)
  if (!made) throw 'occupato'
  if (made.error) throw made.error
  mic = made
  try {
    mic.addEventListener(mic.event.START, ok => current && current.onStart(ok))
    mic.addEventListener(mic.event.STOP, () => current && current.onStop())
    events = true
  } catch {}
}

// Senza più riferimenti il firmware lo libera, e se ne può creare un altro.
function drop() {
  try { mic.stop() } catch {}
  mic = undefined
  events = false
}

// Una ripresa. onStart quando il microfono registra davvero, onTick ogni 250 ms,
// onStop appena si ferma, onEnd una volta sola, a file chiuso.
// Si ferma da sola solo se il file cresce e i pacchetti dicono se c'è voce.
export function record({ onStart, onTick, onStop, onEnd }) {
  forget()
  const ear = listener()
  const opened = Date.now()
  const stats = { end: null, start: null, started: false, grew: false, stopped: false, ear: 0 }
  let phase = 'apertura' // poi registra, ferma, chiusa
  let read = 0
  let timer, startedAt, haltedAt

  function drain() {
    try {
      for (let bytes = slice(read, 4096); bytes.length; bytes = slice(read, 4096)) {
        read += bytes.length
        const start = Date.now()
        ear.feed(bytes)
        stats.ear += Date.now() - start
      }
    } catch {}
  }

  function begin() {
    if (phase !== 'apertura') return
    phase = 'registra'
    startedAt = Date.now()
    stats.start = startedAt - opened
    onStart()
  }

  function active() {
    try { return mic.getStatus() === mic.state.RECORDING } catch { return false }
  }

  function tick() {
    drain()
    const now = Date.now()
    if (read) stats.grew = true
    if (phase === 'apertura') {
      // Alcuni firmware non hanno eventi né stato: lì basta che start() sia riuscito.
      if (read || active() || !events) begin()
      else if (now - opened >= 3000) return end('muto')
    }
    if (phase === 'registra') {
      const live = read > 0 && ear.silk
      const spoke = ear.speechMs >= 200
      // I 200 ms in più sono la coda dell'ultima parola.
      const pause = live && spoke ? Math.max(0, ear.silenceMs - 200) : 0
      if (pause >= 2000) return end('silenzio')
      if (live && !spoke && ear.ms >= 6000) return end('vuoto')
      if (now - startedAt >= 60000) return end('tempo')
      onTick({ ms: now - startedAt, live, pause })
    }
    timer = setTimeout(tick, poll)
  }

  function end(reason) {
    if (phase === 'ferma' || phase === 'chiusa') return
    phase = 'ferma'
    stats.end = reason
    clearTimeout(timer)
    const early = shortest - (Date.now() - opened)
    if (early > 0) timer = setTimeout(halt, early)
    else halt()
    if (reason !== 'muto' && reason !== 'annullata') onStop()
  }

  function halt() {
    if (haltedAt) return
    clearTimeout(timer)
    haltedAt = Date.now()
    try { mic.stop() } catch {}
    micUsed()
    timer = setTimeout(settle, poll)
  }

  // Il file è completo quando non cresce più. L'evento STOP può non arrivare.
  function settle() {
    const longest = stats.end === 'muto' ? 700 : 3000
    const before = read
    drain()
    const waited = Date.now() - haltedAt
    const still = read > 0 && read === before && (stats.stopped || waited >= 700)
    if (!still && waited < longest) {
      timer = setTimeout(settle, poll)
      return
    }
    finished()
  }

  function finished() {
    close()
    onEnd({ ...stats, packets: ear.packets, toc: ear.toc, silk: ear.packets > 0 && ear.silk, speech: ear.speechMs, trace: ear.trace }, read)
  }

  function close() {
    phase = 'chiusa'
    open = false
    current = undefined
    // Se non è partito, la prossima volta se ne prova uno nuovo.
    if (stats.end === 'muto') drop()
    clearTimeout(timer)
    micUsed()
  }

  current = {
    onStart(ok) {
      if (ok === false) return end('muto')
      stats.started = true
      begin()
    },
    // Prima dell'avvio può essere solo la coda della ripresa precedente.
    onStop() {
      if (phase === 'apertura') return
      stats.stopped = true
      end('sistema')
    }
  }

  // Se il registratore dà errore si riprova una volta sola, con uno nuovo.
  function start() {
    let step = 'crea'
    try {
      if (!mic) connect()
      step = 'formato'
      mic.setFormat(codec.OPUS, { target_file: 'data://' + file })
      step = 'avvio'
      mic.start()
    } catch (error) {
      drop()
      const again = !stats.error
      stats.error = step + ': ' + String(error && error.message || error).replace(/[^\w .:,/-]/g, '').slice(0, 60)
      if (again) timer = setTimeout(start, 500)
      else {
        stats.end = 'negato'
        finished()
      }
      return
    }
    // START può essere già arrivato, anche con un rifiuto.
    if (!stats.end) timer = setTimeout(tick, poll)
  }
  open = true
  start()

  return {
    // Un tocco nel primo secondo è quasi sempre quello che ha aperto la schermata.
    finish() {
      if (phase === 'registra' && Date.now() - opened >= shortest) end('tocco')
    },
    cancel() {
      onEnd = forget
      if (phase === 'chiusa') forget()
      else end('annullata')
    },
    // L'app si chiude: niente timer, il microfono va lasciato subito.
    release() {
      if (phase !== 'chiusa') {
        halt()
        close()
      }
      drop()
    }
  }
}

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Zepp non garantisce Buffer né btoa.
export function base64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0)
    text += letters[n >> 18] + letters[n >> 12 & 63] +
      (i + 1 < bytes.length ? letters[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? letters[n & 63] : '=')
  }
  return text
}

// Manda il file un pezzo alla volta, anche mentre cresce. Il Mac risponde da
// quale byte continuare, quindi un pezzo perso o ripetuto si corregge da solo.
export function sender({ request, onText, onFail }) {
  const take = Date.now().toString(36)
  let sent = 0
  let best = 0
  let tries = 0
  let restarts = 0
  let ms = 0
  let sends = 0
  let busy = false
  let closed = false
  let total, stats, timer, answer

  // Un errore può arrivare a ripresa aperta: si mostra solo alla fine.
  function reply() {
    closed = true
    onText(answer.text, answer.error)
  }

  function next() {
    if (busy || closed || answer) return
    let bytes
    try { bytes = slice(sent, chunk) } catch { return failed() }
    const end = !!stats && sent + bytes.length >= total
    if (!end && bytes.length < chunk) return stats ? failed() : undefined
    busy = true
    const start = Date.now()
    const done = fn => result => {
      if (closed) return
      busy = false
      ms += Date.now() - start
      sends++
      fn(result)
    }
    const piece = { method: 'audio', id: take, offset: sent, data: base64(bytes), end }
    if (end) piece.stats = { ...stats, ms, sends }
    Promise.resolve().then(() => request(piece)).then(done(result => {
      if (result && result.state === 'draft') {
        answer = result
        return stats && reply()
      }
      if (!result || result.state !== 'audio') return failed(result && result.error)
      const waiting = end && result.next === total
      // Il ponte ha dimenticato la ripresa: i pezzi rimandati contano di nuovo
      // come progressi, ma poche volte, altrimenti non si finirebbe mai.
      if (!waiting && result.next < sent && restarts++ < 3) best = result.next
      sent = waiting ? sent : result.next
      if (sent > best || waiting) tries = 0
      else if (++tries > 3) return failed()
      best = Math.max(best, sent)
      next()
    }), done(() => failed()))
  }

  // Durante la ripresa si ritenta con calma; dopo, al secondo errore si avvisa.
  function failed(error) {
    if (stats && ++tries >= 2) {
      tries = restarts = 0
      return onFail(error)
    }
    busy = true
    timer = setTimeout(() => { busy = false; next() }, 1500)
  }

  return {
    next,
    end(result, bytes) {
      stats = result
      total = bytes
      tries = restarts = 0
      if (answer) reply()
      else next()
    },
    close() {
      closed = true
      clearTimeout(timer)
    }
  }
}
