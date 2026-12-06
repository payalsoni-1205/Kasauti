import type { Env } from './env'

export const VERSION = '0.2.0'
/** Design limits (RFC-001 / final baseline): WebM/Opus, ≤ 30 s, ≤ 256 KB. The app stops recording at 25 s. */
export const MAX_AUDIO_BYTES = 256 * 1024
export const MAX_META_BYTES = 2 * 1024
/** Whole multipart body: audio + meta + boundaries/headers. */
export const MAX_BODY_BYTES = MAX_AUDIO_BYTES + MAX_META_BYTES + 4 * 1024
export const MAX_DURATION_MS = 30_000
export const MIN_DURATION_MS = 500

export type ErrorCode =
  | 'not_found'
  | 'method_not_allowed'
  | 'extraction_disabled'
  | 'tts_disabled'
  | 'protection_unavailable'
  | 'origin_not_allowed'
  | 'bad_token'
  | 'rate_limited'
  | 'missing_idempotency_key'
  | 'duplicate_in_flight'
  | 'idempotency_key_reused'
  | 'invalid_body'
  | 'invalid_meta'
  | 'too_large'
  | 'bad_codec'
  | 'too_long'
  | 'too_short'
  | 'no_speech'
  | 'audio_rejected'
  | 'provider_not_configured'
  | 'provider_error'
  | 'timeout'
  | 'internal'

const STATUS: Record<ErrorCode, number> = {
  not_found: 404,
  method_not_allowed: 405,
  extraction_disabled: 503,
  tts_disabled: 503,
  protection_unavailable: 503,
  origin_not_allowed: 403,
  bad_token: 401,
  rate_limited: 429,
  missing_idempotency_key: 400,
  duplicate_in_flight: 409,
  idempotency_key_reused: 422,
  invalid_body: 400,
  invalid_meta: 400,
  too_large: 413,
  bad_codec: 415,
  too_long: 422,
  too_short: 422,
  no_speech: 422,
  audio_rejected: 422,
  provider_not_configured: 503,
  provider_error: 502,
  timeout: 504,
  internal: 500,
}
export const statusOf = (c: ErrorCode) => STATUS[c]

export function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}

/** CORS is a browser courtesy, not security: the demo token is what protects the service. */
export function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin')
  if (!origin || !allowedOrigins(env).includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
    'Access-Control-Expose-Headers': 'X-Request-Id, Retry-After, Idempotent-Replay',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

export function json(req: Request, env: Env, requestId: string, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId,
      ...corsHeaders(req, env),
      ...extra,
    },
  })
}

export function errorBody(requestId: string, code: ErrorCode, message: string, retryAfterS?: number) {
  return { ok: false, requestId, error: { code, message }, ...(retryAfterS ? { retryAfterS } : {}) }
}

export function fail(req: Request, env: Env, requestId: string, code: ErrorCode, message: string, retryAfterS?: number, extra: Record<string, string> = {}): Response {
  const headers = { ...extra, ...(retryAfterS ? { 'Retry-After': String(retryAfterS) } : {}) }
  return json(req, env, requestId, errorBody(requestId, code, message, retryAfterS), STATUS[code], headers)
}
