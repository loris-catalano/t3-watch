// Snap-page reading: lines as wide as the circle, swipe up/down to turn pages.
// Identical copy in Watch Jerry and T3 Watch, except for the mint color.

export const top = 56
export const bottom = 420
export const lineHeight = 33
export const textSize = 25
export const mint = 0x76efc4
export const idle = 0x3d4a4a

// Usable width of a line starting at y: the circle's chord at its edge
// farthest from the center, minus 20 px per side.
export function lineWidth(y) {
  const d = Math.max(Math.abs(y - 233), Math.abs(y + lineHeight - 233))
  if (d >= 233) return 0
  return Math.max(0, Math.min(392, Math.floor(2 * Math.sqrt(233 * 233 - d * d) - 40)))
}

// Pages of lines { text, y, w }. The last page ends within actionsTop so the
// actions have room; otherwise an empty page is added for them.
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
    // A blank line separates paragraphs, but never opens a page.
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
        // Word longer than the line (a URL): split it, at least one character at a time.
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

// Where you are: dots on the right edge up to 6 pages, then “i/N” at the bottom.
export function marks(count, index) {
  if (count <= 1) return []
  if (count > 6) return [{ text: (index + 1) + '/' + count, x: 193, y: 424, w: 80, h: 26 }]
  const first = 233 - (count - 1) * 11 - 5
  return Array.from({ length: count }, (_, i) => ({
    x: 431, y: first + i * 22, w: 10, h: 10, color: i === index ? mint : idle
  }))
}

// api is @zos/interaction. Swipe up: forward; down: back. Other gestures,
// like swiping right to go back, are left to the system.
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
