import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import { exchange } from './client.js'

AppSideService(BaseSideService({
  onRequest(req, res) {
    exchange(req, settingsLib, opts => fetch(opts)).then(
      result => res(null, result),
      () => res(null, { error: 'Mac irraggiungibile. Controlla rete e ponte.' })
    )
  }
}))
