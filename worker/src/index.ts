import type { Env } from './env'
import { checkDemoToken } from './auth'
import { inspectAudio } from './audio'
import { IdempotencyStore, RateLimiter, ULID_RE, readCapped, sha256Hex } from './guards'
import {
  MAX_AUDIO_BYTES, MAX_BODY_BYTES, MAX_DURATION_MS, MAX_META_BYTES, MIN_DURATION_MS, VERSION,
  allowedOrigins, corsHeaders, errorBody, fail, json, statusOf, type ErrorCode,
} from './http'
import { GOLD_KEYTERMS, transcribe, type SttErr } from './sarvam'
import { extractDrafts, type Extraction } from './extract'
import { lyzrShadow, shadowEnabled } from './extract/shadow'
import { synthesize, type TtsResult } from './tts/sarvam-tts'
import { edgeLimit, edgeOne, type EdgeVerdict } from './edge-limit'

/** Longest typed / corrected transcript accepted by /v1/extract/text (a 30 s recording is far shorter). */
export const MAX_TRANSCRIPT_CHARS = 1000
const MAX_TEXT_BODY_BYTES = 8 * 1024

/** Drafts part of a 200 answer. Rules only: Lyzr never changes what the family sees (C4.3 shadow mode). */
function draftPart(ex: Extraction) {
  return { drafts: ex.drafts, unused: ex.unused, asks: ex.asks, refused: ex.refused, mapper: ex.mapper, warnings: [] as string[] }
}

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
  // Never echo what the caller sent (field names can carry anything): static message only.
  if (extra.length) return 'meta has unsupported fields'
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
  /** Where shadow-mode metric lines go (default console.log). */
  log?: (line: string) => void
  shadowBudget?: ShadowBudget
  /** Tests only: shorter Sarvam deadline. */
  sttTimeoutMs?: number
  ttsLimiter?: RateLimiter
  ttsBudget?: ShadowBudget
  ttsCache?: TtsCache
  ttsTimeoutMs?: number
  /** Audio ingress limit that replays do NOT refund (parsing, inspection and hashing still cost CPU). */
  ingressLimiter?: RateLimiter
}

export const ttsEnabled = (env: Env) => env.TTS_ENABLED === 'true'
export const MAX_TTS_TEXT_CHARS = 300
const ttsMax = (env: Env) => {
  const n = Number(env.TTS_MAX_PER_HOUR ?? '60')
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 1000) : 60
}

/**
 * Read-aloud cache: the same sentence is said again for free (no Sarvam call, no credits) for 10 minutes.
 * At most 32 sentences, oldest dropped first. In memory only, per instance.
 */
export class TtsCache {
  private map = new Map<string, { at: number; wav: Uint8Array }>()
  constructor(private readonly now: () => number = Date.now, readonly ttlMs = 600_000, readonly max = 32) {}
  get(k: string): Uint8Array | null {
    const e = this.map.get(k)
    if (!e) return null
    if (this.now() - e.at > this.ttlMs) { this.map.delete(k); return null }
    return e.wav
  }
  set(k: string, wav: Uint8Array) {
    this.map.delete(k)
    this.map.set(k, { at: this.now(), wav })
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!)
  }
  get size() { return this.map.size }
}

/**
 * Lyzr credit guard for shadow mode: at most `max` Lyzr calls per rolling hour per worker instance
 * (LYZR_SHADOW_MAX_PER_HOUR, default 20). Over the budget, no call is made and the metric line says so.
 * Per instance only: the hard limit must also be set in the Lyzr dashboard.
 */
export class ShadowBudget {
  private times: number[] = []
  constructor(private readonly now: () => number = Date.now) {}
  take(max: number): boolean {
    const t = this.now()
    this.times = this.times.filter((x) => t - x < 3_600_000)
    if (this.times.length >= max) return false
    this.times.push(t)
    return true
  }
}
const shadowMax = (env: Env) => {
  const n = Number(env.LYZR_SHADOW_MAX_PER_HOUR ?? '20')
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 500) : 20
}

export function makeHandler(deps: Deps = {}): ExportedHandler<Env> {
  const limiter = deps.limiter ?? new RateLimiter()
  const idem = deps.idem ?? new IdempotencyStore()
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const log = deps.log ?? ((line: string) => console.log(line))
  const budget = deps.shadowBudget ?? new ShadowBudget()
  const ttsLimiter = deps.ttsLimiter ?? new RateLimiter(20, 60)
  const ingress = deps.ingressLimiter ?? new RateLimiter(20, 100)
  const ttsBudget = deps.ttsBudget ?? new ShadowBudget()
  const ttsCache = deps.ttsCache ?? new TtsCache()

  /** Steps 1–4, shared by every extract route. Returns the client id, or the refusal to send. */
  function gate(req: Request, env: Env, rid: string, kind: 'extract' | 'tts' = 'extract'): { client: string } | Response {
    const f = (code: ErrorCode, message: string, retryAfterS?: number) => fail(req, env, rid, code, message, retryAfterS)
    // 1. Kill switch: nothing is read and no provider is called when off.
    if (kind === 'extract' && !extractionEnabled(env)) return f('extraction_disabled', `Voice extraction is switched off. ${TYPE_INSTEAD}`, 300)
    if (kind === 'tts' && !ttsEnabled(env)) return f('tts_disabled', 'Read-aloud is switched off. Read the values on screen.', 300)
    // 2. Browser origin (requests with no Origin header, e.g. curl, still need the token below).
    const origin = req.headers.get('Origin')
    if (origin !== null && !allowedOrigins(env).includes(origin)) return f('origin_not_allowed', 'This website may not use the voice service.')
    // 3. Demo token: the real access control.
    const auth = checkDemoToken(req, env)
    if (!auth.ok) return f('bad_token', `Demo token ${auth.reason.replace(/_/g, ' ')}.`)
    // 4. Rate limit, before any body is read.
    const client = req.headers.get('CF-Connecting-IP') ?? 'unknown'
    const wait = (kind === 'tts' ? ttsLimiter : limiter).take(client)
    if (wait > 0) return f('rate_limited', kind === 'tts' ? 'Too many read-alouds at once. Read on screen.' : 'Too many recordings at once. Wait a moment, or type.', wait)
    return { client }
  }

  /** POST /v1/tts — {text, lang} → audio/wav. Own kill switch (TTS_ENABLED), cache, hourly credit guard. */
  async function tts(req: Request, env: Env, rid: string): Promise<Response> {
    const f = (code: ErrorCode, message: string, retryAfterS?: number) => fail(req, env, rid, code, message, retryAfterS)
    const g = gate(req, env, rid, 'tts')
    if (g instanceof Response) return g
    if (!/^application\/json\b/i.test(req.headers.get('Content-Type') ?? '')) return f('invalid_body', 'Send application/json: {"text": "...", "lang": "hi-IN"}.')
    const body = await readCapped(req, 4 * 1024)
    if (!body.ok) return f('too_large', 'Text too long.')
    let o: unknown
    try { o = JSON.parse(new TextDecoder().decode(body.bytes)) } catch { return f('invalid_body', 'Body is not JSON.') }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return f('invalid_body', 'Body must be a JSON object.')
    const { text: raw, lang } = o as Record<string, unknown>
    if (lang !== 'hi-IN' && lang !== 'en-IN') return f('invalid_meta', '"lang" must be "hi-IN" or "en-IN".')
    if (typeof raw !== 'string') return f('invalid_body', '"text" must be a string.')
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(raw)) return f('invalid_body', '"text" has control characters.')
    const text = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
    if (!text) return f('invalid_body', '"text" is empty.')
    if (text.length > MAX_TTS_TEXT_CHARS) return f('too_large', `Text longer than ${MAX_TTS_TEXT_CHARS} characters.`)
    const key = await sha256Hex(new TextEncoder().encode(`${lang}|${text}`))
    const wavOut = (wav: Uint8Array, cache: 'hit' | 'miss') => new Response(wav, {
      status: 200,
      headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'X-Request-Id': rid, 'X-TTS-Cache': cache, ...corsHeaders(req, env) },
    })
    const cached = ttsCache.get(key)
    if (cached) return wavOut(cached, 'hit') // same sentence again: no Sarvam call, no credits
    // Paid call from here on (cache hits above are free): Cloudflare edge limit, fail closed; then the hourly guard.
    const edge = edgeRefusal(req, env, rid, await edgeLimit(env.RL_TTS_CLIENT, env.RL_TTS_ALL, 'tts', g.client), 'read-aloud')
    if (edge) return edge
    if (!ttsBudget.take(ttsMax(env))) return f('rate_limited', 'Read-aloud limit for this hour reached. Read the values on screen.', 300)
    const r: TtsResult = await synthesize(text, lang, { apiKey: env.SARVAM_API_KEY, fetchImpl: deps.fetchImpl, timeoutMs: deps.ttsTimeoutMs })
    if (r.ok) { ttsCache.set(key, r.wav); return wavOut(r.wav, 'miss') }
    switch (r.code) {
      case 'NOT_CONFIGURED': return f('provider_not_configured', 'Read-aloud is not set up. Read the values on screen.')
      case 'RATE_LIMITED': return f('rate_limited', 'Read-aloud is busy. Try again shortly, or read on screen.', 30)
      case 'TIMEOUT': return f('timeout', 'Read-aloud did not answer. Read the values on screen.')
      default: return f('provider_error', 'Read-aloud failed. Read the values on screen.')
    }
  }

  /** A paid call may go ahead only on 'ok'. Limited → 429; protection missing or broken → 503 (fail closed). */
  function edgeRefusal(req: Request, env: Env, rid: string, v: EdgeVerdict, what: 'voice' | 'read-aloud'): Response | null {
    if (v === 'ok') return null
    if (v === 'limited') return fail(req, env, rid, 'rate_limited', what === 'voice' ? 'Too many recordings. Wait a minute, or type.' : 'Too many read-alouds. Read the values on screen.', 60)
    return fail(req, env, rid, 'protection_unavailable', what === 'voice' ? `Voice service is not available right now. ${TYPE_INSTEAD}` : 'Read-aloud is not available right now. Read the values on screen.')
  }

  /** Shadow mode: after the answer is sent. Never changes the answer; any failure is only a metric line. */
  function shadow(env: Env, ctx: ExecutionContext | undefined, transcript: string, rid: string) {
    if (!shadowEnabled(env) || !ctx) return
    if (!budget.take(shadowMax(env))) { log(JSON.stringify({ event: 'lyzr_shadow', requestId: rid, outcome: 'budget_exhausted' })); return }
    ctx.waitUntil(
      // Lyzr is paid too: one per-location key on the extraction "all" limiter; missing or failing → no call.
      edgeOne(env.RL_EXTRACT_ALL, 'lyzr:all')
        .then(async (v) => {
          if (v !== 'ok') return log(JSON.stringify({ event: 'lyzr_shadow', requestId: rid, outcome: v === 'limited' ? 'edge_limited' : 'edge_unavailable' }))
          log(JSON.stringify(await lyzrShadow(env, transcript, rid, deps.fetchImpl)))
        })
        .catch(() => log(JSON.stringify({ event: 'lyzr_shadow', requestId: rid, outcome: 'crashed' }))),
    )
  }

  /** POST /v1/extract/text — drafts from a typed or corrected transcript (INT-07). No speech provider is called. */
  async function extractText(req: Request, env: Env, rid: string): Promise<Response> {
    const f = (code: ErrorCode, message: string) => fail(req, env, rid, code, message)
    const g = gate(req, env, rid)
    if (g instanceof Response) return g
    if (!/^application\/json\b/i.test(req.headers.get('Content-Type') ?? '')) return f('invalid_body', 'Send application/json: {"transcript": "...", "docRev": 0}.')
    const body = await readCapped(req, MAX_TEXT_BODY_BYTES)
    if (!body.ok) return f('too_large', 'Text too long.')
    let o: unknown
    try { o = JSON.parse(new TextDecoder().decode(body.bytes)) } catch { return f('invalid_body', 'Body is not JSON.') }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return f('invalid_body', 'Body must be a JSON object.')
    const { transcript, docRev } = o as Record<string, unknown>
    if (typeof transcript !== 'string' || transcript.trim() === '') return f('invalid_body', '"transcript" must be a non-empty string.')
    if (transcript.length > MAX_TRANSCRIPT_CHARS) return f('too_large', `Transcript longer than ${MAX_TRANSCRIPT_CHARS} characters.`)
    if (typeof docRev !== 'number' || !Number.isSafeInteger(docRev) || docRev < 0) return f('invalid_meta', '"docRev" must be a whole number ≥ 0.')
    return json(req, env, rid, { ok: true, requestId: rid, docRev, transcript, ...draftPart(extractDrafts(transcript)) })
  }

  async function extract(req: Request, env: Env, rid: string, ctx?: ExecutionContext): Promise<Response> {
    const f = (code: ErrorCode, message: string, retryAfterS?: number) => fail(req, env, rid, code, message, retryAfterS)
    const g = gate(req, env, rid)
    if (g instanceof Response) return g
    const { client } = g
    // Every audio request — fresh or replay — spends this non-refundable allowance before any body is read.
    const iw = ingress.take(client)
    if (iw > 0) return f('rate_limited', 'Too many recordings at once. Wait a moment, or type.', iw)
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
      return f('bad_codec', 'The audio label does not match the audio content.')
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
    // Paid call from here on: Cloudflare edge limit, fail closed. Replays (answered above) never reach it.
    const edge = edgeRefusal(req, env, rid, await edgeLimit(env.RL_EXTRACT_CLIENT, env.RL_EXTRACT_ALL, 'stt', client), 'voice')
    if (edge) return edge
    if (!idem.begin(key)) return f('duplicate_in_flight', 'This recording is already being processed.')
    // 10. Speech to text. Audio is never kept. The JSON answer (transcript) can be replayed for 60 s so a retry gets
    //     the same answer; after that it is never served again, but it is removed from memory lazily (on a later
    //     request or when the instance stops), not exactly at 60 s. Nothing is written to disk or a database. Sarvam's retention is not verified.
    let status = 200
    let payload: unknown
    let keep = true
    let shadowTranscript: string | null = null
    try {
      const stt = await transcribe(audio, {
        apiKey: env.SARVAM_API_KEY,
        mime: info.mime,
        languageCode: meta.lang,
        keyterms: env.STT_KEYTERMS === 'true' ? GOLD_KEYTERMS : undefined,
        fetchImpl: deps.fetchImpl,
        timeoutMs: deps.sttTimeoutMs,
      })
      if (stt.ok) {
        payload = { ok: true, requestId: rid, docRev: meta.docRev, transcript: stt.transcript, languageCode: stt.languageCode, durationMs: info.durationMs, ...draftPart(extractDrafts(stt.transcript)) }
        shadowTranscript = stt.transcript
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
    if (shadowTranscript !== null) shadow(env, ctx, shadowTranscript, rid)
    const retry = (payload as { retryAfterS?: number }).retryAfterS
    return new Response(text, {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Request-Id': rid, ...(retry ? { 'Retry-After': String(retry) } : {}), ...corsHeaders(req, env) },
    })
  }

  return {
    async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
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
              tts: ttsEnabled(env) ? 'enabled' : 'disabled',
              edgeRateLimit: Boolean(env.RL_EXTRACT_CLIENT && env.RL_EXTRACT_ALL && env.RL_TTS_CLIENT && env.RL_TTS_ALL),
              sttConfigured: Boolean((env.SARVAM_API_KEY ?? '').trim()),
            })
          case '/v1/extract/audio':
            if (req.method !== 'POST') return fail(req, env, rid, 'method_not_allowed', 'Use POST.', undefined, { Allow: 'POST' })
            return await extract(req, env, rid, ctx)
          case '/v1/tts':
            if (req.method !== 'POST') return fail(req, env, rid, 'method_not_allowed', 'Use POST.', undefined, { Allow: 'POST' })
            return await tts(req, env, rid)
          case '/v1/extract/text':
            if (req.method !== 'POST') return fail(req, env, rid, 'method_not_allowed', 'Use POST.', undefined, { Allow: 'POST' })
            return await extractText(req, env, rid)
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
