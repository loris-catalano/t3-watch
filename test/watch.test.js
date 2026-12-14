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
    widget: { TEXT: 'label', BUTTON: 'button', SCROLL_LIST: 'list' },
    prop: { UPDATE_DATA: 'data', UPDATE_ITEM: 'item' },
    text_style: {}, align: {}, inputType: { VOICE: 4, CHAR: 2 },
    getTextLayout: text => ({ height: Math.ceil(text.length / 22) * 32, width: 320 }),
    createWidget(type, props) {
      const item = { type, ...props }
      item.setProperty = (prop, value) => {
        if (prop === 'data') Object.assign(item, value)
        else item.data_array[value.index] = value.item_data
      }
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
  const projects = ['brain', 'Talmur', 'Personal Finance', 'core', 'Senza progetto'].map((title, i) => ({ id: 'p' + i, title }))
  page.request = async request => {
    requests.push(request)
    if (request.method === 'menu') return { state: 'menu', ticket: 'uno', projects }
    if (request.method === 'ask') return { state: 'running', chat: request.chat || 'nuova', title: 'Esempio', ticket: 'due' }
    if (request.method === 'chats') {
      const from = request.after ? 10 : 0
      return {
        state: 'chats', next: from ? undefined : ['ora', 'c9'],
        chats: Array.from({ length: 10 }, (_, i) => ({ id: 'c' + (from + i), title: 'Titolo lungo '.repeat(i) + (from + i), info: 'brain · 3 h fa' }))
      }
    }
    return { state: 'reply', chat: request.chat, title: 'Esempio', ticket: 'due', text: 'risposta '.repeat(24) }
  }
  const list = () => [...widgets].find(item => item.type === 'list')
  return {
    page, requests, list, texts: () => [...widgets].map(item => item.text),
    keyboard: () => keyboard,
    tick: () => next(),
    click(text) {
      const button = [...widgets].find(item => item.type === 'button' && item.text === text)
      assert.ok(button, text)
      button.click_func()
    },
    // Tocca una voce dell'elenco, che risponde poco dopo il tocco.
    tap(text) {
      const index = list().data_array.findIndex(row => row.title === text)
      assert.ok(index >= 0, text)
      list().item_click_func(list(), index, 'title')
      next()
    },
    verifyRound() {
      const boxes = [...widgets].filter(item => item.type !== 'list')
      if (list()) {
        // Come si vede l'elenco fermo in cima e in fondo, e ogni voce al centro.
        const { x, w, data_array: rows, data_type_config: types, item_config: configs, item_space: space } = list()
        assert.equal(types[0].start, 0)
        assert.equal(types.at(-1).end, rows.length - 1)
        types.slice(1).forEach((range, i) => assert.equal(range.start, types[i].end + 1))
        const heights = rows.map((_, i) => configs.find(c => c.type_id === types.find(r => i >= r.start && i <= r.end).type_id).item_height)
        assert.ok(heights.every(h => h >= 60))
        boxes.push({ text: rows[1].title, x, w, y: heights[0] + space, h: heights[1] })
        boxes.push({ text: rows.at(-2).title, x, w, y: 466 - heights.at(-1) - space - heights.at(-2), h: heights.at(-2) })
        heights.forEach((h, i) => boxes.push({ text: rows[i].title, x, w, y: 233 - h / 2, h }))
      }
      for (const { x, y, w, h, text } of boxes) {
        const d = Math.hypot(Math.abs(x + w / 2 - 233) + w / 2, Math.abs(y + h / 2 - 233) + h / 2)
        assert.ok(d <= 233, text + ' oltre il quadrante di ' + (d - 233))
      }
    }
  }
}

test('nuova chat, dettatura, modifica, risposta e seguito su quadrante 466', async () => {
  const watch = simulatedWatch()
  // encryptKey blocca il firmware di Active 2 e riavvia l'orologio.
  assert.doesNotMatch(readFileSync(new URL('../watch/page/index.js', import.meta.url), 'utf8'), /@zos\/crypto/)
  watch.page.build()
  watch.verifyRound()
  assert.equal(watch.requests.length, 0)
  watch.click('Nuova chat')
  watch.verifyRound()
  await setImmediate()
  watch.verifyRound()
  watch.click('>')
  watch.verifyRound()
  watch.click('<')
  watch.click('Talmur')
  watch.verifyRound()
  watch.click('Detta')
  assert.equal(watch.keyboard().inputType, 4)
  watch.keyboard().onComplete(null, { data: 'prova' })
  watch.verifyRound()
  watch.click('Modifica')
  assert.equal(watch.keyboard().text, 'prova')
  watch.keyboard().onComplete(null, { data: 'modificato' })
  watch.click('Invia')
  await setImmediate()
  assert.equal(JSON.stringify(watch.requests[1]), JSON.stringify({ method: 'ask', ticket: 'uno', text: 'modificato', project: 'p1' }))
  watch.verifyRound()
  watch.tick()
  assert.ok(watch.texts().includes('T3 sta lavorando…'))
  assert.equal(JSON.stringify(watch.requests[2]), JSON.stringify({ method: 'show', chat: 'nuova' }))
  await setImmediate()
  watch.verifyRound()
  watch.click('>')
  watch.verifyRound()
  // Il seguito va nella stessa chat, senza progetto.
  watch.click('Rispondi')
  watch.verifyRound()
  watch.click('Scrivi')
  assert.equal(watch.keyboard().inputType, 2)
  watch.keyboard().onComplete(null, { data: 'continua' })
  watch.click('Invia')
  assert.equal(watch.requests.at(-1).ticket, 'due')
  assert.equal(watch.requests.at(-1).project, undefined)
  assert.equal(watch.requests.at(-1).chat, 'nuova')
  watch.page.onDestroy()
})

test('elenco chat: mostra altre, apri, rispondi lì e torna allo stesso punto', async () => {
  const watch = simulatedWatch()
  const titles = () => watch.list().data_array.map(row => row.title)
  watch.page.build()
  watch.click('Chat')
  await setImmediate()
  watch.verifyRound()
  assert.equal(titles().length, 15)
  assert.deepEqual([titles()[1], ...titles().slice(-3)], ['Menu', 'Mostra altre', 'Menu', ''])
  assert.ok(titles().some(title => title.endsWith('…')))
  // L'elenco resta lo stesso oggetto, quindi non perde la posizione.
  const before = watch.list()
  watch.tap('Mostra altre')
  assert.ok(titles().includes('Un attimo…'))
  await setImmediate()
  assert.equal(watch.list(), before)
  assert.equal(before.on_page, 1)
  assert.deepEqual([...watch.requests.at(-1).after], ['ora', 'c9'])
  assert.equal(titles().length, 24)
  assert.ok(!titles().includes('Mostra altre') && !titles().includes('Un attimo…'))
  watch.verifyRound()
  // Solo ora si legge una chat, e tutto il resto riguarda quella.
  assert.ok(watch.requests.every(r => r.method === 'chats'))
  watch.tap('10')
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'show', chat: 'c10' }))
  await setImmediate()
  watch.verifyRound()
  watch.click('Rispondi')
  watch.verifyRound()
  watch.click('Scrivi')
  watch.keyboard().onComplete(null, { data: 'continua' })
  watch.click('Invia')
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'ask', ticket: 'due', text: 'continua', chat: 'c10' }))
  await setImmediate()
  watch.verifyRound()
  watch.tick()
  assert.equal(JSON.stringify(watch.requests.at(-1)), JSON.stringify({ method: 'show', chat: 'c10' }))
  await setImmediate()
  const count = watch.requests.length
  watch.click('Chat')
  assert.equal(watch.requests.length, count)
  assert.equal(titles()[watch.list().view_index], '10')
  watch.tap('Menu')
  assert.ok(watch.texts().includes('Nuova chat'))
  assert.equal(watch.list(), undefined)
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

test('errori: si può riprovare o tornare al menu, e una risposta tardiva non disturba', async () => {
  const watch = simulatedWatch()
  let resolve
  watch.page.request = () => new Promise(ok => { resolve = ok })
  watch.page.build()
  assert.equal(watch.page.bright, 60000)
  watch.click('Nuova chat')
  watch.tick()
  assert.ok(watch.texts().some(text => text.includes('Apri Zepp')))
  watch.verifyRound()
  watch.click('Riprova')
  watch.click('Menu')
  resolve({ state: 'menu', projects: [], ticket: 'x' })
  await setImmediate()
  assert.ok(watch.texts().includes('Chat'))
  for (const answer of [{ state: 'chats', chats: [] }, { state: 'waiting', chat: 'x', title: 'x', text: 'Rispondi da T3' }, { error: 'Mac non raggiungibile.' }]) {
    watch.click('Chat')
    resolve(answer)
    await setImmediate()
    watch.verifyRound()
    watch.page.startScreen()
  }
  watch.page.onDestroy()
})
