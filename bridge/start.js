import { join } from 'node:path'
import { dir, loadKey, port } from './config.js'
import { watchServer } from './server.js'
import { session } from './session.js'
import { t3 } from './t3.js'
import { dictation, transcriber } from './voice.js'

// On all interfaces, so it survives a network change. Without the key
// every request is rejected.
const transcribe = transcriber()
const voice = transcribe && dictation(transcribe).handle
const server = watchServer(loadKey(), session(t3(), voice), { replayFile: join(dir, 'replay.sqlite') })
server.on('error', error => { console.error(error.message); process.exit(1) })
server.listen(port, '0.0.0.0', () => console.log(new Date().toISOString(), 'T3 Watch bridge running, dictation', voice ? 'automatic' : 'system'))
