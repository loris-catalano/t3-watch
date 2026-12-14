import { randomBytes } from 'node:crypto'
import { chooseHost } from './lan.js'
import { quickTunnel } from './tunnel.js'
import { createInterface } from 'node:readline/promises'
import qr from 'qrcode-terminal'
import { watchServer } from './server.js'
import { demoAgent, t3Agent } from './t3.js'
import { conversation } from './conversation.js'

async function start() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const remote = process.argv.includes('--remote')
  let agent, info, host
  try {
    let target = process.argv.slice(2).find(arg => arg !== '--remote') || (await rl.question('Incolla il link della chat T3 o il suo ID > ')).trim()
    if (target.startsWith('https://app.t3.codes/threads/')) {
      target = new URL(target).pathname.split('/').filter(Boolean).pop()
    }
    agent = target === '--demo' ? demoAgent : t3Agent(target)
    info = await agent.inspect()
    console.log('Chat selezionata —', info.title)
    host = remote ? '127.0.0.1' : await chooseHost(rl)
  } finally { rl.close() }

  const key = randomBytes(32).toString('hex')
  const server = watchServer(key, conversation(agent, info.title || 'T3 Code'))
  server.on('error', () => {
    console.error('Porta 47863 non disponibile. Chiudi eventuali altri ponti T3 Watch.')
    process.exitCode = 1
  })
  function pair(url) {
    console.log('Scansiona con la fotocamera del POCO. Incolla il testo in Zepp → T3 Watch → Codice del Mac.')
    console.log('QR privato. Chi lo possiede può inviare prompt a questa chat finché il ponte è acceso.')
    qr.generate('T3W1 ' + url + ' ' + key, { small: true })
    console.log('Lascia aperto il terminale. Ctrl+C scollega il telefono e invalida il codice.')
  }
  server.listen(47863, host, () => {
    if (!remote) return pair('http://' + host + ':47863')
    console.log('Apro un Quick Tunnel temporaneo per T3 Watch…')
    const stop = quickTunnel(47863, pair, () => {
      server.close()
      console.log('Tunnel chiuso. Se non è comparso il QR verifica cloudflared e la connessione.')
    })
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    process.once('SIGHUP', stop)
  })
}

start().catch(error => {
  console.error(error.message.startsWith('Command failed') ? 'Controlla T3 Code, la CLI t3 e la chat selezionata.' : error.message)
  process.exitCode = 1
})
