import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildTranscriber } from './voice.js'

// Starts the bridge at login and restarts it if it stops.
const label = 'local.t3-watch'
const file = join(homedir(), 'Library/LaunchAgents', label + '.plist')
const log = join(homedir(), 'Library/Logs/t3-watch.log')
const domain = 'gui/' + process.getuid()
const xml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const path = [join(homedir(), '.local/bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(':')

const off = process.argv[2] === 'off'
const language = off || buildTranscriber()
// A language other than the Mac's: T3_WATCH_LANG=en-US npm run enable
const chosen = process.env.T3_WATCH_LANG

const launchctl = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'pipe' })
try { launchctl('bootout', domain + '/' + label) } catch {}

if (off) {
  rmSync(file, { force: true })
  console.log('Bridge disabled.')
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
  // bootout is asynchronous: launchd may refuse the new start for a moment.
  for (let attempt = 0; ; attempt++) {
    try { launchctl('bootstrap', domain, file); break } catch (error) {
      if (attempt === 10) throw error
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  console.log('Bridge enabled. It starts by itself at every Mac login.')
  console.log(language ? 'Automatic dictation ready (' + language + ').'
    : 'Automatic dictation unavailable: it needs macOS 26 and the Swift tools (xcode-select --install). The system voice is still available.')
}
