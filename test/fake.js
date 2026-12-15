import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { t3 } from '../bridge/t3.js'

const model = { instanceId: 'claudeAgent', model: 'm1', options: [{ id: 'effort', value: 'medium' }] }
const dir = mkdtempSync(join(tmpdir(), 't3w-home-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
let homes = 0

// T3 finto: un vero database con le sole colonne usate, e una CLI che registra
// i comandi e risponde come quella vera.
export function fakeT3() {
  const home = join(dir, String(homes++))
  const choice = join(home, 'provider')
  mkdirSync(join(home, 'userdata'), { recursive: true })
  mkdirSync(join(home, 'caches'))
  const db = new DatabaseSync(join(home, 'userdata/statev2.sqlite'))
  db.exec(`
    CREATE TABLE projection_projects (project_id, title, deleted_at, archived_at);
    INSERT INTO projection_projects VALUES ('p1', 'casa', NULL, NULL), ('p2', 'No project', NULL, NULL);
    CREATE TABLE orchestration_v2_projection_threads (thread_id PRIMARY KEY, project_id, title, created_at, updated_at,
      archived_at, deleted_at, payload_json);
    CREATE TABLE orchestration_v2_projection_runs (thread_id, status)`)
  const threads = new Map()
  const calls = []
  let clock = Date.parse('2026-01-01')
  const open = () => t3(async (args, input) => {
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
  }, home, choice)
  const agent = open()
  const fake = {
    agent, calls, threads, db, choice,
    // Un ponte riavviato sullo stesso Mac.
    open,
    // Come lo stato che T3 scrive per ogni provider.
    provider(instanceId, changes = {}) {
      writeFileSync(join(home, 'caches', instanceId + '.json'), JSON.stringify({
        instanceId, driver: instanceId, displayName: 'Nome ' + instanceId, enabled: true, installed: true,
        auth: { status: 'authenticated' }, models: [{ slug: 'base', name: 'Base' }, { slug: 'm1', name: 'Modello 1', isDefault: true }], ...changes
      }))
    },
    write: (name, text) => writeFileSync(join(home, name), text),
    count: name => calls.filter(c => c.args[0] === name).length,
    add(id, { title = 'Chat ' + id, status = 'completed', run = 1, messages = [], lineage = {}, project = 'p1', deleted = null, archived = null, selection = model, by = 'user' } = {}) {
      threads.set(id, { title, status, run, messages })
      const now = new Date(clock += 1000).toISOString()
      db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, project, title, now, now, archived, deleted,
        JSON.stringify({ createdBy: by, modelSelection: selection, lineage: { parentThreadId: null, ...lineage } }))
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
