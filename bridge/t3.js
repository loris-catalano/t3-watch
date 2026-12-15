import { execFile } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dir } from './config.js'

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

function json(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch {}
}

// La CLI non elenca progetti, chat di tutti i progetti, provider né modello
// predefinito: li leggiamo, in sola lettura, dallo stato locale di T3.
// choice ricorda l'ultimo provider scelto dall'orologio.
export function t3(run = cli, home = join(homedir(), '.t3'), choice = join(dir, 'provider')) {
  function query(sql, ...params) {
    const db = new DatabaseSync(join(home, 'userdata/statev2.sqlite'), { readOnly: true })
    try { return db.prepare(sql).all(...params).map(row => ({ ...row })) } finally { db.close() }
  }

  // Per ogni provider l'ultimo modello usato da te in T3, dal più recente.
  const used = () => query(`
    SELECT json_extract(payload_json, '$.modelSelection') AS model, max(created_at) AS at
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL AND json_extract(payload_json, '$.createdBy') = 'user'
      AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
    GROUP BY json_extract(payload_json, '$.modelSelection.instanceId') ORDER BY at DESC`)
    .filter(row => row.model).map(row => JSON.parse(row.model))

  // T3 tiene un file per provider con stato e modelli. Contano solo quelli attivi
  // e con l'accesso fatto; un profilo aggiunto e poi tolto può lasciare il suo file.
  function providers() {
    let files = []
    try { files = readdirSync(join(home, 'caches')).filter(name => name.endsWith('.json')) } catch {}
    const added = json(join(home, 'userdata/settings.json'))?.providerInstances ?? {}
    const recent = used()
    const rank = id => (recent.findIndex(m => m.instanceId === id) + 1) || Infinity
    return files.map(name => json(join(home, 'caches', name)))
      .filter(p => p?.instanceId && p.enabled && p.installed && p.auth?.status !== 'unauthenticated' &&
        p.models?.length && (p.instanceId === p.driver || added[p.instanceId]))
      .map(({ instanceId, displayName, models }) => {
        const model = recent.find(m => m.instanceId === instanceId) ??
          { instanceId, model: (models.find(m => m.isDefault) ?? models[0]).slug }
        return {
          id: instanceId, title: displayName || instanceId, model,
          info: models.find(m => m.slug === model.model)?.name || model.model
        }
      })
      .sort((a, b) => rank(a.id) === rank(b.id) ? a.title.localeCompare(b.title) : rank(a.id) - rank(b.id))
  }

  // Quello scelto dall'orologio. Senza una scelta, l'ultimo usato in T3.
  function preferred(list) {
    let saved
    try { saved = readFileSync(choice, 'utf8').trim() } catch {}
    return (list.find(p => p.id === saved) ?? list[0])?.id
  }

  return {
    providers,
    preferred,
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
    async start(project, text, provider) {
      const list = providers()
      const before = preferred(list)
      const model = list.find(p => p.id === (provider ?? before))?.model ?? used()[0]
      const args = ['start', '--json', '--generate-title']
      if (model) {
        args.push('--provider', model.instanceId, '--model', model.model)
        for (const { id, value } of model.options ?? []) args.push('--option', id + '=' + value)
      }
      const thread = await run([...args, project, '-'], text)
      // La chat è già partita: se la scelta non si salva, non è un errore d'invio.
      if (provider && provider !== before) {
        try { writeFileSync(choice, provider) } catch (error) { console.error(new Date().toISOString(), error.message) }
      }
      return thread
    }
  }
}
