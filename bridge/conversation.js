import { randomUUID } from 'node:crypto'

function shorten(text) {
  const chars = Array.from(text)
  return chars.length <= 3500 ? text : chars.slice(0, 3500).join('') + '\n… Continua in T3 Code.'
}

// Un biglietto per turno, consumato prima di chiamare la CLI. Riaprire l'app
// o ripetere una richiesta dopo una perdita di rete non ripete il comando.
export function conversation(agent, title) {
  let ticket = randomUUID()
  let previous
  let waitingRun
  let current = { state: 'ready' }
  const snapshot = () => ({ title: title.slice(0, 80), ticket, ...current })

  async function deliver(text) {
    try {
      const thread = await agent.inspect()
      if (thread.pendingRequestCount || thread.status === 'waiting') {
        return { state: 'blocked', text: 'Prompt non inviato. Rispondi prima in T3 Code.' }
      }
      if (!['idle', 'completed', 'failed', 'interrupted', 'cancelled'].includes(thread.status)) {
        return { state: 'blocked', text: 'Prompt non inviato. La chat è occupata.' }
      }
      const result = await agent.send(text)
      if (result.status === 'waiting') {
        waitingRun = result.runId
        return { state: 'waiting', text: 'Rispondi sul telefono o sul Mac, poi premi Aggiorna.' }
      }
      if (result.status !== 'completed' || !result.reply?.trim()) {
        return { state: 'blocked', text: 'Nessuna risposta testuale. Controlla la chat in T3.' }
      }
      return { state: 'reply', text: shorten(result.reply.trim()) }
    } catch {
      return { state: 'blocked', text: 'Esito incerto. Controlla T3 prima di inviare di nuovo.' }
    }
  }

  async function checkApproval() {
    try {
      const result = await agent.resume(waitingRun)
      if (result.status === 'waiting') return snapshot()
      if (result.status === 'running') return { ...snapshot(), state: 'running' }
      current = result.status === 'completed' && result.reply?.trim()
        ? { state: 'reply', text: shorten(result.reply.trim()) }
        : { state: 'blocked', text: 'Controlla la risposta originale in T3 Code.' }
      return snapshot()
    } catch {
      return { error: 'T3 non raggiungibile. Riprova.' }
    }
  }

  let pending
  return function handle(request) {
    if (current.state === 'waiting') {
      if (request?.method !== 'latest') return { error: 'T3 attende una conferma.' }
      pending ??= checkApproval().finally(() => { pending = undefined })
      return pending
    }
    if (request?.method === 'latest') return snapshot()
    if (request?.method !== 'ask') return { error: 'Richiesta sconosciuta.' }
    const text = typeof request.text === 'string' ? request.text.trim() : ''
    if (!text || text.length > 1000) return { error: 'Usa da 1 a 1000 caratteri.' }
    if (previous && request.ticket === previous.ticket && text === previous.text) return snapshot()
    if (request.ticket !== ticket || current.state === 'running') {
      return { error: 'Chat cambiata o occupata. Aggiorna prima di inviare.' }
    }
    previous = { ticket, text }
    ticket = randomUUID()
    current = { state: 'running' }
    deliver(text).then(result => { current = result })
    return snapshot()
  }
}
