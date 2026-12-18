import { randomUUID } from 'node:crypto'

function cut(text, max, end = '…') {
  const chars = Array.from(text)
  return chars.length <= max ? text : chars.slice(0, max).join('') + end
}

function ago(time) {
  const minutes = Math.floor((Date.now() - Date.parse(time)) / 60000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + ' min ago'
  return minutes < 1440 ? Math.floor(minutes / 60) + ' h ago' : Math.floor(minutes / 1440) + ' d ago'
}

const projectTitle = title => cut(title, 40)
const outcomes = { failed: 'failed', interrupted: 'interrupted', cancelled: 'cancelled' }
const same = (a, b) => ['ticket', 'text', 'project', 'chat', 'provider'].every(key => a?.[key] === b?.[key])

// Chat state lives in T3 and the watch always says which chat to use. The
// ticket is good for one send: repeating a lost request does not duplicate it.
// voice is the Mac's dictation: if missing, the watch uses the system voice.
export function session(agent, voice) {
  let ticket = randomUUID()
  let last

  async function show(chat) {
    const { thread, messages } = await agent.show(chat)
    const base = { chat, title: cut(thread.title, 80), ticket, voice: !!voice }
    if (thread.pendingRequestCount || thread.status === 'waiting') {
      return { ...base, state: 'waiting', text: 'The agent is asking for confirmation. Reply from T3 on your phone or Mac.' }
    }
    if (['preparing', 'queued', 'starting', 'running'].includes(thread.status)) return { ...base, state: 'running' }
    // Imported chats have no runs: there runId is empty on both sides.
    const run = thread.latestRunId ?? null
    const reply = messages.findLast(m => m.role === 'assistant' && (m.runId ?? null) === run && m.text?.trim())
    if (reply) return { ...base, state: 'reply', text: cut(reply.text.trim(), 3500, '\n… Continue in T3 Code.') }
    const prompt = messages.findLast(m => m.role === 'user')?.text?.trim()
    const outcome = outcomes[thread.status]
    return {
      ...base, state: 'reply',
      text: 'No reply' + (outcome ? ' (' + outcome + ')' : '') + '.' +
        (prompt ? '\nLast message: ' + cut(prompt, 300) : '')
    }
  }

  async function deliver({ text, project, chat, provider }) {
    if (project) return (await agent.start(project, text, provider)).threadId
    await agent.send(chat, text)
    return chat
  }

  async function ask({ ticket: used, text, project, chat, provider }) {
    text = typeof text === 'string' ? text.trim() : ''
    if (!text || text.length > 3000) return { error: 'Use 1 to 3000 characters.' }
    if (!project === !chat) return { error: 'Choose a chat or a project.' }
    const request = { ticket: used, text, project, chat, provider }
    if (!same(request, last)) {
      const expired = { error: 'Session expired. Go back to the menu and try again.' }
      if (used !== ticket) return expired
      if (project) {
        if (!agent.projects().some(p => p.id === project)) return { error: 'Project not found in T3.' }
        if (provider !== undefined && !agent.providers().some(p => p.id === provider)) {
          return { error: 'Provider no longer available in T3. Go back to the menu and choose another.' }
        }
      } else {
        if (!agent.exists(chat)) return { error: 'Chat not found in T3.' }
        if ((await show(chat)).state !== 'reply') return { error: 'The chat is busy. Wait for the reply.' }
      }
      // Check again: the same request can arrive twice while waiting.
      if (used === ticket) {
        ticket = randomUUID()
        last = { ...request, sent: deliver(request) }
      } else if (!same(request, last)) return expired
    }
    let sent
    try { sent = await last.sent } catch (error) {
      console.error(new Date().toISOString(), error.message)
      if (error.uncertain) return { error: 'Send uncertain. Check in T3 before repeating.' }
      // Nothing was sent: the same ticket can retry.
      if (last?.ticket === used) {
        ticket = used
        last = undefined
      }
      return { error: 'Send failed. Open T3 on the Mac and try again.' }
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
              (c.run === 'waiting' ? 'waiting' : c.run ? 'working' : ago(c.updated))
          }))
        }
      }
      if (request?.method === 'show') {
        return agent.exists(request.chat) ? await show(request.chat) : { error: 'Chat not found in T3.' }
      }
      if (request?.method === 'ask') return await ask(request)
      if (request?.method === 'audio' && voice) return await voice(request)
      return { error: 'App needs updating. Run npm run setup on the Mac.' }
    } catch (error) {
      console.error(new Date().toISOString(), error.message)
      return { error: 'T3 is not responding. Open it on the Mac and try again.' }
    }
  }
}
