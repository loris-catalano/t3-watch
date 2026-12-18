import { setPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff, resetPageBrightTime } from '@zos/display'
import { connectStatus } from '@zos/ble'
import { BasePage } from '../shared/zml-page.js'
import * as ui from '@zos/ui'
import { getDeviceInfo } from '@zos/device'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG } from '@zos/sensor'
import * as interaction from '@zos/interaction'
import { paginate } from './pages.js'
import { shape, marks, follow, unfollow, lineHeight, textSize, mint } from './reader.js'
import { record, sender, forget, micWait, micUsed } from './recorder.js'

const white = 0xf3f7f7
const dim = 0xabc0c5
const slate = 0x203036
const dark = 0x092820

Page(BasePage({
  build() {
    this.center = Math.floor(getDeviceInfo().width / 2)
    this.widgets = []
    this.list = null
    this.epoch = 0
    this.closed = false
    this.providers = []
    this.picked = null // provider tapped since the app was opened
    forget()
    this.startScreen()
  },

  keepAwake(ms = 60000) {
    try {
      setPageBrightTime({ brightTime: ms })
      pauseDropWristScreenOff({ duration: ms })
    } catch {}
  },

  startScreen() {
    this.reset()
    if (this.list) ui.deleteWidget(this.list)
    this.list = null
    this.chats = null
    this.label('T3  /  WATCH', 60, 252, 38, 22, mint)
    this.button('New chat', 134, 330, () => this.load({ method: 'menu' }), true, 0, 92)
    this.button('Chat', 250, 300, () => this.load({ method: 'chats' }), false, 0, 72)
    this.keepAwake()
  },

  // Back to the list if we came from there, otherwise to the menu.
  back(y, w, offset = 0) {
    this.button(this.chats ? 'Chat' : 'Menu', y, w, () => this.chats ? this.chatList() : this.startScreen(), false, offset)
  },

  // A title on two lines at most. The list does not wrap by itself, so each
  // line is its own text, measured with the watch face font.
  twoLines(text) {
    const [title, more = '', rest] = paginate(text, chunk =>
      ui.getTextLayout(chunk + '…', { text_width: 0, text_size: 24, wrapped: 0 }).width <= 336)
    return { title: title.trim(), more: more.trim() + (rest ? '…' : '') }
  },

  // Scrollable list. The title at the top and the firmware at the bottom leave
  // room, so each entry can move away from the round edge.
  chatList() {
    const { rows, next } = this.chats
    const menu = { type: 2, title: 'Menu', open: () => this.startScreen() }
    this.rows = [
      { type: 1, title: rows.length ? 'Chat' : 'No chats' }, menu,
      ...rows.map(chat => ({ type: chat.more ? 4 : 3, title: chat.title, more: chat.more, info: chat.info, open: () => this.load({ method: 'show', chat: chat.id }) })),
      ...(next ? [{ type: 2, title: 'Show more', open: index => this.more(index) }, menu] : rows.length ? [menu] : [])
    ]
    const data = this.rows.map(({ title, more = '', info = '' }) => ({ title, more, info }))
    const types = []
    this.rows.forEach(({ type }, i) => {
      const range = types[types.length - 1]
      if (range && range.type_id === type) range.end = i
      else types.push({ start: i, end: i, type_id: type })
    })
    const content = {
      data_array: data, data_count: data.length,
      data_type_config: types, data_type_config_count: types.length
    }
    this.keepAwake()
    // When a chat is opened, the list stays hidden, not deleted: this way on return,
    // or while it grows, it does not move. The firmware ignores view_index.
    if (this.widgets.length) this.reset()
    if (this.list) {
      this.list.setProperty(ui.prop.UPDATE_DATA, { ...content, on_page: 1 })
      this.list.setProperty(ui.prop.VISIBLE, true)
      return
    }
    const text = (key, y, h, color, size) => ({
      key, x: 22, y, w: 336, h, color, text_size: size,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V
    })
    const item = (type_id, item_height, color, views) => ({
      type_id, item_height, item_bg_color: color, item_bg_radius: 28, text_view: views, text_view_count: views.length
    })
    this.list = ui.createWidget(ui.widget.SCROLL_LIST, {
      x: this.center - 190, y: 0, w: 380, h: 466, item_space: 10,
      item_config: [
        item(1, 92, 0, [text('title', 46, 40, mint, 24)]),
        item(2, 72, slate, [text('title', 0, 72, white, 26)]),
        item(3, 112, slate, [text('title', 10, 64, white, 24), text('info', 76, 28, dim, 19)]),
        item(4, 112, slate, [text('title', 10, 32, white, 24), text('more', 42, 32, white, 24), text('info', 76, 28, dim, 19)])
      ],
      item_config_count: 4,
      ...content,
      item_click_func: (_, index) => {
        const row = this.rows[index]
        if (!row || !row.open) return
        // After the tap, because going back to the menu deletes the list.
        clearTimeout(this.timer)
        this.timer = setTimeout(() => row.open(index), 20)
      }
    })
  },

  more(index) {
    this.list.setProperty(ui.prop.UPDATE_ITEM, { index, item_data: { title: 'One moment…', more: '', info: '' } })
    this.load({ method: 'chats', after: this.chats.next }, true)
  },

  // Three entries at a time. selected is the highlighted entry.
  choose(title, list, selected, pick, leave, index = 0) {
    this.reset()
    this.label(title, 34, 220, 40, 24, mint)
    const turn = to => this.choose(title, list, selected, pick, leave, to)
    list.slice(index, index + 3).forEach((entry, i) =>
      this.row(entry, 92 + i * 74, 340, 66, () => pick(entry), entry === selected))
    if (index > 0) this.button('<', 322, 88, () => turn(index - 3), false, -100)
    this.button(leave.text, 322, 100, leave.open)
    if (index + 3 < list.length) this.button('>', 322, 88, () => turn(index + 3), false, 100)
    this.keepAwake()
  },

  projects(list) {
    this.choose('Project', list, list[0], project => {
      this.target = { project: project.id, title: project.title }
      this.compose()
    }, { text: 'Menu', open: () => this.startScreen() })
  },

  // Opens on the page of the provider in use.
  pickProvider() {
    const at = this.providers.findIndex(p => p.id === this.provider)
    this.choose('Provider', this.providers, this.providers[at], provider => {
      this.provider = this.picked = provider.id
      this.compose()
    }, { text: 'Close', open: () => this.compose() }, Math.max(0, at - at % 3))
  },

  onDestroy() {
    this.closed = true
    this.unfollow()
    this.sender?.close()
    this.recorder?.release()
    try { resetDropWristScreenOff(); resetPageBrightTime() } catch {}
    clearTimeout(this.timer)
  },

  reset() {
    this.unfollow()
    this.epoch++
    clearTimeout(this.timer)
    this.widgets.forEach(item => ui.deleteWidget(item))
    this.widgets = []
    if (this.list) this.list.setProperty(ui.prop.VISIBLE, false)
    this.pending = false // waiting for a transcription
  },

  label(text, y, w, h, size, color = white, wrap = false, offset = 0) {
    const item = ui.createWidget(ui.widget.TEXT, {
      x: this.center - w / 2 + offset, y, w, h, text, color, text_size: size,
      align_h: ui.align.CENTER_H, align_v: ui.align.CENTER_V,
      text_style: wrap ? ui.text_style.WRAP : ui.text_style.ELLIPSIS, line_space: 2
    })
    this.widgets.push(item)
    return item
  },

  button(text, y, w, fn, primary = false, offset = 0, h = 62) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x: this.center - w / 2 + offset, y, w, h, text, radius: h / 2,
      normal_color: primary ? mint : slate, press_color: primary ? 0x51b799 : 0x375058,
      color: primary ? dark : white, text_size: h >= 72 ? 30 : 24, click_func: fn
    }))
  },

  // A button with a name and, if present, a detail below. The labels let taps through.
  row({ title, info }, y, w, h, fn, primary = false) {
    if (!info) return this.button(title.length > 22 ? title.slice(0, 21) + '…' : title, y, w, fn, primary, 0, h)
    this.button('', y, w, fn, primary, 0, h)
    this.label(title, y + 6, w - 44, 32, 24, primary ? dark : white).setEnable(false)
    this.label(info, y + 37, w - 44, 23, 18, primary ? dark : dim).setEnable(false)
  },

  // target is the new chat's project or the open chat. The provider is chosen
  // only for a new chat, and only if there is more than one.
  compose() {
    this.reset()
    const provider = this.target.project && this.providers.length > 1 && this.providers.find(p => p.id === this.provider)
    if (provider) {
      this.label(this.target.title, 32, 220, 36, 23, mint)
      this.row({ title: provider.title, info: provider.info + ' · change' }, 74, 304, 66, () => this.pickProvider())
    } else {
      this.label(this.target.project ? 'New chat' : 'Reply', 40, 240, 32, 22, mint)
      this.label(this.target.title, 78, 312, 60, 23, white, true)
    }
    this.button('Dictate', 153, 318, () => this.dictate(), true, 0, 80)
    this.button('Type', 247, 318, () => this.keyboard(false), false, 0, 72)
    this.back(334, 228)
    this.keepAwake()
  },

  // before is the draft to add more words to.
  dictate(before = '') {
    if (this.voice) this.whenMicFree(before, () => this.listen(before))
    else this.keyboard(true, before)
  },

  whenMicFree(before, fn) {
    const wait = micWait()
    if (!wait) return fn()
    this.reset()
    this.label('Preparing the microphone…', 153, 344, 110, 29, white, true)
    this.button('Cancel', 310, 208, () => this.leave(before))
    this.timer = setTimeout(() => this.whenMicFree(before, fn), wait)
  },

  buzz() {
    try { new Vibrator().start({ mode: VIBRATOR_SCENE_SHORT_STRONG }) } catch {}
  },

  // Without new words, go back to the draft, if there was one.
  leave(before) {
    if (before) this.read(before, true)
    else this.compose()
  },

  listen(before) {
    this.reset()
    const front = item => { item.setEnable(false); return item }
    let recorder
    // The whole screen stops the recording; the labels let taps through.
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x: 0, y: 0, w: this.center * 2, h: this.center * 2, radius: this.center, text: '',
      normal_color: 0, press_color: dark, click_func: () => recorder && recorder.finish()
    }))
    const full = { x: 6, y: 6, w: this.center * 2 - 12, h: this.center * 2 - 12, start_angle: -90, line_width: 10, color: mint }
    const ring = front(ui.createWidget(ui.widget.ARC, { ...full, end_angle: -90 }))
    this.widgets.push(ring)
    const title = front(this.label('Opening the microphone…', 128, 360, 56, 34))
    const time = front(this.label('', 192, 200, 40, 28, mint))
    const hint = front(this.label('', 240, 340, 70, 22, dim, true))
    this.button('Cancel', 346, 180, () => {
      this.sender.close()
      if (recorder) recorder.cancel()
      this.leave(before)
    }, false, 0, 58)
    this.keepAwake(90000)
    const shown = new Map()
    const set = (item, key, value) => {
      if (shown.get(item) === value) return
      shown.set(item, value)
      item.setProperty(ui.prop.MORE, item === ring ? { ...full, [key]: value } : { [key]: value })
    }
    this.sender = this.upload(before)
    recorder = record({
      onStart: () => {
        this.buzz()
        set(title, 'text', 'Listening')
        set(hint, 'text', 'Tap when you are done')
        set(ring, 'end_angle', 270)
      },
      onTick: ({ ms, live, pause }) => {
        const seconds = Math.floor(ms / 1000)
        const closing = pause >= 1000
        set(time, 'text', seconds < 50 ? '0:' + String(seconds).padStart(2, '0') : (60 - seconds) + ' s left')
        set(title, 'text', closing ? 'Almost done…' : 'Listening')
        set(hint, 'text', closing ? 'Keep talking to continue' : live ? 'I stop when you stop talking, or on tap' : 'Tap when you are done')
        set(ring, 'end_angle', closing ? Math.max(-80, 270 - (pause - 1000) * 0.36) : 270)
        this.sender.next()
      },
      onStop: () => {
        this.buzz()
        this.transcribing(before)
      },
      onEnd: (stats, bytes) => {
        // Without events or status the audio may only appear now, without onStop.
        if (bytes && !this.pending) this.transcribing(before)
        // Even an empty recording sends its measurements, to understand what happened.
        this.sender.end(stats, bytes)
        if (bytes) return
        this.sorry({
          mute: 'The microphone won’t start. If it happens again, restart the watch.',
          denied: 'Microphone unavailable. Close and reopen the app, or use the system voice.'
        }[stats.end] || 'The microphone recorded nothing.', before)
      }
    })
    this.recorder = recorder
  },

  // The text arrives here: it becomes a draft, never a send.
  upload(before) {
    const mine = () => !this.closed && this.sender === current && this.pending
    const current = sender({
      request: piece => {
        this.keepAwake()
        return this.request(piece, { timeout: 14000 })
      },
      onText: (text, error) => {
        if (!mine()) return
        forget()
        if (text) this.draft(text, before)
        else this.sorry(error || 'I didn’t hear any words. Try again closer to the watch.', before)
      },
      onFail: error => {
        if (!mine()) return
        // The audio is still here: retry sending it, not dictating it.
        this.sorry(error || 'Audio not sent. Open Zepp on your phone and try again.', before, () => {
          this.transcribing(before)
          current.next()
        })
      }
    })
    return current
  },

  transcribing(before) {
    this.reset()
    this.pending = true
    this.label('Transcribing…', 153, 344, 110, 29, white, true)
    this.button('Cancel', 310, 208, () => {
      this.sender.close()
      this.recorder.cancel()
      this.leave(before)
    })
    this.keepAwake()
  },

  sorry(text, before, again = () => this.dictate(before)) {
    this.reset()
    this.label('Dictation', 34, 220, 34, 22, mint)
    this.label(text, 74, 320, 102, 23, white, true)
    this.button('Retry', 184, 320, again, true, 0, 68)
    this.button('System voice', 262, 320, () => { forget(); this.keyboard(true, before) }, false, 0, 68)
    this.button('Back', 342, 200, () => { forget(); this.leave(before) }, false, 0, 58)
    this.keepAwake()
  },

  // valid is the last draft within the limit, which can always be returned to.
  draft(text, before = '', valid = before) {
    const value = (before ? before + ' ' + text : text).trim()
    if (value.length > 3000) {
      return this.message('Too long', 'Maximum 3000 characters. Shorten the text or go back.', 'Edit',
        () => this.keyboard(false, value, valid), () => this.leave(valid))
    }
    this.read(value, true)
  },

  // With voice, text is the draft to add to; with the keyboard it is edited.
  keyboard(voice, text = '', valid = text) {
    if (voice && micWait()) return this.whenMicFree(text, () => this.keyboard(true, text))
    const unavailable = () => {
      if (voice) this.sorry('I didn’t hear anything. Try again or use Type.', text)
      else this.message('Input', 'No text entered.', 'Back', () => this.compose())
    }
    try {
      const type = voice ? ui.inputType.VOICE : ui.inputType.CHAR
      if (type === undefined) return unavailable()
      ui.createKeyboard({
        inputType: type, text: voice ? '' : text,
        onCancel: () => {
          ui.deleteKeyboard()
          if (!voice) return
          micUsed()
          this.leave(text)
        },
        onComplete: (_, result) => {
          ui.deleteKeyboard()
          if (voice) micUsed()
          const value = typeof result?.data === 'string' ? result.data.trim() : ''
          if (!value) return unavailable()
          this.draft(value, voice ? text : '', valid)
        }
      })
    } catch { unavailable() }
  },

  // Snap pages: lines as wide as the circle, swipe up/down to turn pages,
  // actions only on the last page.
  read(text, draft) {
    this.reset()
    const pages = shape(text, piece => ui.getTextLayout(piece, { text_width: 0, text_size: textSize, wrapped: 0 }).width, draft ? 252 : 232)
    const draw = index => {
      this.widgets.forEach(item => ui.deleteWidget(item))
      this.widgets = []
      this.page = index
      for (const line of pages[index]) this.label(line.text, line.y, line.w, lineHeight, textSize)
      for (const mark of marks(pages.length, index)) {
        if (mark.text) this.label(mark.text, mark.y, mark.w, mark.h, 20, dim)
        else this.widgets.push(ui.createWidget(ui.widget.FILL_RECT, { ...mark, radius: 5 }))
      }
      if (index < pages.length - 1) return
      if (draft) {
        this.button('Send', 262, 250, () => this.load({
          method: 'ask', ticket: this.ticket, text, project: this.target.project, chat: this.target.chat,
          provider: this.target.project && this.provider
        }), true, 0, 62)
        this.button('Edit', 332, 150, () => this.keyboard(false, text), false, -78, 52)
        this.button('+ Dictate', 332, 150, () => this.dictate(text), false, 78, 52)
        this.button('Cancel', 392, 130, () => this.compose(), false, 0, 40)
      } else {
        this.label(this.target.title, 240, 300, 34, 22, mint)
        this.button('Reply', 290, 250, () => this.compose(), true, 0, 70)
        this.back(372, 150)
      }
    }
    this.turn = delta => {
      const next = this.page + delta
      if (next >= 0 && next < pages.length) draw(next)
    }
    follow(interaction, delta => this.turn(delta))
    this.paging = true
    draw(0)
  },

  unfollow() {
    if (!this.paging) return
    unfollow(interaction)
    this.paging = false
  },

  message(title, text, button, action, leave) {
    this.reset()
    this.label(title, 44, 250, 36, 24, mint)
    this.label(text, 92, 334, 146, 23, white, true)
    this.button(button, 247, 286, action, true)
    if (leave) this.button('Back', 327, 222, leave)
    else this.back(327, 222)
  },

  load(request, quiet = false) {
    // With quiet the screen stays still while waiting, without flicker.
    if (quiet) {
      this.epoch++
      clearTimeout(this.timer)
    } else this.reset()
    const epoch = this.epoch
    const active = () => !this.closed && this.epoch === epoch
    const fail = reason => {
      if (active()) this.message('T3 Watch', reason, 'Retry', () => this.load(request))
    }
    if (!quiet) {
      this.label(request.method === 'ask' ? 'Sending…' : 'One moment…', 153, 344, 110, 29, white, true)
      this.back(310, 208)
      this.keepAwake()
    }
    const noReply = 'No response. Open Zepp on your phone and try again.'
    let job
    try {
      if (connectStatus() === false) return fail('Bluetooth disconnected. Open Zepp on your phone.')
      this.timer = setTimeout(() => fail(noReply), 15000)
      job = this.request(request, { timeout: 14000 })
    } catch {
      return fail('Zepp not started. Reopen T3 Watch.')
    }
    job.then(result => {
      if (!active()) return
      clearTimeout(this.timer)
      if (!result) return fail(noReply)
      if (result.error) return fail(result.error)
      if (result.state === 'chats') {
        if (!request.after) this.chats = { rows: [] }
        this.chats.rows.push(...result.chats.map(chat => ({ ...chat, ...this.twoLines(chat.title) })))
        this.chats.next = result.next
        return this.chatList()
      }
      this.ticket = result.ticket
      this.voice = result.voice
      if (result.state === 'menu') {
        this.providers = result.providers || []
        this.provider = this.providers.some(p => p.id === this.picked) ? this.picked : result.provider
        return this.projects(result.projects)
      }
      // From here on, only the chat shown is refreshed and continued.
      this.target = { chat: result.chat, title: result.title }
      const refresh = { method: 'show', chat: result.chat }
      if (result.state === 'running') {
        if (!quiet) {
          this.reset()
          this.label(result.title, 80, 300, 38, 22, mint)
          this.label('T3 is working…', 154, 360, 60, 29)
          this.label('You can close this and find it in Chat', 218, 350, 70, 20, dim, true)
          this.back(310, 208)
        }
        this.keepAwake()
        this.timer = setTimeout(() => this.load(refresh, true), 3500)
      } else if (result.state === 'reply') this.read(result.text, false)
      else this.message('Confirm', result.text, 'Refresh', () => this.load(refresh))
    }).catch(() => fail(noReply))
  }
}))
