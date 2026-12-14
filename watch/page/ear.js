// Sente se qualcuno parla senza decodificare l'audio. Il file del registratore
// ripete [lunghezza u32 BE][4 byte][pacchetto Opus]. Il bit di voce di SILK non
// basta: un bar o una televisione lo tengono acceso. Dai primi simboli di ogni
// pacchetto (RFC 6716, 4.2.7) si ricava anche il volume, e conta solo la voce
// vicina a quella di chi sta dettando.

const types = [232, 158, 10, 0]
const gains = [[224, 112, 44, 15, 3, 2, 1, 0], [254, 237, 192, 132, 70, 23, 4, 0], [255, 252, 226, 155, 61, 11, 2, 0]]
const eighths = [224, 192, 160, 128, 96, 64, 32, 0]
const deltas = [250, 245, 234, 203, 71, 50, 42, 38, 35, 33, 31, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15,
  14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
const shapes = [
  [225, 204, 201, 184, 183, 175, 158, 154, 153, 135, 119, 115, 113, 110, 109, 99, 98, 95, 79, 68, 52, 50, 48, 45, 43, 32, 31, 27, 18, 10, 3, 0],
  [255, 251, 235, 230, 212, 201, 196, 182, 167, 166, 163, 151, 138, 124, 110, 104, 90, 78, 76, 70, 69, 57, 45, 34, 24, 21, 11, 6, 5, 4, 3, 0]
]
// Quanti dB aggiunge al guadagno ogni forma dello spettro, misurato su audio vero.
const boost = [
  [4, 11, 14, 13, 12, 14, 13, 15, 19, 0, 15, 16, 17, 17, 16, 19, 16, 15, 5, 17, 6, 17, 17, 20, 17, 10, 11, 15, 4, 4, 6, 20],
  [10, 13, 17, 14, 16, 17, 18, 19, 24, 6, 17, 20, 22, 19, 19, 25, 20, 20, 9, 16, 12, 19, 20, 26, 18, 13, 15, 23, 7, 8, 10, 28]
]
const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Decodificatore a intervalli di Opus, solo per i primi simboli.
function reader(b, at, end) {
  let last = b[at++]
  let range = 128
  let value = 127 - (last >> 1)
  function fill() {
    while (range <= 0x800000) {
      const byte = at < end ? b[at++] : 0
      value = (value * 256 + 255 - ((last << 7 | byte >> 1) & 255)) % 0x80000000
      range *= 256
      last = byte
    }
  }
  fill()
  return {
    bit() {
      const half = Math.floor(range / 2)
      const one = value < half
      if (!one) value -= half
      range = one ? half : range - half
      fill()
      return one
    },
    symbol(table) {
      const unit = Math.floor(range / 256)
      let i = -1
      let low = range
      let high
      do { high = low; low = unit * table[++i] } while (value < low)
      value -= low
      range = high - low
      fill()
      return i
    }
  }
}

export function listener() {
  const ear = { ms: 0, speechMs: 0, silenceMs: 0, packets: 0, toc: null, silk: true, trace: '', feed }
  let rest = new Uint8Array(0)
  let gain = 0
  // Blocchi di 5 pacchetti, 100 ms: il volume più alto tra quelli con voce.
  const blocks = []
  const all = Array(96).fill(0)
  const voice = Array(96).fill(0)
  let voiced = 0
  let top = 0, floor = 0, talk = 0, sung = 0, before = 0, still = 0

  function feed(chunk) {
    const b = new Uint8Array(rest.length + chunk.length)
    b.set(rest)
    b.set(chunk, rest.length)
    let p = 0
    while (ear.silk && p + 9 <= b.length) {
      const size = b[p + 2] * 256 + b[p + 3]
      if (b[p] || b[p + 1] || !size || size > 1500) { ear.silk = false; break }
      if (p + 8 + size > b.length) break
      packet(b, p + 8, p + 8 + size)
      p += 8 + size
    }
    rest = ear.silk ? b.slice(p) : new Uint8Array(0)
  }

  function packet(b, at, end) {
    const toc = b[at++]
    ear.packets++
    if (ear.toc === null) ear.toc = toc
    // Solo SILK a 16 kHz, 20 ms, mono, un frame per pacchetto, anche con
    // riempimento. Per il resto meglio non fidarsi: si finisce col tocco.
    if (toc >> 2 !== 18 || ![0, 3].includes(toc & 3) || (toc & 3 && (b[at] & 63) !== 1)) { ear.silk = false; return }
    if (toc & 3 && b[at++] & 64) while (b[at++] === 255);
    if (at >= end) { ear.silk = false; return }
    const read = reader(b, at, end)
    const speech = read.bit()
    // Una copia del frame precedente sposterebbe tutto il resto.
    if (read.bit()) { ear.silk = false; return }
    const type = speech ? 1 + (read.symbol(types) >> 1) : (read.symbol([230, 0]), 0)
    gain = Math.max(read.symbol(gains[type]) * 8 + read.symbol(eighths), gain - 16)
    let power = Math.pow(10, gain * 0.137)
    for (let i = 0; i < 3; i++) {
      const step = read.symbol(deltas) - 4
      gain = Math.max(0, Math.min(63, gain + Math.max(step, 2 * step - gain - 8)))
      power += Math.pow(10, gain * 0.137)
    }
    const vowel = type === 2 ? 1 : 0
    const level = Math.max(1, Math.min(95, Math.round(10 * Math.log10(power / 4)) + boost[vowel][read.symbol(shapes[vowel])]))
    ear.ms += 20
    if (speech) { talk++; top = Math.max(top, level) } else floor = Math.max(floor, level)
    sung += vowel
    if (ear.packets % 5 === 0) block()
  }

  // Il livello sotto cui sta una parte dei blocchi contati.
  function below(counts, part, total) {
    let level = 0
    for (let left = total * part - counts[0]; left >= 0; left -= counts[level]) level++
    return level
  }

  function block() {
    const level = talk > 1 ? top : 0
    blocks.push(level)
    all[level]++
    if (talk > 1) ear.speechMs += 100
    if (sung > 1) { voice[level]++; voiced++ }
    // Per il registro: volume a passi di 1,5 dB, poi pacchetti con voce × 6 + vocali.
    if (ear.trace.length < 1300) ear.trace += code[Math.floor((level || Math.max(top, floor)) / 1.5)] + code[talk * 6 + sung]
    // Senza voce per la maggior parte dei 200 ms: vale anche da solo, per i rumori costanti.
    still = talk + before < 5 ? still + 1 : 0
    before = talk
    top = floor = talk = sung = 0
    // La soglia sta tra il fondo e la voce di chi detta, più vicina al fondo. La
    // pausa è il tratto finale con al più un blocco sopra la soglia.
    let quiet = 0
    if (voiced > 2) {
      // La mediana da sola scende quando il fondo dura più del parlato.
      const usual = Math.max(below(voice, 0.5, voiced), below(voice, 0.95, voiced) - 6)
      const limit = usual - Math.max(5, Math.min(14, 0.7 * (usual - below(all, 0.3, blocks.length))))
      let loud = 0
      for (let i = blocks.length - 1; i >= 0 && quiet < 30; i--, quiet++) if (blocks[i] && blocks[i] >= limit && ++loud > 1) break
    }
    ear.silenceMs = Math.max(quiet, still) * 100
  }

  return ear
}
