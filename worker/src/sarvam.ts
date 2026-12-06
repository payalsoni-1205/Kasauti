import { readBounded, TIMED_OUT, withDeadline } from './net'

/** Minimal Sarvam speech-to-text client. Plain fetch, no SDK, so it runs on Workers, Node 18+ and browsers. */

export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text'
export const STT_MODEL = 'saaras:v4'
export const STT_TIMEOUT_MS = 20_000
/** A transcript of a 30 s clip is a few KB; anything bigger is not a real answer. */
export const MAX_STT_RESPONSE_BYTES = 64 * 1024

export type SttMode = 'transcribe' | 'codemix' | 'verbatim'

export interface SttOk {
  ok: true
  transcript: string
  languageCode: string | null
  requestId: string | null
}

export type SttErrorCode =
  | 'PROVIDER_NOT_CONFIGURED' // no key on the server
  | 'PROVIDER_AUTH' // Sarvam rejected the key (403)
  | 'PROVIDER_RATE_LIMITED' // 429
  | 'AUDIO_REJECTED' // Sarvam 400/422: bad/too-long/corrupt audio
  | 'PROVIDER_UNAVAILABLE' // 5xx, network error, timeout
  | 'PROVIDER_BAD_RESPONSE' // 200 but not the shape we expect
  | 'NO_SPEECH' // 200 with empty transcript

export interface SttErr {
  ok: false
  code: SttErrorCode
  status: number | null
  retryable: boolean
}

export type SttResult = SttOk | SttErr

const EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
}

/**
 * Sarvam can return a filler word for silence (seen live: 3 s of silence → "हाँ।").
 * A quote always carries a number, so a very short transcript with no digit is treated as no speech.
 */
export function looksLikeNoSpeech(transcript: string): boolean {
  const core = transcript.replace(/[\p{P}\p{S}\s।॥]/gu, '')
  if (/\p{Nd}/u.test(core)) return false
  return [...core].length < 6
}

export function fileNameFor(mime: string): string {
  return `recording.${EXT[mime] ?? 'webm'}`
}

/**
 * Words Sarvam should listen for (saaras:v4 `keyterms`). Added after the live run heard
 * "प्योरिटी पता नहीं है" as "Priority पता नहीं है". Live A/B (5 Dec): with keyterms → "शुद्धता पता नहीं है". On via STT_KEYTERMS=true (wrangler.toml).
 */
export const GOLD_KEYTERMS = [
  'प्योरिटी', 'purity', 'शुद्धता', 'कैरेट', 'karat', 'हॉलमार्क', 'hallmark', 'HUID',
  'मेकिंग चार्ज', 'making charge', 'कटौती', 'deduction', 'gross weight', 'net weight', 'ग्राम', 'तोला',
]

export interface TranscribeOptions {
  apiKey: string | undefined
  mime: string
  languageCode?: string // default hi-IN; 'unknown' = auto-detect
  mode?: SttMode
  keyterms?: string[]
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

const err = (code: SttErrorCode, status: number | null, retryable: boolean): SttErr => ({ ok: false, code, status, retryable })

export async function transcribe(audio: ArrayBuffer | Uint8Array, opts: TranscribeOptions): Promise<SttResult> {
  const key = (opts.apiKey ?? '').trim()
  if (!key) return err('PROVIDER_NOT_CONFIGURED', null, false)
  const doFetch = opts.fetchImpl ?? fetch

  const form = new FormData()
  form.append('file', new Blob([audio as unknown as ArrayBuffer], { type: opts.mime }), fileNameFor(opts.mime))
  form.append('model', STT_MODEL)
  form.append('mode', opts.mode ?? 'codemix')
  form.append('language_code', opts.languageCode ?? 'hi-IN')
  if (opts.keyterms?.length) form.append('keyterms', JSON.stringify(opts.keyterms))

  // One deadline for the whole call — connect, headers and body (R12-B01). Body read is capped.
  type Got = { kind: 'net' } | { kind: 'status'; status: number } | { kind: 'body'; status: number; text: string | null }
  const got = await withDeadline<Got>(opts.timeoutMs ?? STT_TIMEOUT_MS, async (signal) => {
    let res: Response
    try {
      res = await doFetch(SARVAM_STT_URL, { method: 'POST', headers: { 'api-subscription-key': key }, body: form, signal })
    } catch {
      return { kind: 'net' }
    }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return { kind: 'status', status: res.status } } // error bodies are never read
    try {
      return { kind: 'body', status: res.status, text: await readBounded(res, MAX_STT_RESPONSE_BYTES) }
    } catch {
      return { kind: 'net' }
    }
  })
  if (got === TIMED_OUT || got.kind === 'net') return err('PROVIDER_UNAVAILABLE', null, true) // network error or timeout
  if (got.kind === 'status') {
    const st = got.status
    if (st === 403 || st === 401) return err('PROVIDER_AUTH', st, false)
    if (st === 429) return err('PROVIDER_RATE_LIMITED', 429, true)
    if (st === 400 || st === 413 || st === 422) return err('AUDIO_REJECTED', st, false)
    return err('PROVIDER_UNAVAILABLE', st, true)
  }
  const res = { status: got.status }
  if (got.text === null) return err('PROVIDER_BAD_RESPONSE', res.status, true) // over the cap
  let body: unknown
  try {
    body = JSON.parse(got.text)
  } catch {
    return err('PROVIDER_BAD_RESPONSE', res.status, true)
  }
  if (typeof body !== 'object' || body === null || typeof (body as { transcript?: unknown }).transcript !== 'string') {
    return err('PROVIDER_BAD_RESPONSE', res.status, true)
  }
  const b = body as { transcript: string; language_code?: unknown; request_id?: unknown }
  const transcript = b.transcript.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!transcript || looksLikeNoSpeech(transcript)) return err('NO_SPEECH', res.status, false)
  return {
    ok: true,
    transcript,
    languageCode: typeof b.language_code === 'string' ? b.language_code : null,
    requestId: typeof b.request_id === 'string' ? b.request_id : null,
  }
}
