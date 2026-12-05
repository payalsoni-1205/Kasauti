import type { Env } from './env'
import { checkDemoToken } from './auth'
import { inspectAudio } from './audio'
import { IdempotencyStore, RateLimiter, ULID_RE, readCapped, sha256Hex } from './guards'
import {
  MAX_AUDIO_BYTES, MAX_BODY_BYTES, MAX_DURATION_MS, MAX_META_BYTES, MIN_DURATION_MS, VERSION,
  allowedOrigins, corsHeaders, errorBody, fail, json, statusOf, type ErrorCode,
} from './http'
import { GOLD_KEYTERMS, transcribe, type SttErr } from './sarvam'

export const LANGUAGES = ['hi-IN', 'en-IN'] as const
export type Lang = (typeof LANGUAGES)[number]
const TYPE_INSTEAD = 'Please type the values instead.'

/** Fail closed: only the exact string "true" turns extraction on. */
export function extractionEnabled(env: Env): boolean {
  return env.EXTRACTION_ENABLED === 'true'
}

export interface Meta {
  lang: Lang
  consentId: string
  docRev: number
  clientVersion: string
}

export function parseMeta(raw: string): Meta | string {
  let m: unknown
  try {
    m = JSON.parse(raw)
  } catch {
    return 'meta is not valid JSON'
  }
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return 'meta must be an object'
  const o = m as Record<string, unknown>
  const allowed = new Set(['lang', 'consentId', 'docRev', 'clientVersion'])
  const extra = Object.keys(o).filter((k) => !allowed.has(k))
  if (extra.length) return `unknown meta field(s): ${extra.join(', ')}`
  if (!(LANGUAGES as readonly unknown[]).includes(o.lang)) return `lang must be one of ${LANGUAGES.join(', ')}`
  if (typeof o.consentId !== 'string' || !ULID_RE.test(o.consentId)) return 'consentId must be a ULID (the consent the family gave for this recording)'
  if (typeof o.docRev !== 'number' || !Number.isSafeInteger(o.docRev) || o.docRev < 0) return 'docRev must be a non-negative integer'
  if (typeof o.clientVersion !== 'string' || !/^[0-9A-Za-z.+-]{1,32}$/.test(o.clientVersion)) return 'clientVersion must be a short version string'
  return { lang: o.lang as Lang, consentId: o.consentId, docRev: o.docRev, clientVersion: o.clientVersion }
}

function sttFailure(e: SttErr): { code: ErrorCode; message: string; retryAfterS?: number } {
  switch (e.code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return { code: 'provider_not_configured', message: `Voice service is not set up. ${TYPE_INSTEAD}` }
    case 'PROVIDER_RATE_LIMITED':
      return { code: 'rate_limited', message: 'Voice service is busy. Try again in a minute, or type.', retryAfterS: 60 }
    case 'AUDIO_REJECTED':
      return { code: 'audio_rejected', message: 'Could not read this recording. Record again or type.' }
    case 'NO_SPEECH':
      return { code: 'no_speech', message: 'No clear speech heard. Record again closer to the phone, or type.' }
    case 'PROVIDER_UNAVAILABLE':
      return e.status === null
        ? { code: 'timeout', message: `Voice service did not answer. ${TYPE_INSTEAD}` }
        : { code: 'provider_error', message: `Voice service failed. ${TYPE_INSTEAD}` }
    case 'PROVIDER_AUTH':
    case 'PROVIDER_BAD_RESPONSE':
      return { code: 'provider_error', message: `Voice service failed. ${TYPE_INSTEAD}` }
  }
}

/** Answers worth replaying for the same Idempotency-Key (final outcomes). Retryable failures are not kept. */
const KEEP_FOR_REPLAY = new Set<ErrorCode>(['no_speech', 'audio_rejected'])

export interface Deps {
  fetchImpl?: typeof fetch
  limiter?: RateLimiter
  idem?: IdempotencyStore
  newId?: () => string
}

export function makeHandler(deps: Deps = {}): ExportedHandler<Env> {
  const limiter = deps.limiter ?? new RateLimiter()
  const idem = deps.idem ?? new IdempotencyStore()
  const newId = deps.newId ?? (() => crypto.randomUUID())

  async function extract(req: Request, env: Env, rid: string): Promise<Response> {
    const f = (code: ErrorCode, message: string, retryAfterS?: number) => fail(req, env, rid, code, message, retryAfterS)

    // 1. Kill switch: nothing is read and no provider is called when off.
    if (!extractionEnabled(env)) return f('extraction_disabled', `Voice extraction is switched off. ${TYPE_INSTEAD}`, 300)
    // 2. Browser origin (requests with no Origin header, e.g. curl, still need the token below).
    const origin = req.headers.get('Origin')
    if (origin !== null && !allowedOrigins(env).includes(origin)) return f('origin_not_allowed', 'This website may not use the voice service.')
    // 3. Demo token: the real access control.
    const auth = checkDemoToken(req, env)
    if (!auth.ok) return f('bad_token', `Demo token ${auth.reason.replace(/_/g, ' ')}.`)
    // 4. Rate limit, before any body is read.
    const client = req.headers.get('CF-Connecting-IP') ?? 'unknown'
    const wait = limiter.take(client)
    if (wait > 0) return f('rate_limited', 'Too many recordings at once. Wait a moment, or type.', wait)
    // 5. Idempotency key, scoped to the client so one phone's key can never reach another phone's answer.
    const rawKey = req.headers.get('Idempotency-Key') ?? ''
    if (!ULID_RE.test(rawKey)) return f('missing_idempotency_key', 'Idempotency-Key header (ULID) is required.')
    const key = `${client}|${rawKey}`
    const prior = idem.get(key)
    if (prior?.state === 'in_flight') return f('duplicate_in_flight', 'This recording is already being processed.')
    // 6. Body: multipart, read with a hard byte cap (also when Content-Length is missing or false).
    const ctype = req.headers.get('Content-Type') ?? ''
    if (!/^multipart\/form-data;\s*boundary=/i.test(ctype)) return f('invalid_body', 'Send multipart/form-data with parts "audio" and "meta".')
    const declared = Number(req.headers.get('Content-Length') ?? 'NaN')
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return f('too_large', 'Recording too large. Keep it under 25 seconds.')
    const body = await readCapped(req, MAX_BODY_BYTES)
    if (!body.ok) return f('too_large', 'Recording too large. Keep it under 25 seconds.')
    let form: FormData
    try {
      form = await new Response(body.bytes, { headers: { 'Content-Type': ctype } }).formData()
    } catch {
      return f('invalid_body', 'Could not read the upload.')
    }
    const metaPart = form.get('meta')
    const audioPart = form.get('audio')
    if (metaPart === null || audioPart === null) return f('invalid_body', 'Parts "audio" and "meta" are both required.')
    if (form.getAll('audio').length > 1 || form.getAll('meta').length > 1) return f('invalid_body', 'Send exactly one "audio" and one "meta" part.')
    // 7. Meta.
    const metaText = typeof metaPart === 'string' ? metaPart : await metaPart.text()
    if (metaText.length > MAX_META_BYTES) return f('invalid_meta', 'meta too large.')
    const meta = parseMeta(metaText)
    if (typeof meta === 'string') return f('invalid_meta', meta)
    // 8. Audio: real bytes decide the format and duration, not the label.
    if (typeof audioPart === 'string') return f('invalid_body', '"audio" must be a file part.')
    const audio = new Uint8Array(await audioPart.arrayBuffer())
    if (audio.byteLength === 0) return f('invalid_body', 'No audio received.')
    if (audio.byteLength > MAX_AUDIO_BYTES) return f('too_large', 'Recording too large. Keep it under 25 seconds.')
    const info = inspectAudio(audio)
    if (!info.ok) {
      return info.reason === 'unreadable'
        ? f('audio_rejected', 'Could not read this recording. Record again or type.')
        : f('bad_codec', 'Unsupported audio. The app records WebM/Opus.')
    }
    const labelled = (audioPart.type || '').split(';')[0]!.trim().toLowerCase()
    if (labelled && labelled !== info.mime && !(info.kind === 'wav' && labelled === 'audio/x-wav')) {
      return f('bad_codec', `Audio is labelled ${labelled} but is actually ${info.mime}.`)
    }
    if (info.durationMs > MAX_DURATION_MS) return f('too_long', 'Recording longer than 30 seconds. Record a shorter one, or type.')
    if (info.durationMs < MIN_DURATION_MS) return f('too_short', 'Recording too short. Hold the button while you speak.')
    if (info.silent === true) return f('no_speech', 'No speech heard. Record again closer to the phone, or type.')
    // 9. Idempotency: same key + same audio + same meta replays; anything else under that key is refused.
    const audioHash = await sha256Hex(new Uint8Array([...audio, 0, ...new TextEncoder().encode(JSON.stringify(meta))]))
    if (prior?.state === 'done') {
      if (prior.audioHash !== audioHash) return f('idempotency_key_reused', 'This Idempotency-Key was used for a different recording or details.')
      limiter.refund(client) // a replay costs no provider call, so it does not use up the rate limit
      return new Response(prior.response.body, {
        status: prior.response.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Request-Id': rid, 'Idempotent-Replay': 'true', ...corsHeaders(req, env) },
      })
    }
    if (!idem.begin(key)) return f('duplicate_in_flight', 'This recording is already being processed.')
    // 10. Speech to text. Audio is never kept. The JSON answer (transcript) is held in memory for up to 60 s
    //     so a retry gets the same answer; nothing is written to disk or a database. Sarvam's retention is not verified.
    let status = 200
    let payload: unknown
    let keep = true
    try {
      const stt = await transcribe(audio, {
        apiKey: env.SARVAM_API_KEY,
        mime: info.mime,
        languageCode: meta.lang,
        keyterms: env.STT_KEYTERMS === 'true' ? GOLD_KEYTERMS : undefined,
        fetchImpl: deps.fetchImpl,
      })
      if (stt.ok) {
        payload = { ok: true, requestId: rid, docRev: meta.docRev, transcript: stt.transcript, languageCode: stt.languageCode, durationMs: info.durationMs, drafts: [], warnings: [] }
      } else {
        const e = sttFailure(stt)
        status = statusOf(e.code)
        keep = KEEP_FOR_REPLAY.has(e.code)
        payload = { ...errorBody(rid, e.code, e.message, e.retryAfterS), docRev: meta.docRev }
      }
    } catch (e) {
      idem.finish(key, audioHash, { status: 500, body: '' }, false)
      throw e
    }
    const text = JSON.stringify(payload)
    idem.finish(key, audioHash, { status, body: text }, keep)
    const retry = (payload as { retryAfterS?: number }).retryAfterS
    return new Response(text, {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Request-Id': rid, ...(retry ? { 'Retry-After': String(retry) } : {}), ...corsHeaders(req, env) },
    })
  }

  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const rid = newId()
      try {
        const url = new URL(req.url)
        if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) })
        switch (url.pathname) {
          case '/v1/health':
            if (req.method !== 'GET') return fail(req, env, rid, 'method_not_allowed', 'Use GET.', undefined, { Allow: 'GET' })
            return json(req, env, rid, {
              ok: true,
              service: 'kasauti-worker',
              version: VERSION,
              extraction: extractionEnabled(env) ? 'enabled' : 'disabled',
              sttConfigured: Boolean((env.SARVAM_API_KEY ?? '').trim()),
            })
          case '/v1/extract/audio':
            if (req.method !== 'POST') return fail(req, env, rid, 'method_not_allowed', 'Use POST.', undefined, { Allow: 'POST' })
            return await extract(req, env, rid)
          default:
            return fail(req, env, rid, 'not_found', 'No such route.')
        }
      } catch {
        // Never leak internals (stack traces, keys, provider bodies).
        return fail(req, env, rid, 'internal', `Something went wrong. ${TYPE_INSTEAD}`)
      }
    },
  }
}

export default makeHandler()
