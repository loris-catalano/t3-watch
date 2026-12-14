// Cerca il pezzo più lungo che entra nel riquadro, anche con URL o codice.
// Evita un taglio tra le due metà UTF-16 di una emoji.
export function paginate(text, fits) {
  const pages = []
  let offset = 0
  while (offset < text.length) {
    let lo = 1
    let hi = Math.min(256, text.length - offset)
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(text.slice(offset, offset + mid))) lo = mid
      else hi = mid - 1
    }
    const chunk = text.slice(offset, offset + lo)
    const space = Math.max(chunk.lastIndexOf(' '), chunk.lastIndexOf('\n'))
    if (offset + lo < text.length && space > lo * 0.7) lo = space + 1
    const code = text.charCodeAt(offset + lo - 1)
    if (code >= 0xd800 && code <= 0xdbff) lo += lo === 1 ? 1 : -1
    pages.push(text.slice(offset, offset + lo))
    offset += lo
  }
  return pages
}
