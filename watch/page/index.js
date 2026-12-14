import { setPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff, resetPageBrightTime } from '@zos/display'
import { connectStatus } from '@zos/ble'
import { encryptKey } from '@zos/crypto'
import { BasePage } from '../shared/zml-page.js'
import * as ui from '@zos/ui'
import { getDeviceInfo } from '@zos/device'
import { paginate } from './pages.js'

const mint = 0x76efc4
const white = 0xf3f7f7
const dim = 0xabc0c5
const slate = 0x203036
const dark = 0x092820

Page(BasePage({
  build() {
    this.center = Math.floor(getDeviceInfo().width / 2)
    this.widgets = []
    this.epoch = 0
    this.closed = false
    this.startScreen()
  },

  keepAwake() {
    try {
      setPageBrightTime({ brightTime: 60000 })
      pauseDropWristScreenOff({ duration: 60000 })
    } catch {}
  },

  startScreen(note = 'Apri Zepp sul telefono') {
    this.reset()
    this.label('T3 WATCH   /   1.2', 42, 252, 38, 22, mint)
    this.label(note, 86, 324, 76, 22, white, true)
    this.button('Collega Mac', 174, 310, () => this.load({ method: 'ping' }), true, 0, 72)
    this.button('Apri chat', 258, 292, () => this.load({ method: 'latest' }))
    this.button('Prova voce', 332, 224, () => this.keyboard(true, '', true))
    this.keepAwake()
  },

  onDestroy() {
    this.closed = true
    try { resetDropWristScreenOff(); resetPageBrightTime() } catch {}
    clearTimeout(this.timer)
  },

  reset() {
    this.epoch++
    clearTimeout(this.timer)
    this.widgets.forEach(item => ui.deleteWidget(item))
    this.widgets = []
  },

  label(text, y, w, h, size, color = white, wrap = false, offset = 0) {
    this.widgets.push(ui.createWidget(ui.widget.TEXT, {
      x: this.center - w / 2 + offset, y, w, h, text, color, text_size: size,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V,
      text_style: wrap ? ui.text_style.WRAP : ui.text_style.ELLIPSIS, line_space: 2
    }))
  },

  button(text, y, w, fn, primary = false, offset = 0, h = 62) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x: this.center - w / 2 + offset, y, w, h, text, radius: h / 2,
      normal_color: primary ? mint : slate, press_color: primary ? 0x51b799 : 0x375058,
      color: primary ? dark : white, text_size: h >= 72 ? 30 : 24, click_func: fn
    }))
  },

  home() {
    this.reset()
    this.label('T3  /  WATCH', 40, 240, 32, 22, mint)
    this.label(this.chat.title, 78, 312, 60, 23, white, true)
    this.button('Detta', 153, 318, () => this.keyboard(true), true, 0, 80)
    this.button('Scrivi', 247, 318, () => this.keyboard(false), false, 0, 72)
    this.button(this.chat.state === 'reply' ? 'Risposta' : 'Aggiorna', 334, 228,
      () => this.load({ method: 'latest' }))
  },

  keyboard(voice, text = '', test = false) {
    const unavailable = () => test ? this.startScreen('Dettatura non disponibile') : this.message('Input', 'Input non disponibile. Prova la tastiera o controlla Zepp.', () => this.home())
    try {
      const type = voice ? ui.inputType.VOICE : ui.inputType.CHAR
      if (type === undefined) return unavailable()
      ui.createKeyboard({
        inputType: type, text,
        onCancel: () => ui.deleteKeyboard(),
        onComplete: (_, result) => {
          ui.deleteKeyboard()
          const value = typeof result?.data === 'string' ? result.data.trim() : ''
          if (!value) return unavailable()
          if (test) return this.message('Solo prova', value, () => this.startScreen(), 'Chiudi')
          if (value.length > 1000) {
            return this.message('Troppo lungo', 'Massimo 1000 caratteri. Accorcia il testo.', () => this.keyboard(false, value), 'Modifica')
          }
          this.read(value, true)
        }
      })
    } catch { unavailable() }
  },

  read(text, draft) {
    const pages = paginate(text, chunk => {
      const layout = ui.getTextLayout(chunk, { text_width: 324, text_size: 25, wrapped: 1 })
      return layout.height <= 148 && layout.width <= 332
    })
    const draw = index => {
      this.reset()
      if (draft) this.button('Annulla', 24, 164, () => this.home(), false, 0, 50)
      else this.label('Risposta', 32, 218, 34, 24, mint)
      this.label(pages[index], 86, 332, 168, 25, white, true)
      if (index > 0) this.button('<', 264, 88, () => draw(index - 1), false, -114)
      this.label((index + 1) + ' / ' + pages.length, 264, 120, 62, 22, dim)
      if (index + 1 < pages.length) this.button('>', 264, 88, () => draw(index + 1), false, 114)
      if (draft) {
        this.button('Modifica', 339, 146, () => this.keyboard(false, text), false, -79)
        this.button('Invia', 339, 146, () => this.load({ method: 'ask', ticket: this.chat.ticket, text }), true, 79)
      } else {
        this.button('Nuovo prompt', 340, 262, () => this.home(), true)
      }
    }
    draw(0)
  },

  message(title, text, action, button = 'Indietro') {
    this.reset()
    this.label(title, 55, 270, 38, 24, mint)
    this.label(text, 105, 334, 186, 25, white, true)
    this.button(button, 315, 252, action, true)
  },

  pair() {
    try {
      if (this.pairSeed) return this.load({ method: 'pair', seed: this.pairSeed })
      // Due blocchi distinti e variabili, cifrati dal modulo hardware dell'orologio.
      const bytes = new Uint8Array(32)
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
      const now = Date.now()
      for (let i = 0; i < 6; i++) bytes[i] = Math.floor(now / Math.pow(256, i)) % 256
      const secret = new Uint8Array(encryptKey(bytes))
      if (secret.length !== 32) throw Error()
      let seed = ''
      for (let i = 0; i < secret.length; i++) seed += ('0' + secret[i].toString(16)).slice(-2)
      this.pairSeed = seed
      this.load({ method: 'pair', seed })
    } catch {
      this.message('Abbinamento', 'Cifratura non disponibile. Usa il QR manuale in Zepp.', () => this.load({ method: 'latest' }))
    }
  },

  load(request, poll = false) {
    this.reset()
    const epoch = this.epoch
    const probe = request.method === 'ping'
    const pairing = request.method === 'pair'
    const active = () => !this.closed && this.epoch === epoch
    const refresh = () => this.load({ method: 'latest' })
    const fail = reason => {
      if (!active()) return
      this.reset()
      this.label('T3 Watch', 44, 250, 36, 25, mint)
      this.label(reason, 96, 330, 142, 23, white, true)
      this.button('Collega Mac', 247, 286, () => this.load({ method: 'ping' }), true)
      this.button('Aggiorna', 327, 222, refresh)
    }
    const stage = probe ? '1 / 2   Zepp' : pairing ? '2 / 2   Mac' : 'T3 Watch'
    const status = probe ? 'Verifica Bluetooth…' : pairing ? 'Zepp risponde. Attendo il Mac…'
      : poll ? 'T3 sta lavorando…' : request.method === 'ask' ? 'Invio…' : 'Apro la chat…'
    this.label(stage, 76, 274, 42, 25, mint)
    this.label(status, 153, 344, 110, 27, white, true)
    this.button('Menu', 310, 208, () => this.startScreen())
    if (probe || pairing) this.keepAwake()
    const timeout = probe ? 6500 : 14000
    const noReply = probe ? 'Zepp non risponde. Apri Zepp sul POCO e riprova.'
      : pairing ? 'Zepp collegato. Controlla Wi-Fi e ponte sul Mac.'
      : 'Nessuna risposta. Controlla Zepp e il Mac, poi aggiorna.'
    let job
    try {
      if (probe && connectStatus() === false) return fail('Bluetooth scollegato. Riconnetti il POCO a Zepp.')
      this.timer = setTimeout(() => fail(noReply), timeout)
      job = this.request(request, { timeout: timeout - 1000 })
    } catch {
      return fail('Zepp non avviato. Riapri la mini app e riprova.')
    }
    job.then(result => {
      if (!active()) return
      clearTimeout(this.timer)
      if (!result) return fail(noReply)
      if (result.error) return fail(result.error)
      if (probe) return result.state === 'pong' ? this.pair() : fail('Aggiorna T3 Watch in Zepp.')
      if (result.state === 'pair') {
        this.reset()
        this.keepAwake()
        this.label('Scrivi sul Mac', 60, 278, 48, 25, mint)
        this.label(result.code.slice(0, 4) + ' ' + result.code.slice(4), 130, 382, 84, 56)
        this.label('Premi Invio nel Terminale, poi tocca Verifica', 219, 324, 76, 22, dim, true)
        this.button('Verifica', 315, 254, () => this.load({ method: 'pair' }), true)
        return
      }
      if (result.state === 'linked') {
        this.pairSeed = null
        return refresh()
      }
      this.chat = result
      if (result.state === 'running') {
        this.reset()
        this.label('T3  /  WATCH', 80, 260, 38, 22, mint)
        this.label('T3 sta lavorando…', 174, 360, 92, 29)
        this.label('Puoi riaprire l’app più tardi', 280, 336, 50, 20, dim, true)
        this.timer = setTimeout(() => this.load({ method: 'latest' }, true), 3500)
      } else if (result.state === 'reply') this.read(result.text, false)
      else if (result.state === 'waiting') this.message('Apri T3 Code', result.text, refresh, 'Aggiorna')
      else if (result.state === 'blocked') this.message('T3 Code', result.text, () => this.home(), 'Chiudi')
      else this.home()
    }).catch(() => fail(noReply))
  }
}))
