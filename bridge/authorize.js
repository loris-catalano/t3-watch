import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connectConfig } from '../watch/shared/connect-config.js'
import { toolRequest } from '../watch/app-side/connect.js'

const scopes = ['orchestration:read', 'orchestration:operate']
const redirect = 'http://127.0.0.1/callback'

async function json(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(6000) })
  if (!response.ok) throw new Error('T3 Code answered with HTTP ' + response.status + ' on ' + new URL(url).pathname + '.')
  return response.json()
}

const post = (url, body) => json(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
})

// Reads only the rules of the managed T3 connector. The cloudflared
// credential and the sessions of already connected clients are not needed.
async function runningEndpoint() {
  const { origin } = JSON.parse(readFileSync(join(homedir(), '.t3/userdata/server-runtime.json'), 'utf8'))
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error('Start T3 Code on this Mac.')
  const processes = execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })
  const urls = new Set()
  for (const match of processes.matchAll(/^\s*(\d+)\s+.*\/\.t3\/tools\/cloudflared\/.*\/cloudflared$/gm)) {
    try {
      const sockets = execFileSync('/usr/sbin/lsof', ['-nP', '-a', '-p', match[1], '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' })
      for (const socket of sockets.matchAll(/^n(127\.0\.0\.1:\d+)$/gm)) {
        const { config } = await json('http://' + socket[1] + '/config')
        for (const rule of config?.ingress ?? []) {
          if (rule.hostname && rule.service === origin) urls.add('https://' + rule.hostname + '/mcp')
        }
      }
    } catch {}
  }
  if (urls.size !== 1) throw new Error('T3 Connect tunnel not detected. Check Sharing and access in T3 Code.')
  return { origin, url: [...urls][0] }
}

async function authorize() {
  const { origin, url } = await runningEndpoint()
  const resource = origin + '/mcp'
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const { client_id: clientId } = await post(origin + '/oauth/mcp/register', {
    client_name: 'T3 Watch', redirect_uris: [redirect], grant_types: ['authorization_code'],
    response_types: ['code'], token_endpoint_auth_method: 'none'
  })

  // Equivalent to using a one-time code on the T3 consent page.
  // The code and the PKCE verifier stay on loopback.
  const pairing = JSON.parse(execFileSync('t3', [
    'auth', 'pairing', 'create', ...scopes.flatMap(scope => ['--scope', scope]),
    '--ttl', '2m', '--label', 'T3 Watch', '--json'
  ], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }))
  const pairingCode = pairing.code ?? pairing.token ?? pairing.credential
  if (!pairingCode) throw new Error('T3 Code did not issue the one-time code.')
  const approval = await post(origin + '/oauth/mcp/decision', {
    authorization: { response_type: 'code', client_id: clientId, redirect_uri: redirect, state, resource,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', scope: scopes.join(' ') },
    decision: { _tag: 'pairing-code', access: 'approval-required', code: pairingCode }
  })
  const callback = new URL(approval.redirectTo)
  const params = callback.searchParams
  if (callback.origin + callback.pathname !== redirect || params.get('state') !== state ||
      params.get('iss') !== origin || !params.get('code')) throw new Error('Invalid T3 Watch authorization.')

  const token = await json(origin + '/oauth/mcp/token', { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirect, resource,
    code: params.get('code'), code_verifier: verifier
  }) })
  const data = JSON.stringify({ url, token: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 })
  try {
    const config = connectConfig(data)
    if (!config || !scopes.every(scope => token.scope?.split(' ').includes(scope))) {
      throw new Error('T3 Code returned an invalid authorization.')
    }
    const { url: localUrl, ...options } = toolRequest({ ...config, url: resource }, 't3_project_list', { limit: 1 })
    const result = await json(localUrl, options)
    if (!Array.isArray(result.result?.structuredContent?.projects)) throw new Error('Reading projects over MCP failed.')
    execFileSync('/usr/bin/pbcopy', { input: data })
  } catch (error) {
    await fetch(origin + '/oauth/mcp/revoke', { method: 'POST', body: new URLSearchParams({ token: token.access_token }),
      signal: AbortSignal.timeout(3000) }).catch(() => {})
    throw error
  }
  console.log('T3 Watch link copied to the Mac clipboard. Paste it on your phone in Zepp → T3 Watch → Link T3 Connect.')
}

try {
  await authorize()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
