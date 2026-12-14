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

// Le stesse chat che T3 mostra nei suoi elenchi: niente subagenti, chat
// laterali e passi di workflow, che vivono dentro la chat da cui partono.
const listed = `t.deleted_at IS NULL AND t.archived_at IS NULL
  AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
  AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
  AND json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1`

// La CLI non elenca progetti, chat di tutti i progetti né modello predefinito:
// li leggiamo, in sola lettura, dallo stato locale di T3.
export function t3(run = cli, file = stateFile) {
  function query(sql, ...params) {
    const db = new DatabaseSync(file, { readOnly: true })
    try { return db.prepare(sql).all(...params).map(row => ({ ...row })) } finally { db.close() }
  }
  return {
    // Ordine: ultimo progetto usato per primo.
    projects: () => query(`
      SELECT p.project_id AS id, p.title FROM projection_projects p
      LEFT JOIN orchestration_v2_projection_threads t ON t.project_id = p.project_id AND t.deleted_at IS NULL
      WHERE p.deleted_at IS NULL AND p.archived_at IS NULL
      GROUP BY p.project_id ORDER BY max(t.updated_at) DESC, p.title`),
    // Dalla più recente, 10 alla volta. Si riparte dopo l'ultima chat mostrata,
    // non da un numero di riga: una chat aggiornata intanto non crea doppioni.
    chats(after = ['9', '']) {
      const rows = query(`
        SELECT t.thread_id AS id, t.title, t.updated_at AS updated, coalesce(p.title, '') AS project,
          (SELECT r.status FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id
            AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting') LIMIT 1) AS run
        FROM orchestration_v2_projection_threads t LEFT JOIN projection_projects p ON p.project_id = t.project_id
        WHERE ${listed} AND (t.updated_at, t.thread_id) < (?, ?)
        ORDER BY t.updated_at DESC, t.thread_id DESC LIMIT 11`, String(after[0]), String(after[1]))
      const chats = rows.slice(0, 10)
      return { chats, next: rows.length > 10 ? [chats[9].updated, chats[9].id] : undefined }
    },
    exists: id => typeof id === 'string' &&
      query(`SELECT 1 FROM orchestration_v2_projection_threads t WHERE t.thread_id = ? AND ${listed}`, id).length > 0,
    show: id => run(['show', '--json', '--messages', '8', id]),
    // Il testo passa sempre da stdin, mai sulla riga di comando.
    send: (id, text) => run(['send', '--json', id, '-'], text),
    start(project, text) {
      const [last] = query(`
        SELECT json_extract(payload_json, '$.modelSelection') AS model FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL AND json_extract(payload_json, '$.createdBy') = 'user'
          AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
        ORDER BY created_at DESC LIMIT 1`)
      const model = last?.model && JSON.parse(last.model)
      const args = ['start', '--json', '--generate-title']
      if (model) {
        args.push('--provider', model.instanceId, '--model', model.model)
        for (const { id, value } of model.options ?? []) args.push('--option', id + '=' + value)
      }
      return run([...args, project, '-'], text)
    }
  }
}
