import { chatStore, loadKey, port } from './config.js'
import { watchServer } from './server.js'
import { session } from './session.js'
import { t3 } from './t3.js'

// Su tutte le interfacce, così sopravvive a un cambio di rete. Senza la chiave
// ogni richiesta viene rifiutata.
const server = watchServer(loadKey(), session(t3(), chatStore()))
server.on('error', error => { console.error(error.message); process.exit(1) })
server.listen(port, '0.0.0.0', () => console.log(new Date().toISOString(), 'Ponte T3 Watch attivo'))
