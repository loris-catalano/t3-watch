import { BaseSideService, settingsLib } from '../shared/zml-side.js'
import { exchange } from './client.js'
import { connect } from './connect.js'

AppSideService(BaseSideService({
  onRequest(req, res) {
    if (req.method === 'ping') return res(null, { state: 'pong' })
    const result = req.method === 'pair'
      ? connect(req.start, settingsLib, opts => fetch(opts))
      : exchange(req, settingsLib, opts => fetch(opts))
    result.then(
      result => res(null, result),
      () => res(null, { error: 'Mac irraggiungibile. Controlla rete e ponte.' })
    )
  }
}))
