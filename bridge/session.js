import { randomUUID } from 'node:crypto'

function shorten(text) {
  const chars = Array.from(text)
  return chars.length <= 3500 ? text : chars.slice(0, 3500).join('') + '\n… Continua in T3 Code.'
}

// Lo stato della chat sta in T3, qui resta solo quale chat mostrare. Il
// biglietto vale per un invio: ripetere una richiesta persa non la duplica.
export function session(agent, store) {
  let ticket = randomUUID()
  let last

  async function latest() {
    const chat = store.load()
    if (!chat) return { state: 'none' }
    const { thread, messages } = await agent.show(chat.id)
    const base = { title: thread.title.slice(0, 80), ticket }
    if (thread.pendingRequestCount || thread.status === 'waiting') {
      return { ...base, state: 'waiting', text: 'L’agente chiede una conferma. Rispondi da T3 sul telefono o sul Mac.' }
    }
    if (['preparing', 'queued', 'starting', 'running'].includes(thread.status)) return { ...base, state: 'running' }
    const reply = messages.findLast(m => m.role === 'assistant' && m.runId === thread.latestRunId)?.text?.trim()
    if (reply) return { ...base, state: 'reply', text: shorten(reply) }
    return { ...base, state: 'blocked', text: 'Nessuna risposta (' + thread.status + '). Controlla la chat in T3.' }
  }

  async function deliver(text, project) {
    if (project) {
      const { threadId } = await agent.start(project, text)
      store.save({ id: threadId })
      return
    }
    const chat = store.load()
    if (!chat) throw new Error('Nessuna chat')
    await agent.send(chat.id, text)
  }

  async function ask({ ticket: used, text, project }) {
    text = typeof text === 'string' ? text.trim() : ''
    if (!text || text.length > 1000) return { error: 'Usa da 1 a 1000 caratteri.' }
    if (used !== last?.ticket || text !== last.text) {
      if (used !== ticket) return { error: 'Sessione scaduta. Torna al menu e riprova.' }
      if (project) {
        if (!agent.projects().some(p => p.id === project)) return { error: 'Progetto non trovato in T3.' }
      } else if (!['reply', 'blocked'].includes((await latest()).state)) {
        return { error: 'La chat è occupata. Attendi la risposta.' }
      }
      // Ricontrolla: la stessa richiesta può arrivare due volte durante l'attesa.
      if (used === ticket) {
        ticket = randomUUID()
        last = { ticket: used, text, sent: deliver(text, project) }
      } else if (used !== last?.ticket || text !== last.text) {
        return { error: 'Sessione scaduta. Torna al menu e riprova.' }
      }
    }
    try { await last.sent } catch (error) {
      console.error(new Date().toISOString(), error.message)
      if (error.uncertain) return { error: 'Invio incerto. Controlla in T3 prima di ripetere.' }
      // Nulla è partito: lo stesso biglietto può riprovare.
      if (last?.ticket === used) {
        ticket = used
        last = undefined
      }
      return { error: 'Invio non riuscito. Apri T3 sul Mac e riprova.' }
    }
    return latest()
  }

  return async function handle(request) {
    try {
      if (request?.method === 'menu') {
        const projects = agent.projects().map(({ id, title }) =>
          ({ id, title: title === 'No project' ? 'Senza progetto' : title.slice(0, 40) }))
        return { state: 'menu', ticket, projects }
      }
      if (request?.method === 'latest') return await latest()
      if (request?.method === 'ask') return await ask(request)
      return { error: 'Richiesta sconosciuta.' }
    } catch (error) {
      console.error(new Date().toISOString(), error.message)
      return { error: 'T3 non risponde. Aprilo sul Mac e riprova.' }
    }
  }
}
