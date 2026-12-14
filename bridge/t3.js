import { execFile } from 'node:child_process'

export function cli(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('t3', ['thread', ...args], {
      maxBuffer: 8 * 1024 * 1024, timeout: input === undefined ? 8000 : 3600000
    }, (error, stdout) => {
      if (error && error.code !== 2) return reject(error)
      try {
        const value = JSON.parse(stdout)
        if (error && value.status !== 'waiting') return reject(error)
        resolve(value)
      } catch (e) { reject(e) }
    })
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

export function t3Agent(id, run = cli) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw new Error('ID non valido')
  return {
    async inspect() {
      const { thread } = await run(['show', '--json', '--messages', '0', id])
      if (thread.threadId !== id || thread.archived) throw new Error('Thread non disponibile')
      return thread
    },
    async resume(runId) {
      const { thread, messages } = await run(['show', '--json', '--messages', '8', id])
      if (thread.threadId !== id || thread.latestRunId !== runId) return { status: 'changed' }
      if (thread.pendingRequestCount || thread.status === 'waiting') return { status: 'waiting' }
      if (thread.status === 'running') return { status: 'running' }
      const last = messages.findLast(item => item.runId === runId && item.role === 'assistant')
      return { status: thread.status, reply: last?.text }
    },
    async send(text) {
      // Mai interpolare dettatura o testo in una riga di comando.
      const result = await run(['send', '--wait', '--json', id, '-'], text)
      if (result.threadId !== id) throw new Error('Thread inatteso')
      return result
    }
  }
}

export const demoAgent = {
  inspect: async () => ({ title: 'Prova locale', status: 'idle' }),
  async send(text) {
    await new Promise(resolve => setTimeout(resolve, 1200))
    return { status: 'completed', reply: 'Il Mac ha ricevuto «' + text + '». Prova riuscita. Nessun messaggio inviato a T3.' }
  }
}
