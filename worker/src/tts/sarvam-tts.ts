/**
 * C6.2 — Sarvam text-to-speech (bulbul:v3), plain fetch. Same rules as STT: one deadline for the whole call
 * (headers + body), capped body read, provider error bodies never read, never throws.
 * Live-checked 5 Dec with the probe: field `target_language_code`, reply `{ audios: [base64 WAV] }`.
 */
import { readBounded, TIMED_OUT, withDeadline } from '../net'

export const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech'
export const TTS_MODEL = 'bulbul:v3'
export const TTS_TIMEOUT_MS = 15_000
/** ~10 s of 16 kHz mono WAV is ~320 KB, base64 ~430 KB. 2 MB is far above any real reply. */
export const MAX_TTS_RESPONSE_BYTES = 2 * 1024 * 1024

export type TtsResult =
  | { ok: true; wav: Uint8Array }
  | { ok: false; code: 'NOT_CONFIGURED' | 'AUTH' | 'RATE_LIMITED' | 'REJECTED' | 'UNAVAILABLE' | 'TIMEOUT' | 'BAD_RESPONSE'; status: number | null }

function b64ToBytes(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch { return null }
}
const isWav = (b: Uint8Array) => b.length > 44 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WAVE'

export async function synthesize(text: string, lang: 'hi-IN' | 'en-IN', opts: { apiKey: string | undefined; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<TtsResult> {
  const key = (opts.apiKey ?? '').trim()
  if (!key) return { ok: false, code: 'NOT_CONFIGURED', status: null }
  const got = await withDeadline(opts.timeoutMs ?? TTS_TIMEOUT_MS, async (signal): Promise<TtsResult> => {
    let res: Response
    try {
      res = await (opts.fetchImpl ?? fetch)(SARVAM_TTS_URL, {
        method: 'POST', signal,
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, target_language_code: lang, model: TTS_MODEL, speech_sample_rate: 16000 }),
      })
    } catch { return { ok: false, code: 'UNAVAILABLE', status: null } }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      const st = res.status
      const code = st === 401 || st === 403 ? 'AUTH' : st === 429 ? 'RATE_LIMITED' : st === 400 || st === 422 ? 'REJECTED' : 'UNAVAILABLE'
      return { ok: false, code, status: st }
    }
    let text2: string | null
    try { text2 = await readBounded(res, MAX_TTS_RESPONSE_BYTES) } catch { return { ok: false, code: 'UNAVAILABLE', status: null } }
    if (text2 === null) return { ok: false, code: 'BAD_RESPONSE', status: res.status }
    let body: unknown
    try { body = JSON.parse(text2) } catch { return { ok: false, code: 'BAD_RESPONSE', status: res.status } }
    const b64 = (body as { audios?: unknown })?.audios
    if (!Array.isArray(b64) || b64.length !== 1 || typeof b64[0] !== 'string') return { ok: false, code: 'BAD_RESPONSE', status: res.status }
    const wav = b64ToBytes(b64[0])
    if (!wav || !isWav(wav)) return { ok: false, code: 'BAD_RESPONSE', status: res.status }
    return { ok: true, wav }
  })
  return got === TIMED_OUT ? { ok: false, code: 'TIMEOUT', status: null } : got
}
