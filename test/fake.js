import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { t3 } from '../bridge/t3.js'

const model = { instanceId: 'claudeAgent', model: 'm1', options: [{ id: 'effort', value: 'medium' }] }
const dir = mkdtempSync(join(tmpdir(), 't3w-db-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
let files = 0

// T3 finto: un vero database con le sole colonne usate, e una CLI che registra
// i comandi e risponde come quella vera.
export function fakeT3() {
  const file = join(dir, files++ + '.sqlite')
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE projection_projects (project_id, title, deleted_at, archived_at);
    INSERT INTO projection_projects VALUES ('p1', 'brain', NULL, NULL), ('p2', 'No project', NULL, NULL);
    CREATE TABLE orchestration_v2_projection_threads (thread_id PRIMARY KEY, project_id, title, created_at, updated_at,
      archived_at, deleted_at, payload_json);
    CREATE TABLE orchestration_v2_projection_runs (thread_id, status)`)
  const threads = new Map()
  const calls = []
  let clock = Date.parse('2026-01-01')
  const agent = t3(async (args, input) => {
    calls.push({ args, input })
    if (fake.fail) throw fake.fail
    if (args[0] === 'start') {
      const id = 'mcp:' + threads.size
      fake.add(id, { title: input.slice(0, 20), status: 'running' })
      return { threadId: id }
    }
    const chat = threads.get(args[0] === 'show' ? args.at(-1) : args.at(-2))
    if (args[0] === 'send') {
      chat.status = 'running'
      chat.run = (chat.run ?? 0) + 1
      return {}
    }
    return { thread: { title: chat.title, status: chat.status, latestRunId: chat.run }, messages: chat.messages }
  }, file)
  const fake = {
    agent, calls, threads, db,
    count: name => calls.filter(c => c.args[0] === name).length,
    add(id, { title = 'Chat ' + id, status = 'completed', run = 1, messages = [], lineage = {}, project = 'p1', deleted = null, archived = null } = {}) {
      threads.set(id, { title, status, run, messages })
      const now = new Date(clock += 1000).toISOString()
      db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, project, title, now, now, archived, deleted,
        JSON.stringify({ createdBy: 'user', modelSelection: model, lineage: { parentThreadId: null, ...lineage } }))
    },
    touch(id) {
      db.prepare('UPDATE orchestration_v2_projection_threads SET updated_at = ? WHERE thread_id = ?')
        .run(new Date(clock += 1000).toISOString(), id)
    },
    reply(id, text) {
      const chat = threads.get(id)
      chat.status = 'completed'
      chat.messages.push({ role: 'assistant', runId: chat.run, text })
    }
  }
  return fake
}
