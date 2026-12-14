import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dir } from './config.js'

const binary = join(dir, 'stt')
const maxTake = 1000000 // 60 secondi sono circa 170 KB, ma il bitrate lo sceglie l'orologio
const maxChunk = 4000 // in base64, 3000 byte

// Compila il trascrittore. Senza strumenti Swift o con un macOS vecchio il
// ponte funziona lo stesso e l'orologio usa la voce di sistema.
export function buildTranscriber(file = binary, source = join(import.meta.dirname, 'stt.swift')) {
  const fresh = file + '.nuovo'
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    execFileSync('/usr/bin/swiftc', ['-O', '-parse-as-library', source, '-o', fresh], { stdio: 'pipe' })
    const language = execFileSync(fresh, ['prepara'], { encoding: 'utf8', stdio: 'pipe' }).trim()
    renameSync(fresh, file)
    return language
  } catch {
    rmSync(fresh, { force: true })
    rmSync(file, { force: true })
  }
}

// L'audio passa da stdin: sul disco del Mac non arriva mai.
export function transcriber(file = binary) {
  if (!existsSync(file)) return undefined
  return audio => new Promise((resolve, reject) => {
    const child = execFile(file, { timeout: 30000 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim().split('\n')[0] || 'trascrittore interrotto'))
      try { resolve(JSON.parse(stdout).text) } catch { reject(new Error('risposta non valida')) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(audio)
  })
}

const yes = value => value === true ? 'sì' : value === false ? 'no' : '?'
const number = value => Number.isFinite(value) ? Math.round(value) : '?'

// Una riga per registrazione, solo misure: mai il testo.
function report(s, bytes, ms, outcome) {
  return 'Dettatura fine=' + (typeof s?.end === 'string' && /^[a-z]{1,12}$/.test(s.end) ? s.end : '?') +
    ' avvio=' + number(s?.start) + 'ms evento_start=' + yes(s?.started) +
    ' file_cresce=' + yes(s?.grew) + ' pacchetti=' + number(s?.packets) + ' silk=' + yes(s?.silk) + ' toc=' + number(s?.toc) +
    ' voce=' + number(s?.speech) + 'ms calcolo=' + number(s?.ear) + 'ms evento_stop=' + yes(s?.stopped) +
    ' byte=' + bytes + ' invio=' + number(s?.ms) + 'ms/' + number(s?.sends) +
    ' trascrizione=' + ms + 'ms esito=' + outcome +
    (typeof s?.error === 'string' ? ' errore=' + s.error.replace(/[^\w .:,/-]/g, '').slice(0, 80) : '')
}

// Registrazioni a pezzi dall'orologio. Restano in memoria solo fino alla
// trascrizione, o per due minuti se vengono abbandonate. La risposta dice
// sempre da quale byte continuare: un pezzo ripetuto o fuori posto non fa danni.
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
      outcome = text ? 'testo' : 'vuoto'
    } catch (error) {
      console.error(new Date().toISOString(), 'Trascrizione:', error.message)
      reply = { state: 'draft', text: '', error: 'Il Mac non è riuscito a trascrivere.' }
      outcome = 'errore'
    }
    log(new Date().toISOString(), report(stats, audio.length, Date.now() - start, outcome))
    // Volume e voce ogni 100 ms, per tarare la pausa su riprese vere.
    if (typeof stats?.trace === 'string' && /^[A-Za-z0-9+/]{2,1400}$/.test(stats.trace)) log(new Date().toISOString(), 'Traccia ' + stats.trace)
    return reply
  }

  async function handle({ id, offset, data, end, stats }) {
    if (typeof id !== 'string' || !/^[0-9a-z]{1,20}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0 ||
      typeof data !== 'string' || data.length > maxChunk || !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
      return { error: 'Audio non valido.' }
    }
    let take = takes.get(id)
    if (!take) {
      // Il ponte è ripartito o ha già dimenticato: si ricomincia da capo.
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
        return { state: 'draft', text: '', error: 'Registrazione troppo lunga.' }
      }
      take.parts.push(bytes)
      take.size += bytes.length
      if (end) take.reply = finish(take, stats)
    }
    const next = { state: 'audio', next: take.size }
    if (!end) return next
    // Se serve più tempo l'orologio ripete l'ultimo pezzo, prima che scada la richiesta.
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
