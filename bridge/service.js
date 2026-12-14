import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildTranscriber } from './voice.js'

// Avvia il ponte all'accesso e lo riavvia se si ferma.
const label = 'local.t3-watch'
const file = join(homedir(), 'Library/LaunchAgents', label + '.plist')
const log = join(homedir(), 'Library/Logs/t3-watch.log')
const domain = 'gui/' + process.getuid()
const xml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const path = [join(homedir(), '.local/bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':')

const off = process.argv[2] === 'off'
const language = off || buildTranscriber()
// Lingua diversa da quella del Mac: T3_WATCH_LANG=en-US npm run attiva
const chosen = process.env.T3_WATCH_LANG

const launchctl = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'pipe' })
try { launchctl('bootout', domain + '/' + label) } catch {}

if (off) {
  rmSync(file, { force: true })
  console.log('Ponte disattivato.')
} else {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>
    <string>${xml(process.execPath)}</string><string>${xml(join(import.meta.dirname, 'start.js'))}</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path)}</string>${chosen ? `
    <key>T3_WATCH_LANG</key><string>${xml(chosen)}</string>` : ''}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`)
  // bootout è asincrono: launchd può rifiutare il nuovo avvio per un istante.
  for (let attempt = 0; ; attempt++) {
    try { launchctl('bootstrap', domain, file); break } catch (error) {
      if (attempt === 10) throw error
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  console.log('Ponte attivo. Parte da solo a ogni accesso al Mac.')
  console.log(language ? 'Dettatura automatica pronta (' + language + ').'
    : 'Dettatura automatica non disponibile: servono macOS 26 e gli strumenti Swift (xcode-select --install). Resta la voce di sistema.')
}
