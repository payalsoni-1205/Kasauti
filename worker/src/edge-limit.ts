/**
 * C7.2 — Cloudflare Rate Limiting bindings in front of every PAID provider call (Sarvam STT, Sarvam TTS, Lyzr).
 *
 * What this is and is not (https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/):
 * - Counters are kept per Cloudflare LOCATION and are eventually consistent. It is NOT a strict global quota and
 *   NOT a spending cap. It stops one phone or one script hammering a paid provider from one place.
 * - Keys use the client IP from CF-Connecting-IP (set by Cloudflare's edge, not chosen by the caller) plus one
 *   per-route key shared by everyone in that location. Caller-chosen ids (Idempotency-Key, consentId, tokens) are
 *   never part of a key, so rotating them does not reset a limit.
 * - Fail closed: binding missing, misconfigured, or throwing → the paid call is NOT made.
 * The per-instance limiters (RateLimiter, ShadowBudget, TTS hourly budget) stay as defence in depth.
 */
export type EdgeVerdict = 'ok' | 'limited' | 'unavailable'

/** A limiter that has not answered by then counts as broken (the paid call is refused). */
export const EDGE_LIMIT_TIMEOUT_MS = 2000

export async function edgeOne(binding: unknown, key: string, timeoutMs = EDGE_LIMIT_TIMEOUT_MS): Promise<EdgeVerdict> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Everything that touches the binding is inside try: a throwing getter or proxy is 'unavailable', not a crash.
    const b = binding as { limit?: unknown } | null | undefined
    const fn = b ? b.limit : undefined
    if (typeof fn !== 'function') return 'unavailable'
    const call = Promise.resolve((fn as (o: { key: string }) => unknown).call(b, { key }))
    call.catch(() => {})
    const late = new Promise<'late'>((res) => { timer = setTimeout(() => res('late'), timeoutMs) })
    const r = (await Promise.race([call, late])) as { success?: unknown } | 'late' | null | undefined
    if (r === 'late' || !r || typeof r !== 'object') return 'unavailable'
    const success = r.success
    if (success === true) return 'ok'
    if (success === false) return 'limited'
    return 'unavailable'
  } catch {
    return 'unavailable'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Per-client limit first, then the per-location route limit. Stops at the first refusal. */
export async function edgeLimit(perClient: unknown, all: unknown, route: 'stt' | 'tts', client: string): Promise<EdgeVerdict> {
  const a = await edgeOne(perClient, `${route}:ip:${client}`)
  if (a !== 'ok') return a
  return edgeOne(all, `${route}:all`)
}
