import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const stateFile = join(homedir(), '.t3/userdata/statev2.sqlite')

export function cli(args, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile('t3', ['thread', ...args], { maxBuffer: 8 * 1024 * 1024, timeout: 10000 },
      (error, stdout, stderr) => {
        // Dopo un timeout T3 potrebbe aver ricevuto il messaggio comunque.
        if (error) return reject(Object.assign(new Error(stderr.trim() || error.message), { uncertain: error.killed }))
        try { resolve(JSON.parse(stdout)) } catch (e) { reject(Object.assign(e, { uncertain: true })) }
      })
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

// La CLI non elenca progetti né modello predefinito: li leggiamo, in sola
// lettura, dallo stato locale di T3. Ordine: ultimo progetto usato per primo.
function readState(file = stateFile) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const projects = db.prepare(`
      SELECT p.project_id AS id, p.title FROM projection_projects p
      LEFT JOIN orchestration_v2_projection_threads t ON t.project_id = p.project_id AND t.deleted_at IS NULL
      WHERE p.deleted_at IS NULL AND p.archived_at IS NULL
      GROUP BY p.project_id ORDER BY max(t.updated_at) DESC, p.title`).all()
    const last = db.prepare(`
      SELECT json_extract(payload_json, '$.modelSelection') AS model FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND json_extract(payload_json, '$.createdBy') = 'user'
        AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
      ORDER BY created_at DESC LIMIT 1`).get()
    return { projects: projects.map(p => ({ ...p })), model: last?.model ? JSON.parse(last.model) : null }
  } finally { db.close() }
}

export function t3(run = cli, state = readState) {
  return {
    projects: () => state().projects,
    show: id => run(['show', '--json', '--messages', '8', id]),
    // Il testo passa sempre da stdin, mai sulla riga di comando.
    send: (id, text) => run(['send', '--json', id, '-'], text),
    start(project, text) {
      const { model } = state()
      const args = ['start', '--json', '--generate-title']
      if (model) {
        args.push('--provider', model.instanceId, '--model', model.model)
        for (const { id, value } of model.options ?? []) args.push('--option', id + '=' + value)
      }
      return run([...args, project, '-'], text)
    }
  }
}
