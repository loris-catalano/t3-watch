import { spawn } from 'node:child_process'
import { globSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function cloudflaredPath() {
  const pattern = join(homedir(), '.t3', 'tools', 'cloudflared', '*', process.platform + '-' + process.arch, 'cloudflared')
  return globSync(pattern).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] || 'cloudflared'
}

// Un processo dedicato. Non riusa credenziali, porte o configurazione di T3 Connect.
export function quickTunnel(port, onReady, onStop, launch = spawn) {
  const child = launch(cloudflaredPath(), [
    'tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + port
  ], { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: process.env.PATH, HOME: homedir() } })
  let buffer = ''
  let ready = false
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    clearTimeout(deadline)
    child.kill()
    onStop()
  }
  const deadline = setTimeout(stop, 45000)
  child.once('error', stop)
  child.once('exit', stop)
  child.stderr.on('data', chunk => {
    if (ready || stopped) return
    buffer = (buffer + chunk.toString()).slice(-8192)
    const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/.exec(buffer)
    if (match) {
      ready = true
      clearTimeout(deadline)
      onReady(match[0])
    }
  })
  return stop
}
