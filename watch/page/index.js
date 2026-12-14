import { setPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff, resetPageBrightTime } from '@zos/display'
import { connectStatus } from '@zos/ble'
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

  startScreen() {
    this.reset()
    this.label('T3  /  WATCH', 60, 252, 38, 22, mint)
    this.button('Nuova chat', 134, 330, () => this.load({ method: 'menu' }), true, 0, 92)
    this.button('Ultima chat', 250, 300, () => this.load({ method: 'latest' }), false, 0, 72)
    this.keepAwake()
  },

  projects(list, index = 0) {
    this.reset()
    this.label('Progetto', 34, 220, 40, 24, mint)
    list.slice(index, index + 3).forEach((project, i) => {
      this.button(project.title.length > 22 ? project.title.slice(0, 21) + '…' : project.title, 92 + i * 74, 340, () => {
        this.target = project
        this.compose()
      }, i === 0 && index === 0, 0, 64)
    })
    if (index > 0) this.button('<', 322, 88, () => this.projects(list, index - 3), false, -100)
    this.button('Menu', 322, 100, () => this.startScreen())
    if (index + 3 < list.length) this.button('>', 322, 88, () => this.projects(list, index + 3), false, 100)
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

  // Senza progetto scelto il messaggio continua la chat mostrata.
  compose() {
    this.reset()
    this.label(this.target ? 'Nuova chat' : 'Rispondi', 40, 240, 32, 22, mint)
    this.label(this.target ? this.target.title : this.title, 78, 312, 60, 23, white, true)
    this.button('Detta', 153, 318, () => this.keyboard(true), true, 0, 80)
    this.button('Scrivi', 247, 318, () => this.keyboard(false), false, 0, 72)
    this.button('Menu', 334, 228, () => this.startScreen())
    this.keepAwake()
  },

  keyboard(voice, text = '') {
    const unavailable = () => this.message('Input', voice ? 'Non ho sentito nulla. Riprova o usa Scrivi.' : 'Nessun testo inserito.', () => this.compose())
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
      if (draft) this.button('Annulla', 24, 164, () => this.compose(), false, 0, 50)
      else this.label('Risposta', 32, 218, 34, 24, mint)
      this.label(pages[index], 86, 332, 168, 25, white, true)
      if (index > 0) this.button('<', 264, 88, () => draw(index - 1), false, -114)
      this.label((index + 1) + ' / ' + pages.length, 264, 120, 62, 22, dim)
      if (index + 1 < pages.length) this.button('>', 264, 88, () => draw(index + 1), false, 114)
      if (draft) {
        this.button('Modifica', 339, 146, () => this.keyboard(false, text), false, -79)
        this.button('Invia', 339, 146, () => this.load({
          method: 'ask', ticket: this.ticket, text, project: this.target ? this.target.id : undefined
        }), true, 79)
      } else {
        this.button('Menu', 339, 146, () => this.startScreen(), false, -79)
        this.button('Rispondi', 339, 146, () => this.compose(), true, 79)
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

  load(request, poll = false) {
    // Durante l'attesa lo schermo resta fermo, senza sfarfallii.
    if (poll) {
      this.epoch++
      clearTimeout(this.timer)
    } else this.reset()
    const epoch = this.epoch
    const active = () => !this.closed && this.epoch === epoch
    const fail = reason => {
      if (!active()) return
      this.reset()
      this.label('T3 Watch', 44, 250, 36, 25, mint)
      this.label(reason, 92, 334, 146, 23, white, true)
      this.button('Riprova', 247, 286, () => this.load(request), true)
      this.button('Menu', 327, 222, () => this.startScreen())
    }
    if (!poll) {
      this.label(request.method === 'ask' ? 'Invio…' : 'Un attimo…', 153, 344, 110, 29, white, true)
      this.button('Menu', 310, 208, () => this.startScreen())
      this.keepAwake()
    }
    const noReply = 'Nessuna risposta. Apri Zepp sul telefono e riprova.'
    let job
    try {
      if (connectStatus() === false) return fail('Bluetooth scollegato. Apri Zepp sul telefono.')
      this.timer = setTimeout(() => fail(noReply), 15000)
      job = this.request(request, { timeout: 14000 })
    } catch {
      return fail('Zepp non avviato. Riapri T3 Watch.')
    }
    job.then(result => {
      if (!active()) return
      clearTimeout(this.timer)
      if (!result) return fail(noReply)
      if (result.error) return fail(result.error)
      this.ticket = result.ticket
      if (result.state === 'menu') return this.projects(result.projects)
      if (result.state === 'none') {
        return this.message('Nessuna chat', 'Apri prima una nuova chat.', () => this.startScreen(), 'Menu')
      }
      // Da qui in poi si continua la chat mostrata.
      this.target = null
      this.title = result.title
      const refresh = () => this.load({ method: 'latest' })
      if (result.state === 'running') {
        if (!poll) {
          this.reset()
          this.label('T3  /  WATCH', 80, 260, 38, 22, mint)
          this.label('T3 sta lavorando…', 154, 360, 60, 29)
          this.label('Puoi chiudere e tornare da Ultima chat', 218, 350, 70, 20, dim, true)
          this.button('Menu', 310, 208, () => this.startScreen())
        }
        this.keepAwake()
        this.timer = setTimeout(() => this.load({ method: 'latest' }, true), 3500)
      } else if (result.state === 'reply') this.read(result.text, false)
      else if (result.state === 'waiting') this.message('Conferma', result.text, refresh, 'Aggiorna')
      else this.message('T3 Code', result.text, () => this.startScreen(), 'Menu')
    }).catch(() => fail(noReply))
  }
}))
