/**
 * Client for C's voice service (the Cloudflare worker).
 *
 * Rules (C5):
 * - The demo token goes only in the Authorization header. Never in a URL, a log, an error or analytics.
 * - Every answer is checked against a schema before the app uses it. A draft that does not
 *   match is dropped, never "fixed up".
 * - Drafts are never confirmed values. `confirmed` must be the literal false.
 */
import { z } from 'zod'
import { isDecString } from '../store'

/** Where the worker lives. Not a secret; can be changed with VITE_VOICE_API_URL at build time. */
export const DEFAULT_VOICE_API_URL = 'https://kasauti-worker.kasauti-c.workers.dev'

export const VOICE_LANGS = ['hi-IN', 'en-IN'] as const
export type VoiceLang = (typeof VOICE_LANGS)[number]

const DecStr = z.string().refine(isDecString, 'not a decimal string')
const Span = z.object({ start: z.number().int().min(0), end: z.number().int().min(0), text: z.string() })

export const VoiceDraft = z.object({
  id: z.string().min(1).max(16),
  key: z.enum([
    'rate.price',
    'piece.?.grossWeight',
    'piece.?.netWeight',
    'piece.?.evidence.?.fineness',
    'quote.old.?.deductionPct',
    'quote.old.?.rupeesPerGram',
    'quote.new.?.making',
    'quote.new.?.wastagePct',
    'quote.gst',
    'quote.shop.billTotal',
    'quote.shop.credit',
    'quote.shop.cash',
  ]),
  value: DecStr,
  unit: z.enum(['grams', 'rupees', 'ppt', 'pct', 'none']),
  kind: z.enum(['pct_of_gold', 'per_gram', 'lump', 'pct', 'billed_amount']).optional(),
  basis: z.object({ perGrams: DecStr, finenessPpt: z.null(), taxIncluded: z.null() }).optional(),
  percentBase: z.enum(['gold_value', 'weight']).nullable().optional(),
  direction: z.enum(['to_shop', 'to_family']).nullable().optional(),
  side: z.enum(['old', 'new']).nullable(),
  sourceText: z.string(),
  span: Span,
  status: z.enum(['ready', 'conflict', 'review']),
  issues: z.array(z.string()),
  origin: z.enum(['rules', 'lyzr']),
  confirmed: z.literal(false),
})
export type VoiceDraft = z.infer<typeof VoiceDraft>

export const Extraction = z.object({
  ok: z.literal(true),
  requestId: z.string().optional(),
  docRev: z.number().int().min(0),
  transcript: z.string(),
  languageCode: z.string().optional(),
  durationMs: z.number().optional(),
  drafts: z.array(z.unknown()),
  unused: z.array(z.object({ candidateId: z.string(), text: z.string(), reason: z.string() }).loose()).default([]),
  asks: z.array(z.object({ topic: z.string(), reason: z.string() })).default([]),
  refused: z.array(z.object({ code: z.string(), text: z.string() })).default([]),
  mapper: z.string().optional(),
})

export interface VoiceResult {
  docRev: number
  transcript: string
  drafts: VoiceDraft[]
  /** Drafts the app could not read. Counted so the screen can say "some values were not shown". */
  dropped: number
  unused: { text: string; reason: string }[]
  asks: { topic: string; reason: string }[]
  refused: { code: string; text: string }[]
}

export type ApiError = { ok: false; code: string; message: string; retryAfterS?: number }
export type ApiResult<T> = { ok: true; value: T } | ApiError

/** Parses a worker extraction answer. Bad drafts are dropped one by one; a bad envelope fails the whole answer. */
export function parseExtraction(body: unknown): ApiResult<VoiceResult> {
  const e = Extraction.safeParse(body)
  if (!e.success) return { ok: false, code: 'bad_response', message: 'The voice service sent an answer the app cannot read. Please type the values.' }
  const drafts: VoiceDraft[] = []
  let dropped = 0
  for (const d of e.data.drafts) {
    const p = VoiceDraft.safeParse(d)
    if (p.success && p.data.span.end <= e.data.transcript.length && p.data.span.start <= p.data.span.end) drafts.push(p.data)
    else dropped++
  }
  return {
    ok: true,
    value: {
      docRev: e.data.docRev,
      transcript: e.data.transcript,
      drafts,
      dropped,
      unused: e.data.unused.map((u) => ({ text: u.text, reason: u.reason })),
      asks: e.data.asks,
      refused: e.data.refused,
    },
  }
}

const ErrorBody = z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }), retryAfterS: z.number().optional() })

export interface VoiceClientOptions {
  baseUrl?: string
  /** Returns the demo token, or null if none was entered. Read at call time, never stored here. */
  getToken: () => string | null
  fetchImpl?: typeof fetch
  newKey: () => string
  clientVersion?: string
  /** Milliseconds. Audio waits for speech-to-text, so it gets longer. */
  timeouts?: Partial<Record<'audio' | 'text' | 'tts' | 'health', number>>
}

const TIMEOUTS = { audio: 45_000, text: 15_000, tts: 20_000, health: 8_000 }

export function createVoiceClient(opts: VoiceClientOptions) {
  const base = (opts.baseUrl ?? DEFAULT_VOICE_API_URL).replace(/\/+$/, '')
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const t = { ...TIMEOUTS, ...opts.timeouts }

  async function call(path: string, init: RequestInit, ms: number, needsToken = true): Promise<ApiResult<Response>> {
    const headers = new Headers(init.headers)
    if (needsToken) {
      const token = opts.getToken()
      if (!token) return { ok: false, code: 'no_token', message: 'Enter the demo code first.' }
      headers.set('Authorization', `Bearer ${token}`)
    }
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), ms)
    try {
      const res = await doFetch(`${base}${path}`, {
        ...init,
        headers,
        signal: ac.signal,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      return { ok: true, value: res }
    } catch {
      return ac.signal.aborted
        ? { ok: false, code: 'timeout', message: 'The voice service took too long. Please type the values.' }
        : { ok: false, code: 'network', message: 'Could not reach the voice service. Check the internet, or type the values.' }
    } finally {
      clearTimeout(timer)
    }
  }

  async function readJson(res: Response): Promise<unknown> {
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  async function failure(res: Response): Promise<ApiError> {
    const e = ErrorBody.safeParse(await readJson(res))
    const header = Number(res.headers.get('Retry-After'))
    const retryAfterS = e.success && e.data.retryAfterS ? e.data.retryAfterS : Number.isFinite(header) && header > 0 ? header : undefined
    if (e.success) return { ok: false, code: e.data.error.code, message: e.data.error.message, ...(retryAfterS ? { retryAfterS } : {}) }
    return { ok: false, code: `http_${res.status}`, message: 'The voice service did not answer properly. Please type the values.' }
  }

  async function extraction(res: Response, docRev: number): Promise<ApiResult<VoiceResult>> {
    if (!res.ok) return failure(res)
    const r = parseExtraction(await readJson(res))
    if (r.ok && r.value.docRev !== docRev) return { ok: false, code: 'bad_response', message: 'The answer was for a different version of this exchange. Please try again.' }
    return r
  }

  return {
    /**
     * Sends one recording. A network failure is retried once with the SAME Idempotency-Key, so the
     * worker can replay its first answer instead of calling Sarvam again. Limits: the worker keeps keys
     * in memory per instance, so a retry that reaches a different or restarted instance can still be
     * transcribed (and billed) twice. This lowers the risk; it is not exactly-once billing.
     */
    async extractAudio(audio: Blob, meta: { lang: VoiceLang; docRev: number; consentId: string }): Promise<ApiResult<VoiceResult>> {
      const key = opts.newKey()
      const metaJson = JSON.stringify({ lang: meta.lang, consentId: meta.consentId, docRev: meta.docRev, ...(opts.clientVersion ? { clientVersion: opts.clientVersion } : {}) })
      const send = () => {
        const form = new FormData()
        form.append('audio', audio, audio.type.startsWith('audio/wav') ? 'clip.wav' : 'clip.webm')
        form.append('meta', metaJson)
        return call('/v1/extract/audio', { method: 'POST', body: form, headers: { 'Idempotency-Key': key } }, t.audio)
      }
      let r = await send()
      if (!r.ok && r.code === 'network') r = await send()
      if (!r.ok) return r
      return extraction(r.value, meta.docRev)
    },

    /** Drafts from typed or corrected text. No speech provider is called. */
    async extractText(transcript: string, docRev: number): Promise<ApiResult<VoiceResult>> {
      const r = await call('/v1/extract/text', { method: 'POST', body: JSON.stringify({ transcript, docRev }), headers: { 'Content-Type': 'application/json' } }, t.text)
      if (!r.ok) return r
      return extraction(r.value, docRev)
    },

    /** Read-aloud in the cloud. Only after the family agreed; the phone's own voice is tried first. */
    async tts(text: string, lang: VoiceLang): Promise<ApiResult<Blob>> {
      const r = await call('/v1/tts', { method: 'POST', body: JSON.stringify({ text, lang }), headers: { 'Content-Type': 'application/json' } }, t.tts)
      if (!r.ok) return r
      if (!r.value.ok) return failure(r.value)
      if (!/^audio\/wav\b/i.test(r.value.headers.get('Content-Type') ?? '')) return { ok: false, code: 'bad_response', message: 'Read-aloud failed. Read the values on screen.' }
      return { ok: true, value: await r.value.blob() }
    },

    /** Is the service up and switched on? Needs no token. */
    async health(): Promise<ApiResult<{ extraction: boolean; tts: boolean }>> {
      const r = await call('/v1/health', { method: 'GET' }, t.health, false)
      if (!r.ok) return r
      const b = z.object({ ok: z.literal(true), extraction: z.string(), tts: z.string() }).safeParse(await readJson(r.value))
      if (!r.value.ok || !b.success) return { ok: false, code: 'bad_response', message: 'The voice service is not answering properly.' }
      return { ok: true, value: { extraction: b.data.extraction === 'enabled', tts: b.data.tts === 'enabled' } }
    },
  }
}
export type VoiceClient = ReturnType<typeof createVoiceClient>
