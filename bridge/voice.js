import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dir } from './config.js'

const binary = join(dir, 'stt')
const maxTake = 1000000 // 60 seconds are about 170 KB, but the watch picks the bitrate
const maxChunk = 4000 // in base64, 3000 bytes

// Builds the transcriber. Without Swift tools or with an old macOS the
// bridge still works and the watch uses the system voice.
export function buildTranscriber(file = binary, source = join(import.meta.dirname, 'stt.swift')) {
  const fresh = file + '.new'
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    execFileSync('/usr/bin/swiftc', ['-O', '-parse-as-library', source, '-o', fresh], { stdio: 'pipe' })
    const language = execFileSync(fresh, ['prepare'], { encoding: 'utf8', stdio: 'pipe' }).trim()
    renameSync(fresh, file)
    return language
  } catch {
    rmSync(fresh, { force: true })
    rmSync(file, { force: true })
  }
}

// The audio goes through stdin: it never reaches the Mac's disk.
export function transcriber(file = binary) {
  if (!existsSync(file)) return undefined
  return audio => new Promise((resolve, reject) => {
    const child = execFile(file, { timeout: 30000 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim().split('\n')[0] || 'transcriber stopped'))
      try { resolve(JSON.parse(stdout).text) } catch { reject(new Error('invalid response')) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(audio)
  })
}

const yes = value => value === true ? 'yes' : value === false ? 'no' : '?'
const number = value => Number.isFinite(value) ? Math.round(value) : '?'

// One line per recording, measurements only: never the text.
function report(s, bytes, ms, outcome) {
  return 'Dictation end=' + (typeof s?.end === 'string' && /^[a-z]{1,12}$/.test(s.end) ? s.end : '?') +
    ' startup=' + number(s?.start) + 'ms start_event=' + yes(s?.started) +
    ' file_grows=' + yes(s?.grew) + ' packets=' + number(s?.packets) + ' silk=' + yes(s?.silk) + ' toc=' + number(s?.toc) +
    ' speech=' + number(s?.speech) + 'ms compute=' + number(s?.ear) + 'ms stop_event=' + yes(s?.stopped) +
    ' bytes=' + bytes + ' upload=' + number(s?.ms) + 'ms/' + number(s?.sends) +
    ' transcription=' + ms + 'ms result=' + outcome +
    (typeof s?.error === 'string' ? ' error=' + s.error.replace(/[^\w .:,/-]/g, '').slice(0, 80) : '')
}

// Recordings arrive in pieces from the watch. They stay in memory only until
// transcribed, or for two minutes if abandoned. The reply always says which
// byte to continue from: a repeated or misplaced piece does no harm.
export function dictation(transcribe, { wait = 4000, keep = 120000, log = console.log } = {}) {
  const takes = new Map()

  async function finish(take, stats) {
    const audio = Buffer.concat(take.parts)
    take.parts = []
    const start = Date.now()
    let reply, outcome
    try {
      const text = audio.length ? String(await transcribe(audio)).trim() : ''
      reply = { state: 'draft', text: text.slice(0, 2000) }
      outcome = text ? 'text' : 'empty'
    } catch (error) {
      console.error(new Date().toISOString(), 'Transcription:', error.message)
      reply = { state: 'draft', text: '', error: 'The Mac could not transcribe.' }
      outcome = 'error'
    }
    log(new Date().toISOString(), report(stats, audio.length, Date.now() - start, outcome))
    // Volume and voice every 100 ms, to tune the pause on real recordings.
    if (typeof stats?.trace === 'string' && /^[A-Za-z0-9+/]{2,1400}$/.test(stats.trace)) log(new Date().toISOString(), 'Trace ' + stats.trace)
    return reply
  }

  async function handle({ id, offset, data, end, stats }) {
    if (typeof id !== 'string' || !/^[0-9a-z]{1,20}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0 ||
      typeof data !== 'string' || data.length > maxChunk || !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
      return { error: 'Invalid audio.' }
    }
    let take = takes.get(id)
    if (!take) {
      // The bridge restarted or already forgot: start over.
      if (offset) return { state: 'audio', next: 0 }
      if (takes.size === 3) forget(takes.keys().next().value)
      takes.set(id, take = { parts: [], size: 0 })
    }
    clearTimeout(take.timer)
    take.timer = setTimeout(() => takes.delete(id), keep).unref()
    const bytes = Buffer.from(data, 'base64')
    if (!take.reply) {
      if (offset !== take.size) return { state: 'audio', next: take.size }
      if (take.size + bytes.length > maxTake) {
        forget(id)
        return { state: 'draft', text: '', error: 'Recording too long.' }
      }
      take.parts.push(bytes)
      take.size += bytes.length
      if (end) take.reply = finish(take, stats)
    }
    const next = { state: 'audio', next: take.size }
    if (!end) return next
    // If more time is needed the watch repeats the last piece, before the request expires.
    let timer
    const later = new Promise(resolve => { timer = setTimeout(resolve, wait, next) })
    return Promise.race([take.reply, later]).finally(() => clearTimeout(timer))
  }

  function forget(id) {
    clearTimeout(takes.get(id).timer)
    takes.delete(id)
  }

  return { handle, pending: () => [...takes.values()].reduce((sum, take) => sum + take.parts.length, 0) }
}
