import type { Env } from './env'

/** Constant-time string comparison so the token can't be guessed byte by byte from timing. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

export type AuthResult = { ok: true } | { ok: false; reason: 'no_token_configured' | 'missing' | 'invalid' | 'expired' }

/** Demo-only bearer token with an expiry. Not user identity: the service holds no accounts. */
export function checkDemoToken(req: Request, env: Env, now: Date = new Date()): AuthResult {
  const expected = env.DEMO_TOKEN ?? ''
  if (expected.length < 16) return { ok: false, reason: 'no_token_configured' }
  const header = req.headers.get('Authorization') ?? ''
  const m = /^Bearer\s+(\S+)$/i.exec(header)
  if (!m || !m[1]) return { ok: false, reason: 'missing' }
  if (!safeEqual(m[1], expected)) return { ok: false, reason: 'invalid' }
  const exp = env.DEMO_TOKEN_EXPIRES_AT ? Date.parse(env.DEMO_TOKEN_EXPIRES_AT) : NaN
  if (Number.isNaN(exp) || now.getTime() > exp) return { ok: false, reason: 'expired' }
  return { ok: true }
}
