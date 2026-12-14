import { t3 } from '../bridge/t3.js'

const model = { instanceId: 'claudeAgent', model: 'm1', options: [{ id: 'effort', value: 'medium' }] }

// T3 finto: registra i comandi e risponde come la CLI vera.
export function fakeT3() {
  const threads = new Map()
  const calls = []
  const agent = t3(async (args, input) => {
    calls.push({ args, input })
    if (fake.fail) throw fake.fail
    if (args[0] === 'start') {
      const id = 'mcp:' + threads.size
      threads.set(id, { title: input.slice(0, 20), status: 'running', run: 1, messages: [] })
      return { threadId: id }
    }
    const chat = threads.get(args[0] === 'show' ? args.at(-1) : args.at(-2))
    if (args[0] === 'send') {
      chat.status = 'running'
      chat.run++
      return {}
    }
    return { thread: { title: chat.title, status: chat.status, latestRunId: chat.run }, messages: chat.messages }
  }, () => ({ projects: [{ id: 'p1', title: 'brain' }, { id: 'p2', title: 'No project' }], model }))
  const fake = {
    agent, calls, threads,
    count: name => calls.filter(c => c.args[0] === name).length,
    reply(id, text) {
      const chat = threads.get(id)
      chat.status = 'completed'
      chat.messages.push({ role: 'assistant', runId: chat.run, text })
    }
  }
  return fake
}

export function memory(chat = null) {
  return { load: () => chat, save: value => { chat = value } }
}
