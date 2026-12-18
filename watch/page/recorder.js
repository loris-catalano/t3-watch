import { create, id, codec } from '@zos/media'
import { openSync, readSync, closeSync, statSync, rmSync, O_RDONLY } from '@zos/fs'
import { listener } from './ear.js'

const file = 'voice.opus'
const poll = 250
const chunk = 3000
// Recordings too close together or too short can block the microphone until
// the watch restarts (seen on Amazfit Balance).
const gap = 2000
const shortest = 1000
let freeAt = 0
let open = false
// The firmware grants only one recorder at a time: while the first is alive,
// another create() returns nothing, and a listener that references the
// recorder keeps it alive forever. So only one is used, with listeners added
// once that pass the events to the recording in progress.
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

// Reopens the file every time: an already open file does not show new bytes.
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
  if (!made) throw 'busy'
  if (made.error) throw made.error
  mic = made
  try {
    mic.addEventListener(mic.event.START, ok => current && current.onStart(ok))
    mic.addEventListener(mic.event.STOP, () => current && current.onStop())
    events = true
  } catch {}
}

// Without references the firmware frees it, and another can be created.
function drop() {
  try { mic.stop() } catch {}
  mic = undefined
  events = false
}

// One recording. onStart when the microphone really records, onTick every 250 ms,
// onStop as soon as it stops, onEnd exactly once, with the file closed.
// It stops by itself only if the file grows and the packets say whether there is voice.
export function record({ onStart, onTick, onStop, onEnd }) {
  forget()
  const ear = listener()
  const opened = Date.now()
  const stats = { end: null, start: null, started: false, grew: false, stopped: false, ear: 0 }
  let phase = 'opening' // then recording, stopping, closed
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
    if (phase !== 'opening') return
    phase = 'recording'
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
    if (phase === 'opening') {
      // Some firmwares have neither events nor status: there it is enough that start() succeeded.
      if (read || active() || !events) begin()
      else if (now - opened >= 3000) return end('mute')
    }
    if (phase === 'recording') {
      const live = read > 0 && ear.silk
      const spoke = ear.speechMs >= 200
      // The extra 200 ms are the tail of the last word.
      const pause = live && spoke ? Math.max(0, ear.silenceMs - 200) : 0
      if (pause >= 2000) return end('silence')
      if (live && !spoke && ear.ms >= 6000) return end('empty')
      if (now - startedAt >= 60000) return end('timeout')
      onTick({ ms: now - startedAt, live, pause })
    }
    timer = setTimeout(tick, poll)
  }

  function end(reason) {
    if (phase === 'stopping' || phase === 'closed') return
    phase = 'stopping'
    stats.end = reason
    clearTimeout(timer)
    const early = shortest - (Date.now() - opened)
    if (early > 0) timer = setTimeout(halt, early)
    else halt()
    if (reason !== 'mute' && reason !== 'cancelled') onStop()
  }

  function halt() {
    if (haltedAt) return
    clearTimeout(timer)
    haltedAt = Date.now()
    try { mic.stop() } catch {}
    micUsed()
    timer = setTimeout(settle, poll)
  }

  // The file is complete when it stops growing. The STOP event may not arrive.
  function settle() {
    const longest = stats.end === 'mute' ? 700 : 3000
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
    phase = 'closed'
    open = false
    current = undefined
    // If it did not start, a new one is tried next time.
    if (stats.end === 'mute') drop()
    clearTimeout(timer)
    micUsed()
  }

  current = {
    onStart(ok) {
      if (ok === false) return end('mute')
      stats.started = true
      begin()
    },
    // Before start it can only be the tail of the previous recording.
    onStop() {
      if (phase === 'opening') return
      stats.stopped = true
      end('system')
    }
  }

  // If the recorder errors, retry just once, with a new one.
  function start() {
    let step = 'create'
    try {
      if (!mic) connect()
      step = 'format'
      mic.setFormat(codec.OPUS, { target_file: 'data://' + file })
      step = 'start'
      mic.start()
    } catch (error) {
      drop()
      const again = !stats.error
      stats.error = step + ': ' + String(error && error.message || error).replace(/[^\w .:,/-]/g, '').slice(0, 60)
      if (again) timer = setTimeout(start, 500)
      else {
        stats.end = 'denied'
        finished()
      }
      return
    }
    // START may have already arrived, even with a refusal.
    if (!stats.end) timer = setTimeout(tick, poll)
  }
  open = true
  start()

  return {
    // A tap in the first second is almost always the one that opened the screen.
    finish() {
      if (phase === 'recording' && Date.now() - opened >= shortest) end('touch')
    },
    cancel() {
      onEnd = forget
      if (phase === 'closed') forget()
      else end('cancelled')
    },
    // The app is closing: no timers, the microphone must be released right away.
    release() {
      if (phase !== 'closed') {
        halt()
        close()
      }
      drop()
    }
  }
}

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Zepp does not guarantee Buffer or btoa.
export function base64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0)
    text += letters[n >> 18] + letters[n >> 12 & 63] +
      (i + 1 < bytes.length ? letters[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? letters[n & 63] : '=')
  }
  return text
}

// Sends the file one piece at a time, even while it grows. The Mac replies with
// which byte to continue from, so a lost or repeated piece corrects itself.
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

  // An error can arrive while recording is still open: show it only at the end.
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
      // The bridge forgot the recording: resent pieces count as progress again,
      // but only a few times, otherwise it would never end.
      if (!waiting && result.next < sent && restarts++ < 3) best = result.next
      sent = waiting ? sent : result.next
      if (sent > best || waiting) tries = 0
      else if (++tries > 3) return failed()
      best = Math.max(best, sent)
      next()
    }), done(() => failed()))
  }

  // During recording retry calmly; afterwards, warn at the second error.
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
