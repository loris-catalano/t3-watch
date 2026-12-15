import { BaseSideService, settingsLib } from '../shared/zml-side.js'
import { exchange } from './client.js'
import { connectExchange, connectHandler } from './connect.js'
import { connectSetting } from '../shared/connect-config.js'
import { key, urls } from './host.js'

const send = opts => fetch(opts)
const connect = connectHandler(settingsLib, send)

AppSideService(BaseSideService({
  onRequest(req, res) {
    const request = !urls.length || settingsLib.getItem(connectSetting)
      ? connectExchange(connect, req) : exchange(req, { urls, key }, settingsLib, send)
    request.then(
      result => res(null, result),
      () => res(null, { error: 'Errore nel servizio Zepp. Riprova.' })
    )
  }
}))
