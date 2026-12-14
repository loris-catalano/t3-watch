// Sente se qualcuno parla senza decodificare l'audio. Il file del registratore
// ripete [lunghezza u32 BE][4 byte][pacchetto Opus]; nei pacchetti SILK il primo
// bit dopo l'intestazione dice se c'è voce (RFC 6716, 4.2.3).
export function listener() {
  const ear = { ms: 0, speechMs: 0, silenceMs: 0, packets: 0, toc: null, silk: true, feed }
  let rest = new Uint8Array(0)
  const recent = []

  function feed(chunk) {
    const b = new Uint8Array(rest.length + chunk.length)
    b.set(rest)
    b.set(chunk, rest.length)
    let p = 0
    while (ear.silk && p + 9 <= b.length) {
      const size = b[p + 2] * 256 + b[p + 3]
      if (b[p] || b[p + 1] || !size || size > 1500) { ear.silk = false; break }
      if (p + 8 + size > b.length) break
      packet(b, p + 8, size)
      p += 8 + size
    }
    rest = ear.silk ? b.slice(p) : new Uint8Array(0)
  }

  function packet(b, at, size) {
    const config = b[at] >> 3
    const code = b[at] & 3
    let first = at + 1
    ear.packets++
    if (ear.toc === null) ear.toc = b[at]
    // Da 16 in su è CELT, senza il bit della voce. Con più frame per pacchetto
    // il bit sta altrove: meglio non fidarsi.
    if (config >= 16 || (code && (code < 3 || (b[first] & 63) !== 1))) { ear.silk = false; return }
    if (code === 3 && b[first++] & 64) while (b[first++] === 255);
    const ms = config < 12 ? [10, 20, 40, 60][config & 3] : [10, 20][config & 1]
    // Contano gli ultimi 10 pacchetti: un colpo isolato non è voce.
    recent.push(first < at + size && b[first] & 128 ? 1 : 0)
    if (recent.length > 10) recent.shift()
    ear.ms += ms
    if (recent.reduce((sum, v) => sum + v, 0) >= 5) {
      ear.speechMs += ms
      ear.silenceMs = 0
    } else ear.silenceMs += ms
  }

  return ear
}
