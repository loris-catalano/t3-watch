import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { dictation } from '../bridge/voice.js'
import { paginate } from '../watch/page/pages.js'

setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc')

// Codifica i primi simboli di un pacchetto SILK da 46 byte (RFC 6716, 4.2.7):
// voce o no, copia del frame precedente, guadagno da 0 a 63, forma dello spettro 0.
export function silkPacket({ vowel = true, copy = false, gain = 40 } = {}) {
  let low = 0n
  let range = 2 ** 31
  let bits = 31n
  // Come nelle tabelle: da quanto resta prima a quanto resta dopo il simbolo, su 256.
  const symbol = (from, to) => {
    const unit = Math.floor(range / 256)
    if (from < 256) low += BigInt(range - unit * from)
    range = from === 256 ? range - unit * to : unit * (from - to)
    while (range <= 2 ** 23) { range *= 256; low <<= 8n; bits += 8n }
  }
  const bit = on => {
    const half = Math.floor(range / 2)
    if (on) { low += BigInt(range - half); range = half } else range -= half
    while (range <= 2 ** 23) { range *= 256; low <<= 8n; bits += 8n }
  }
  bit(vowel)
  bit(copy)
  if (vowel) symbol(158, 10)
  else symbol(256, 230)
  const table = [256, ...(vowel ? [255, 252, 226, 155, 61, 11, 2, 0] : [224, 112, 44, 15, 3, 2, 1, 0])]
  symbol(table[gain >> 3], table[(gain >> 3) + 1])
  symbol(256 - (gain & 7) * 32, 224 - (gain & 7) * 32)
  for (let i = 0; i < 3; i++) symbol(203, 71) // guadagno invariato
  if (vowel) symbol(256, 255)
  else symbol(256, 225)
  const total = 45n * 8n
  const value = (low + BigInt(range) - 1n) << (total - bits)
  return [0x48, ...Buffer.from(value.toString(16).padStart(90, '0'), 'hex')]
}

// Pacchetti come quelli del registratore, 20 ms l'uno. 'fondo' è gente che parla più lontano.
const kinds = { voce: silkPacket(), silenzio: silkPacket({ vowel: false, gain: 5 }), fondo: silkPacket({ gain: 30 }), celt: [0x98, ...Array(45).fill(7)] }
export function packets(ms, kind = 'voce') {
  const one = [0, 0, 0, 46, 1, 2, 3, 4, ...kinds[kind]]
  return Array.from({ length: ms / 20 }, () => one)
}

// mic descrive il microfono: cosa registra, se il file cresce, quali eventi arrivano.
export function simulatedWatch(mic = {}) {
  let page, keyboard
  // Orologio finto: il tempo passa solo con advance().
  let now = 1e12
  let count = 0
  const timers = new Map()
  const due = () => [...timers].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
  const run = ([id, timer]) => {
    timers.delete(id)
    now = Math.max(now, timer.at)
    timer.fn()
  }
  const log = { creates: 0, starts: [], stops: [], file: undefined, buzz: 0 }
  let live
  const visible = () => {
    if (!live) return log.file
    const grows = mic.grows !== false
    const until = (log.stops[log.starts.length - 1] ?? (grows ? now : 0)) - log.starts.at(-1)
    return Uint8Array.from(live.slice(0, Math.max(0, Math.floor(until / 20))).flat())
  }
  const widgets = new Set()
  let gesture = null
  const requests = []
  const ui = {
    widget: { TEXT: 'label', BUTTON: 'button', SCROLL_LIST: 'list', ARC: 'arc', FILL_RECT: 'rect' },
    prop: { UPDATE_DATA: 'data', UPDATE_ITEM: 'item', MORE: 'more', VISIBLE: 'visible' },
    text_style: {}, align: {}, inputType: { VOICE: 4, CHAR: 2 },
    getTextLayout: (text, { wrapped }) => wrapped ? { height: Math.ceil(text.length / 22) * 32, width: 320 } : { height: 32, width: text.length * 14 },
    createWidget(type, props) {
      const item = { type, ...props }
      item.setProperty = (prop, value) => {
        if (prop === 'data' || prop === 'more') Object.assign(item, value)
        else if (prop === 'visible') item.hidden = !value
        else item.data_array[value.index] = value.item_data
      }
      item.setEnable = on => { item.enabled = on }
      widgets.add(item)
      return item
    },
    deleteWidget: item => widgets.delete(item),
    createKeyboard: opts => { keyboard = opts },
    deleteKeyboard: () => { keyboard = null }
  }
  // Come nel firmware: un solo registratore alla volta. Finché qualcosa tiene vivo
  // il primo, create() non dà nulla. Gli ascoltatori restano nel firmware per sempre,
  // quindi un ascoltatore che cita il registratore lo tiene vivo.
  const native = []
  let alive
  const recorder = () => {
    if (mic.denied) throw new Error('PERMISSION DENIED device:os.mic')
    gc()
    if (alive?.deref()) return undefined
    const on = {}
    let format, running
    native.push(on)
    log.creates++
    const events = {
      event: { START: 1, STOP: 2 },
      addEventListener: (event, fn) => { (on[event] ??= []).push(fn) }
    }
    const made = {
      ...(mic.events === false ? {} : events),
      setFormat: (_, { target_file: target }) => {
        assert.equal(target, 'data://voce.opus')
        if (mic.broken?.length) throw mic.broken.shift()
        format = true
      },
      start() {
        // stop() dimentica il formato: va ridato a ogni ripresa.
        assert.ok(format)
        format = false
        running = true
        log.starts.push(now)
        if (mic.start === 'mai') return
        if (mic.start !== false) live = mic.takes?.shift() ?? mic.audio ?? []
        if (mic.start !== 'zitto') timers.set(++count, { at: now + 120, fn: () => on[1]?.forEach(fn => fn(mic.start !== false)) })
      },
      stop() {
        if (!running) return
        running = false
        log.stops.push(now)
        if (mic.stopEvent) timers.set(++count, { at: now + 100, fn: () => on[2]?.forEach(fn => fn()) })
      }
    }
    alive = new WeakRef(made)
    return made
  }
  const source = ['ear', 'recorder', 'reader', 'index']
    .map(name => readFileSync(new URL('../watch/page/' + name + '.js', import.meta.url), 'utf8')).join('\n')
  runInNewContext(source.replace(/^import .*$/gm, '').replace(/^export /gm, ''), {
    Date: { now: () => now }, id: { RECORDER: 1 }, codec: { OPUS: 1 }, O_RDONLY: 0, create: recorder,
    statSync: () => visible() && { size: visible().length },
    openSync: () => 3, closeSync: () => {},
    readSync({ buffer, options: { length, position } }) {
      const part = visible().slice(position, position + length)
      new Uint8Array(buffer).set(part)
      return part.length
    },
    rmSync: () => { live = log.file = undefined },
    Vibrator: class { start() { log.buzz++ } }, VIBRATOR_SCENE_SHORT_STRONG: 1,
    connectStatus: () => true,
    setPageBrightTime: ({ brightTime }) => { page.bright = brightTime },
    pauseDropWristScreenOff: () => {}, resetDropWristScreenOff: () => {}, resetPageBrightTime: () => {},
    interaction: {
      GESTURE_UP: 1, GESTURE_DOWN: 2, GESTURE_RIGHT: 4,
      onGesture: ({ callback }) => { gesture = callback }, offGesture: () => { gesture = null },
      onDigitalCrown: () => {}, offDigitalCrown: () => {}
    },
    ui, paginate, getDeviceInfo: () => ({ width: 466 }), BasePage: p => p,
    Page: p => { page = p },
    clearTimeout: id => timers.delete(id),
    setTimeout: (fn, ms) => { timers.set(++count, { at: now + ms, fn }); return count }
  })
  const heard = []
  const lines = []
  const bridge = dictation(async audio => {
    heard.push(audio)
    if (mic.text instanceof Error) throw mic.text
    return mic.text ?? 'ciao mondo'
  }, { log: (_, line) => lines.push(line) })
  const projects = ['casa', 'negozio', 'Spese di casa', 'sito', 'Senza progetto'].map((title, i) => ({ id: 'p' + i, title }))
  page.request = async request => {
    requests.push(request)
    if (request.method === 'menu') return { state: 'menu', ticket: 'uno', voice: mic.mac !== false, projects, providers: mic.providers, provider: mic.providers?.[0]?.id }
    if (request.method === 'ask') return { state: 'running', chat: request.chat || 'nuova', title: 'Esempio', ticket: 'due', voice: mic.mac !== false }
    if (request.method === 'audio') return bridge.handle(JSON.parse(JSON.stringify(request)))
    if (request.method === 'chats') {
      const from = request.after ? 10 : 0
      return {
        state: 'chats', next: from ? undefined : ['ora', 'c9'],
        chats: Array.from({ length: 10 }, (_, i) => ({ id: 'c' + (from + i), title: 'Titolo lungo '.repeat(i) + (from + i), info: 'casa · 3 h fa' }))
      }
    }
    return { state: 'reply', chat: request.chat, title: 'Esempio', ticket: 'due', voice: mic.mac !== false, text: 'risposta '.repeat(24) }
  }
  const list = () => [...widgets].find(item => item.type === 'list' && !item.hidden)
  return {
    page, requests, list, log, heard, lines, texts: () => [...widgets].map(item => item.text),
    keyboard: () => keyboard,
    tick: () => run(due()),
    // Fa passare il tempo, lasciando arrivare le risposte tra un timer e l'altro.
    async advance(ms) {
      const until = now + ms
      for (;;) {
        for (let i = 0; i < 4; i++) await setImmediate()
        const next = due()
        if (!next || next[1].at > until) break
        run(next)
      }
      now = until
    },
    idle: () => timers.size === 0,
    // Swipe in alto o in basso; true se la pagina l'ha usato per sfogliare.
    swipe: dir => !!gesture && gesture({ up: 1, down: 2, right: 4 }[dir]),
    following: () => !!gesture,
    // Sfoglia fino all'ultima pagina della risposta, dove stanno le azioni.
    toEnd() { for (let i = 0; i < 30 && gesture; i++) gesture(1) },
    dots: () => [...widgets].filter(item => item.type === 'rect'),
    touch: () => [...widgets].find(item => item.type === 'button' && item.w === 466).click_func(),
    click(text) {
      const buttons = [...widgets].filter(item => item.type === 'button')
      let button = buttons.find(item => item.text === text)
      if (!button) {
        // Una scritta sopra un pulsante: il tocco passa solo se è disattivata.
        const label = [...widgets].find(item => item.type === 'label' && item.text === text && item.enabled === false)
        assert.ok(label, text)
        button = buttons.find(b => label.x >= b.x && label.y >= b.y && label.x + label.w <= b.x + b.w && label.y + label.h <= b.y + b.h)
      }
      assert.ok(button, text)
      button.click_func()
    },
    // Tocca una voce dell'elenco, che risponde poco dopo il tocco.
    tap(text) {
      const index = list().data_array.findIndex(row => row.title === text)
      assert.ok(index >= 0, text)
      list().item_click_func(list(), index, 'title')
      run(due())
    },
    verifyRound() {
      const boxes = [...widgets].filter(item => item.type !== 'list' && item.w < 450)
      if (list()) {
        // Come si vede l'elenco fermo in cima, e ogni voce al centro: il firmware ci porta anche l'ultima.
        const { x, w, data_array: rows, data_type_config: types, item_config: configs, item_space: space } = list()
        assert.equal(types[0].start, 0)
        assert.equal(types.at(-1).end, rows.length - 1)
        types.slice(1).forEach((range, i) => assert.equal(range.start, types[i].end + 1))
        const heights = rows.map((_, i) => configs.find(c => c.type_id === types.find(r => i >= r.start && i <= r.end).type_id).item_height)
        assert.ok(heights.every(h => h >= 60))
        boxes.push({ text: rows[1].title, x, w, y: heights[0] + space, h: heights[1] })
        heights.forEach((h, i) => boxes.push({ text: rows[i].title, x, w, y: 233 - h / 2, h }))
      }
      for (const { x, y, w, h, text } of boxes) {
        const d = Math.hypot(Math.abs(x + w / 2 - 233) + w / 2, Math.abs(y + h / 2 - 233) + h / 2)
        assert.ok(d <= 233, text + ' oltre il quadrante di ' + (d - 233))
      }
    }
  }
}
