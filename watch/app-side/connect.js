import { connectConfig, connectSetting } from '../shared/connect-config.js'
import { limit } from './client.js'

const version = '2026-07-28'
const running = ['preparing', 'queued', 'starting', 'running']
const ticket = () => 'watch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
const cut = (text, max) => Array.from(text).slice(0, max).join('')
const pairAgain = 'Autorizzazione T3 scaduta o revocata. Ricollega T3 Watch in Zepp.'
const unavailable = 'T3 Connect non risponde. Controlla T3 sul Mac e riprova.'

class ConnectError extends Error {}

export function toolRequest({ url, token }, name, args) {
  return {
    url, method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'Mcp-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': name
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name, arguments: args, _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientCapabilities': {},
        'io.modelcontextprotocol/clientInfo': { name: 'T3 Watch', version: '1' }
      }
    } })
  }
}

function parseResponse(body) {
  if (typeof body !== 'string') return body
  const text = body.trim()
  if (text.startsWith('{')) return JSON.parse(text)
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n')
    if (!data) continue
    const message = JSON.parse(data)
    if (message.id === 1) return message
  }
}

function statusOf(thread) {
  if (thread.waitingForInput || thread.status === 'waiting') return 'waiting'
  return running.includes(thread.status) ? 'running' : 'reply'
}

export function connectHandler(storage, send) {
  let providers = []
  let linkedAccount

  function handlerConfig() {
    const config = connectConfig(storage.getItem(connectSetting))
    if (!config) throw new ConnectError('Apri T3 Watch nelle impostazioni di Zepp e incolla il collegamento T3 Connect.')
    if (Date.now() >= config.expiresAt) throw new ConnectError(pairAgain)
    if (linkedAccount !== config.token) providers = []
    linkedAccount = config.token
    return config
  }

  return async request => {
    try {
      const config = handlerConfig()
      const call = async (name, args = {}) => {
        const { body, status, statusCode } = await send(toolRequest(config, name, args))
        if (status === 401 || statusCode === 401) throw new ConnectError(pairAgain)
        const response = parseResponse(body)
        if (response?.error === 'invalid_mcp_credential') throw new ConnectError(pairAgain)
        if (response?.result?.isError) throw new ConnectError('T3 ha rifiutato la richiesta. Controlla la chat e i permessi di T3 Watch in T3.')
        if (!response?.result?.structuredContent) throw new ConnectError(unavailable)
        return response.result.structuredContent
      }

      if (request.method === 'menu') {
        const [projects, capabilities] = await Promise.all([
          (async () => {
            const projects = []
            let cursor = 0
            while (cursor !== null) {
              const page = await call('t3_project_list', { limit: 100, cursor })
              projects.push(...page.projects)
              cursor = page.nextCursor ?? null
            }
            return projects
          })(),
          call('orchestrator_capabilities').catch(() => null)
        ])
        providers = (capabilities?.providers ?? []).filter(p => p.models?.length).map(p => ({
          id: p.providerInstanceId, title: cut(p.displayName || p.providerInstanceId, 40),
          model: p.models[0].id, info: cut(p.models[0].label || p.models[0].id, 40)
        }))
        return { state: 'menu', ticket: ticket(), voice: false,
          projects: projects.filter(p => !p.archivedAt && !p.deletedAt)
            .map(p => ({ id: p.id, title: cut(p.title === 'No project' ? 'Senza progetto' : p.title, 40) })),
          providers, provider: providers.find(p => p.id === storage.getItem('connect-provider'))?.id ?? providers[0]?.id }
      }

      if (request.method === 'chats') {
        const { threads, nextCursor } = await call('t3_thread_list', {
          allProjects: true, includeSubagents: false, limit: 10, cursor: request.after ?? 0
        })
        return { state: 'chats', next: nextCursor, chats: threads.map(t => ({
          id: t.threadId, title: cut(t.title, 80),
          info: statusOf(t) === 'waiting' ? 'in attesa' : statusOf(t) === 'running' ? 'al lavoro' : cut(t.providerInstanceId ?? 'T3', 24)
        })) }
      }

      if (request.method === 'show') {
        const { thread, items } = await call('t3_thread_read', {
          threadId: request.chat, view: 'messages', limit: 8, runLimit: 1, maxCharsPerItem: 3500
        })
        if (thread.threadId !== request.chat) throw new ConnectError('Chat non trovata in T3.')
        const state = statusOf(thread)
        const base = { state, chat: request.chat, title: cut(thread.title, 80), ticket: ticket(), voice: false }
        if (state === 'running') return base
        if (state === 'waiting') return { ...base, text: 'L’agente chiede una conferma. Rispondi da T3 sul telefono o sul Mac.' }
        const messages = items.slice().reverse()
        const reply = messages.find(m => m.type === 'assistant_message' && !m.subagentId &&
          m.runId === thread.latestRunId && m.text?.trim())
        const prompt = messages.find(m => m.type === 'user_message' && m.text?.trim())
        const text = reply ? cut(reply.text.trim(), 3500) + (reply.textTruncated ? '\n… Continua in T3 Code.' : '')
          : 'Nessuna risposta.' + (prompt ? '\nUltimo messaggio: ' + cut(prompt.text.trim(), 300) : '')
        return { ...base, text }
      }

      if (request.method === 'ask') {
        const message = typeof request.text === 'string' ? request.text.trim() : ''
        if (!message || message.length > 3000) return { error: 'Usa da 1 a 3000 caratteri.' }
        if (!request.project === !request.chat || !/^watch-[a-z0-9]+-[a-z0-9]+$/.test(request.ticket)) {
          return { error: 'Sessione scaduta. Torna al menu e riprova.' }
        }
        const clientRequestId = request.ticket
        const provider = providers.find(p => p.id === request.provider)
        const result = await (request.project ? call('t3_thread_launch', {
          projectId: request.project, title: cut(message, 70), generateTitle: true, message, clientRequestId,
          ...(provider ? { modelSelection: { instanceId: provider.id, model: provider.model } } : {})
        }) : call('t3_thread_send', { threadId: request.chat, message, mode: 'queue', clientRequestId }))
        if (!result.threadId || (request.chat && result.threadId !== request.chat)) throw new ConnectError('Chat non trovata in T3.')
        if (provider) storage.setItem('connect-provider', provider.id)
        return { state: 'running', chat: result.threadId, title: cut(message, 70), voice: false }
      }
      return { error: 'Funzione non disponibile con T3 Connect.' }
    } catch (error) {
      return { error: error instanceof ConnectError ? error.message : unavailable }
    }
  }
}

export function connectExchange(handle, request) {
  return limit(handle(request), 12500).catch(() => ({ error: 'T3 Connect non risponde. Riprova.' }))
}
