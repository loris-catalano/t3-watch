import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate } from 'node:timers/promises'
import { paginate } from '../watch/page/pages.js'

function simulatedWatch() {
  let page, keyboard, next
  const widgets = new Set()
  const requests = []
  const ui = {
    widget: { TEXT: 'label', BUTTON: 'button' },
    text_style: {}, align: {}, inputType: { VOICE: 4, CHAR: 2 },
    getTextLayout: text => ({ height: Math.ceil(text.length / 22) * 32, width: 320 }),
    createWidget(type, props) {
      const item = { type, ...props }
      widgets.add(item)
      return item
    },
    deleteWidget: item => widgets.delete(item),
    createKeyboard: opts => { keyboard = opts },
    deleteKeyboard: () => { keyboard = null }
  }
  const source = readFileSync(new URL('../watch/page/index.js', import.meta.url), 'utf8')
  runInNewContext(source.replace(/^import .*$/gm, ''), {
    connectStatus: () => true,
    setPageBrightTime: ({ brightTime }) => { page.bright = brightTime },
    pauseDropWristScreenOff: () => {}, resetDropWristScreenOff: () => {}, resetPageBrightTime: () => {},
    ui, paginate, getDeviceInfo: () => ({ width: 466 }), BasePage: p => p,
    Page: p => { page = p },
    clearTimeout: () => { next = null }, setTimeout: fn => { next = fn }
  })
  page.request = async request => {
    requests.push(request)
    if (request.method === 'ask') return { state: 'running' }
    if (requests.length > 1) return { state: 'reply', text: 'risposta '.repeat(24) }
    return { state: 'ready', title: 'Esempio', ticket: 'ok' }
  }
  return {
    page, requests, texts: () => [...widgets].map(item => item.text),
    keyboard: () => keyboard,
    tick: () => next(),
    click(text) {
      const button = [...widgets].find(item => item.type === 'button' && item.text === text)
      assert.ok(button, text)
      button.click_func()
    },
    verifyRound() {
      for (const { x, y, w, h, text } of widgets) {
        const d = Math.hypot(Math.abs(x + w / 2 - 233) + w / 2, Math.abs(y + h / 2 - 233) + h / 2)
        assert.ok(d <= 233, text + ' oltre il quadrante di ' + (d - 233))
      }
    }
  }
}

test('dettatura, modifica, conferma, polling e pagine su quadrante 466', async () => {
  const watch = simulatedWatch()
  watch.page.build()
  assert.equal(watch.requests.length, 0)
  watch.click('Apri chat')
  await setImmediate()
  watch.verifyRound()
  watch.click('Detta')
  assert.equal(watch.keyboard().inputType, 4)
  watch.keyboard().onComplete(null, { data: 'prova' })
  watch.verifyRound()
  assert.equal(watch.requests.length, 1)
  watch.click('Modifica')
  assert.equal(watch.keyboard().text, 'prova')
  watch.keyboard().onComplete(null, { data: 'modificato' })
  watch.click('Invia')
  await setImmediate()
  assert.equal(watch.requests[1].text, 'modificato')
  assert.equal(watch.requests[1].ticket, 'ok')
  watch.tick()
  await setImmediate()
  watch.verifyRound()
  watch.click('>')
  watch.verifyRound()
  watch.click('<')
  watch.click('Nuovo prompt')
  watch.click('Scrivi')
  assert.equal(watch.keyboard().inputType, 2)
  watch.keyboard().onComplete(null, { data: 'annulla' })
  watch.click('Annulla')
  assert.equal(watch.requests.filter(r => r.method === 'ask').length, 1)
  watch.page.onDestroy()
})

test('anche codice, righe e caratteri Unicode si ricompongono senza perdite', () => {
  const text = 'Test 👋\n è OK  ' + 'x'.repeat(1200) + '😃'.repeat(123)
  for (const limit of [1, 21, 100, 177]) {
    const pages = paginate(text, chunk => chunk.length <= limit)
    assert.equal(pages.join(''), text)
    assert.ok(pages.every(p => p.isWellFormed()))
  }
})

test('abbinamento dal polso senza aprire le impostazioni del telefono', async () => {
  const watch = simulatedWatch()
  let paired = false
  watch.page.request = async request => {
    if (request.method === 'ping') return { state: 'pong' }
    if (request.method === 'latest') return paired ? { state: 'ready', title: 'Prova' } : { error: 'Collega il Mac' }
    if (request.start) {
      return { state: 'pair', code: '12345678' }
    }
    paired = true
    return { state: 'linked' }
  }
  // encryptKey blocca il firmware di Active 2 e riavvia l'orologio.
  assert.doesNotMatch(readFileSync(new URL('../watch/page/index.js', import.meta.url), 'utf8'), /from '@zos\/crypto'/)
  watch.page.build()
  await setImmediate()
  watch.verifyRound()
  watch.click('Collega Mac')
  await setImmediate()
  watch.verifyRound()
  watch.click('Verifica')
  await setImmediate()
  watch.click('Detta')
  assert.equal(watch.keyboard().inputType, 4)
  watch.page.onDestroy()
})

test('senza telefono il menu resta accessibile e la voce funziona in locale', async () => {
  const watch = simulatedWatch()
  let resolve
  watch.page.request = () => new Promise(ok => { resolve = ok })
  watch.page.build()
  assert.equal(watch.page.bright, 60000)
  watch.verifyRound()
  watch.click('Collega Mac')
  assert.ok(watch.texts().includes('1 / 2   Zepp'))
  watch.tick()
  assert.ok(watch.texts().some(text => text.includes('Zepp non risponde')))
  watch.click('Collega Mac')
  watch.click('Menu')
  resolve({ state: 'pong' })
  await setImmediate()
  watch.click('Prova voce')
  watch.keyboard().onComplete(null, { data: 'Ciao mondo' })
  assert.ok(watch.texts().includes('Ciao mondo'))
  watch.click('Chiudi')
  watch.verifyRound()
  watch.page.onDestroy()
})
