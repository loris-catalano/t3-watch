import test from 'node:test'
import assert from 'node:assert/strict'
import { lineWidth, shape, marks, top, lineHeight, mint } from '../watch/page/reader.js'

const measure = s => s.length * 12
const inside = ({ x, y, w, h }) => Math.hypot(Math.max(233 - x, x + w - 233), Math.max(233 - y, y + h - 233)) <= 233
const long = Array.from({ length: 120 }, (_, i) => 'parola' + i).join(' ')

test('larghezza delle righe sul cerchio', () => {
  assert.equal(lineWidth(233), 392)
  assert.ok(lineWidth(top) > 0 && lineWidth(top) < 392)
  assert.ok(lineWidth(top) < lineWidth(150))
})

test('frase corta: una pagina, una riga in cima', () => {
  const pages = shape('Fa 56.', measure, 280)
  assert.equal(pages.length, 1)
  assert.deepEqual(pages[0], [{ text: 'Fa 56.', y: top, w: lineWidth(top) }])
})

test('testo lungo: righe nel cerchio, passo costante, nulla perso', () => {
  const pages = shape(long, measure, 280)
  assert.ok(pages.length > 2)
  for (const page of pages) {
    page.forEach((line, i) => {
      assert.ok(measure(line.text) <= lineWidth(line.y), line.text)
      assert.equal(line.y, top + i * lineHeight)
      assert.ok(line.y + lineHeight <= 420)
      assert.ok(inside({ x: 233 - line.w / 2, y: line.y, w: line.w, h: lineHeight }), line.text)
    })
  }
  assert.equal(pages.flat().map(l => l.text).join(' '), long)
  const last = pages.at(-1)
  assert.ok(!last.length || last.at(-1).y + lineHeight <= 280)
})

test('se le azioni non entrano, arriva una pagina in più', () => {
  // Riempie esattamente una pagina intera.
  const full = shape(long, measure, 420)[0].map(l => l.text).join(' ')
  const pages = shape(full, measure, 280)
  assert.equal(pages.length, 2)
  assert.deepEqual(pages[1], [])
})

test('paragrafi e righe vuote; niente riga vuota in cima', () => {
  assert.deepEqual(shape('a\n\nb', measure, 280)[0].map(l => l.text), ['a', '', 'b'])
  const many = Array(30).fill('x').join('\n\n')
  for (const page of shape(many, measure, 280)) if (page.length) assert.notEqual(page[0].text, '')
})

test('una parola più lunga della riga si spezza', () => {
  const word = 'h'.repeat(80)
  const lines = shape(word, measure, 280).flat()
  assert.ok(lines.length > 2)
  assert.equal(lines.map(l => l.text).join(''), word)
  lines.forEach(l => assert.ok(measure(l.text) <= lineWidth(l.y)))
})

test('indicatore: puntini fino a 6 pagine, poi numero', () => {
  assert.deepEqual(marks(1, 0), [])
  const dots = marks(3, 1)
  assert.equal(dots.length, 3)
  assert.deepEqual(dots.map(d => d.color === mint), [false, true, false])
  dots.forEach(d => assert.ok(inside(d)))
  assert.equal(marks(6, 5).length, 6)
  marks(6, 5).forEach(d => assert.ok(inside(d)))
  const number = marks(9, 2)
  assert.equal(number.length, 1)
  assert.equal(number[0].text, '3/9')
  assert.ok(inside(number[0]))
})
