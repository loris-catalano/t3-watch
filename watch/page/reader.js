// Lettura a pagine a scatto: righe larghe quanto il cerchio, swipe su/giù per sfogliare.
// Copia identica in Watch Jerry e T3 Watch, salvo il colore menta.

export const top = 56
export const bottom = 420
export const lineHeight = 33
export const textSize = 25
export const mint = 0x76efc4
export const idle = 0x3d4a4a

// Larghezza utile di una riga che parte da y: la corda del cerchio sul suo bordo
// più lontano dal centro, meno 20 px per lato.
export function lineWidth(y) {
  const d = Math.max(Math.abs(y - 233), Math.abs(y + lineHeight - 233))
  if (d >= 233) return 0
  return Math.max(0, Math.min(392, Math.floor(2 * Math.sqrt(233 * 233 - d * d) - 40)))
}

// Pagine di righe { text, y, w }. L'ultima pagina finisce entro actionsTop, così
// le azioni hanno posto; altrimenti si aggiunge una pagina vuota per loro.
export function shape(text, measure, actionsTop) {
  const pages = [[]]
  let y = top
  const slot = () => y + lineHeight > bottom ? top : y
  const put = line => {
    if (y + lineHeight > bottom) {
      pages.push([])
      y = top
    }
    pages[pages.length - 1].push({ text: line, y, w: lineWidth(y) })
    y += lineHeight
  }
  for (const paragraph of String(text).split('\n')) {
    const words = paragraph.split(' ').filter(Boolean)
    // Una riga vuota separa i paragrafi, ma non apre mai una pagina.
    if (!words.length) {
      if (pages[pages.length - 1].length && slot() !== top) put('')
      continue
    }
    let line = ''
    for (let word of words) {
      for (;;) {
        const next = line ? line + ' ' + word : word
        if (measure(next) <= lineWidth(slot())) {
          line = next
          break
        }
        if (line) {
          put(line)
          line = ''
          continue
        }
        // Parola più lunga della riga (un URL): si spezza, almeno un carattere per volta.
        let fit = 1
        while (fit < word.length && measure(word.slice(0, fit + 1)) <= lineWidth(slot())) fit++
        put(word.slice(0, fit))
        word = word.slice(fit)
        if (!word) break
      }
    }
    if (line) put(line)
  }
  const last = pages[pages.length - 1]
  if (last.length && last[last.length - 1].y + lineHeight > actionsTop) pages.push([])
  return pages
}

// Dove si è: puntini sul bordo destro fino a 6 pagine, poi «i/N» in basso.
export function marks(count, index) {
  if (count <= 1) return []
  if (count > 6) return [{ text: (index + 1) + '/' + count, x: 193, y: 424, w: 80, h: 26 }]
  const first = 233 - (count - 1) * 11 - 5
  return Array.from({ length: count }, (_, i) => ({
    x: 431, y: first + i * 22, w: 10, h: 10, color: i === index ? mint : idle
  }))
}

// api è @zos/interaction. Swipe in alto: avanti; in basso: indietro. Gli altri
// gesti, come lo swipe a destra per tornare indietro, restano al sistema.
export function follow(api, turn) {
  api.onGesture({
    callback(event) {
      if (event === api.GESTURE_UP) turn(1)
      else if (event === api.GESTURE_DOWN) turn(-1)
      else return false
      return true
    }
  })
  let sum = 0
  try {
    api.onDigitalCrown({
      callback(key, degree) {
        sum += degree
        if (Math.abs(sum) < 30) return
        turn(sum > 0 ? 1 : -1)
        sum = 0
      }
    })
  } catch {}
}

export function unfollow(api) {
  try { api.offGesture() } catch {}
  try { api.offDigitalCrown() } catch {}
}
