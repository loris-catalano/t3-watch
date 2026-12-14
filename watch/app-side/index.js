import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import { exchange } from './client.js'
import { connect } from './connect.js'

AppSideService(BaseSideService({
  onRequest(req, res) {
    const result = req.method === 'pair'
      ? connect(req.seed, settingsLib, opts => fetch(opts))
      : exchange(req, settingsLib, opts => fetch(opts))
    result.then(
      result => res(null, result),
      () => res(null, { error: 'Mac irraggiungibile. Controlla rete e ponte.' })
    )
  }
}))
