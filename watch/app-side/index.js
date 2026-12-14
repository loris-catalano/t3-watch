import { BaseSideService, settingsLib } from '../shared/zml-side.js'
import { exchange } from './client.js'
import { key, urls } from './host.js'

AppSideService(BaseSideService({
  onRequest(req, res) {
    exchange(req, { urls, key }, settingsLib, opts => fetch(opts)).then(
      result => res(null, result),
      () => res(null, { error: 'Errore nel servizio Zepp. Riprova.' })
    )
  }
}))
