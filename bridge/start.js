import { randomBytes } from 'node:crypto'
import { chooseHost } from './lan.js'
import { quickTunnel } from './tunnel.js'
import { createInterface } from 'node:readline/promises'
import qr from 'qrcode-terminal'
import { watchServer } from './server.js'
import { pairingServer } from './pair.js'
import { demoAgent, t3Agent } from './t3.js'
import { conversation } from './conversation.js'
import { address } from '../watch/app-side/host.js'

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
    host = remote ? '127.0.0.1' : address || await chooseHost(rl)
  } finally { rl.close() }

  const key = randomBytes(32).toString('hex')
  const server = watchServer(key, conversation(agent, info.title || 'T3 Code'))
  server.on('error', error => {
    console.error(error.code === 'EADDRNOTAVAIL' ? 'Rete cambiata. Ripeti npm run installa.' : 'Porta 47863 occupata. Chiudi il vecchio ponte con Ctrl+C.')
    process.exitCode = 1
  })

  let pairing
  function pair(url) {
    const config = 'T3W1 ' + url + ' ' + key
    function manual() {
      console.log('Abbinamento manuale. Copia il testo del QR in Zepp → T3 Watch → Codice del Mac.')
      console.log('QR privato. Chi lo possiede può inviare prompt a questa chat finché il ponte è acceso.')
      qr.generate(config, { small: true })
    }
    if (!address || process.env.WATCH_MANUAL === '1') return manual()
    pairing = pairingServer(config, async expected => {
      const input = createInterface({ input: process.stdin, output: process.stdout })
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const value = await input.question('Inserisci le 8 cifre che leggi sul tuo orologio e premi Invio > ')
          if (value.replace(/\s/g, '') === expected) {
            console.log('Confermato. Premi Verifica sull’orologio. Lascia aperto il terminale.')
            setTimeout(() => pairing.close(), 120000).unref()
            return true
          }
          console.log('Codice errato. Controlla il polso.')
        }
        console.log('Riapri T3 Watch e premi Collega Mac per ottenere un nuovo codice.')
        return false
      } finally { input.close() }
    })
    pairing.once('error', manual)
    pairing.listen(47864, address, () => {
      console.log('Apri T3 Watch sul polso e tocca Collega Mac. Per ora resta sullo stesso Wi-Fi.')
      console.log('Ctrl+C scollega il telefono e invalida il codice.')
    })
  }
  server.listen(47863, host, () => {
    if (!remote) return pair('http://' + host + ':47863')
    console.log('Apro un Quick Tunnel temporaneo per T3 Watch…')
    const stop = quickTunnel(47863, pair, () => {
      pairing?.close()
      server.close()
      console.log('Tunnel chiuso.')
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
