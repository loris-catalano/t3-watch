export const connectSetting = 't3-connect'

export function connectConfig(value) {
  try {
    const config = JSON.parse(value)
    if (/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/mcp$/i.test(config?.url) &&
        typeof config.token === 'string' && /^[A-Za-z0-9._~+\/=-]+$/.test(config.token) &&
        Number.isSafeInteger(config.expiresAt)) return config
  } catch {}
}
