import { randomUUID } from 'node:crypto'

function cut(text, max, end = '…') {
  const chars = Array.from(text)
  return chars.length <= max ? text : chars.slice(0, max).join('') + end
}

function ago(time) {
  const minutes = Math.floor((Date.now() - Date.parse(time)) / 60000)
  if (minutes < 1) return 'ora'
  if (minutes < 60) return minutes + ' min fa'
  return minutes < 1440 ? Math.floor(minutes / 60) + ' h fa' : Math.floor(minutes / 1440) + ' g fa'
}

const projectTitle = title => title === 'No project' ? 'Senza progetto' : cut(title, 40)
const outcomes = { failed: 'errore', interrupted: 'interrotta', cancelled: 'annullata' }
const same = (a, b) => ['ticket', 'text', 'project', 'chat', 'provider'].every(key => a?.[key] === b?.[key])

// Lo stato delle chat sta in T3 e l'orologio dice sempre quale chat usare. Il
// biglietto vale per un invio: ripetere una richiesta persa non la duplica.
// voice è la dettatura del Mac: se manca, l'orologio usa la voce di sistema.
export function session(agent, voice) {
  let ticket = randomUUID()
  let last

  async function show(chat) {
    const { thread, messages } = await agent.show(chat)
    const base = { chat, title: cut(thread.title, 80), ticket, voice: !!voice }
    if (thread.pendingRequestCount || thread.status === 'waiting') {
      return { ...base, state: 'waiting', text: 'L’agente chiede una conferma. Rispondi da T3 sul telefono o sul Mac.' }
    }
    if (['preparing', 'queued', 'starting', 'running'].includes(thread.status)) return { ...base, state: 'running' }
    // Le chat importate non hanno esecuzioni: lì runId è vuoto da entrambe le parti.
    const run = thread.latestRunId ?? null
    const reply = messages.findLast(m => m.role === 'assistant' && (m.runId ?? null) === run && m.text?.trim())
    if (reply) return { ...base, state: 'reply', text: cut(reply.text.trim(), 3500, '\n… Continua in T3 Code.') }
    const prompt = messages.findLast(m => m.role === 'user')?.text?.trim()
    const outcome = outcomes[thread.status]
    return {
      ...base, state: 'reply',
      text: 'Nessuna risposta' + (outcome ? ' (' + outcome + ')' : '') + '.' +
        (prompt ? '\nUltimo messaggio: ' + cut(prompt, 300) : '')
    }
  }

  async function deliver({ text, project, chat, provider }) {
    if (project) return (await agent.start(project, text, provider)).threadId
    await agent.send(chat, text)
    return chat
  }

  async function ask({ ticket: used, text, project, chat, provider }) {
    text = typeof text === 'string' ? text.trim() : ''
    if (!text || text.length > 3000) return { error: 'Usa da 1 a 3000 caratteri.' }
    if (!project === !chat) return { error: 'Scegli una chat o un progetto.' }
    const request = { ticket: used, text, project, chat, provider }
    if (!same(request, last)) {
      const expired = { error: 'Sessione scaduta. Torna al menu e riprova.' }
      if (used !== ticket) return expired
      if (project) {
        if (!agent.projects().some(p => p.id === project)) return { error: 'Progetto non trovato in T3.' }
        if (provider !== undefined && !agent.providers().some(p => p.id === provider)) {
          return { error: 'Provider non più disponibile in T3. Torna al menu e scegline un altro.' }
        }
      } else {
        if (!agent.exists(chat)) return { error: 'Chat non trovata in T3.' }
        if ((await show(chat)).state !== 'reply') return { error: 'La chat è occupata. Attendi la risposta.' }
      }
      // Ricontrolla: la stessa richiesta può arrivare due volte durante l'attesa.
      if (used === ticket) {
        ticket = randomUUID()
        last = { ...request, sent: deliver(request) }
      } else if (!same(request, last)) return expired
    }
    let sent
    try { sent = await last.sent } catch (error) {
      console.error(new Date().toISOString(), error.message)
      if (error.uncertain) return { error: 'Invio incerto. Controlla in T3 prima di ripetere.' }
      // Nulla è partito: lo stesso biglietto può riprovare.
      if (last?.ticket === used) {
        ticket = used
        last = undefined
      }
      return { error: 'Invio non riuscito. Apri T3 sul Mac e riprova.' }
    }
    return show(sent)
  }

  return async function handle(request) {
    try {
      if (request?.method === 'menu') {
        const projects = agent.projects().map(({ id, title }) => ({ id, title: projectTitle(title) }))
        const providers = agent.providers()
        return {
          state: 'menu', ticket, voice: !!voice, projects, provider: agent.preferred(providers),
          providers: providers.map(({ id, title, info }) => ({ id, title: cut(title, 40), info: cut(info, 40) }))
        }
      }
      if (request?.method === 'chats') {
        const { chats, next } = agent.chats(request.after)
        return {
          state: 'chats', next,
          chats: chats.map(c => ({
            id: c.id, title: cut(c.title, 80),
            info: cut(projectTitle(c.project), 18) + ' · ' +
              (c.run === 'waiting' ? 'in attesa' : c.run ? 'al lavoro' : ago(c.updated))
          }))
        }
      }
      if (request?.method === 'show') {
        return agent.exists(request.chat) ? await show(request.chat) : { error: 'Chat non trovata in T3.' }
      }
      if (request?.method === 'ask') return await ask(request)
      if (request?.method === 'audio' && voice) return await voice(request)
      return { error: 'App da aggiornare. Esegui npm run installa sul Mac.' }
    } catch (error) {
      console.error(new Date().toISOString(), error.message)
      return { error: 'T3 non risponde. Aprilo sul Mac e riprova.' }
    }
  }
}
