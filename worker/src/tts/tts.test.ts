import { describe, expect, it, vi } from 'vitest'
import { synthesize, SARVAM_TTS_URL, MAX_TTS_RESPONSE_BYTES } from './sarvam-tts'
import { makeHandler, ShadowBudget, TtsCache } from '../index'
import { RateLimiter } from '../guards'
import type { Env } from '../env'
import { edgeAllow, wav } from '../../test/helpers'

const KEY = 'sk_sarvam_tts_secret_value_1'
const WAV = wav(0.2)
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const okReply = () => new Response(JSON.stringify({ request_id: 'x', audios: [b64(WAV)] }))
const stalled = () => new ReadableStream<Uint8Array>({ pull() { return new Promise(() => {}) } }, { highWaterMark: 0 })

describe('C6.2 synthesize (Sarvam TTS client)', () => {
  it('sends text, target_language_code, bulbul:v3; key only in the header; returns the WAV bytes', async () => {
    let url = '', init: RequestInit = {}
    const r = await synthesize('बासठ हज़ार', 'hi-IN', { apiKey: KEY, fetchImpl: (async (u: string, i: RequestInit) => { url = u; init = i; return okReply() }) as unknown as typeof fetch })
    expect(r).toEqual({ ok: true, wav: WAV })
    expect(url).toBe(SARVAM_TTS_URL)
    expect(JSON.parse(init.body as string)).toEqual({ text: 'बासठ हज़ार', target_language_code: 'hi-IN', model: 'bulbul:v3', speech_sample_rate: 16000 })
    expect((init.headers as Record<string, string>)['api-subscription-key']).toBe(KEY)
    expect(init.body as string).not.toContain(KEY)
  })
  it('maps provider statuses and never reads error bodies', async () => {
    for (const [st, code] of [[401, 'AUTH'], [403, 'AUTH'], [429, 'RATE_LIMITED'], [400, 'REJECTED'], [422, 'REJECTED'], [500, 'UNAVAILABLE'], [503, 'UNAVAILABLE']] as const) {
      let read = false
      const body = new ReadableStream<Uint8Array>({ pull(c) { read = true; c.enqueue(new TextEncoder().encode(`bad key ${KEY}`)); c.close() } }, { highWaterMark: 0 })
      expect(await synthesize('a', 'hi-IN', { apiKey: KEY, fetchImpl: (async () => new Response(body, { status: st })) as unknown as typeof fetch })).toEqual({ ok: false, code, status: st })
      expect(read).toBe(false)
    }
  })
  it('bad replies → BAD_RESPONSE', async () => {
    const replies = [
      'not json', JSON.stringify({}), JSON.stringify({ audios: [] }), JSON.stringify({ audios: [b64(WAV), b64(WAV)] }), JSON.stringify({ audios: [42] }),
      JSON.stringify({ audios: ['%%%not-base64%%%'] }), JSON.stringify({ audios: [btoa('hello, this is not a wav file at all, just text padding....')] }),
    ]
    for (const t of replies) expect((await synthesize('a', 'hi-IN', { apiKey: KEY, fetchImpl: (async () => new Response(t)) as unknown as typeof fetch })) as { code?: string }).toMatchObject({ ok: false, code: 'BAD_RESPONSE' })
    const big = (async () => new Response('{}', { headers: { 'content-length': String(MAX_TTS_RESPONSE_BYTES + 1) } })) as unknown as typeof fetch
    expect(await synthesize('a', 'hi-IN', { apiKey: KEY, fetchImpl: big })).toMatchObject({ ok: false, code: 'BAD_RESPONSE' })
  })
  it('no key, network error, stalled body, deaf fetch', async () => {
    expect(await synthesize('a', 'hi-IN', { apiKey: ' ' })).toMatchObject({ ok: false, code: 'NOT_CONFIGURED' })
    expect(await synthesize('a', 'hi-IN', { apiKey: KEY, fetchImpl: (async () => { throw new Error('down') }) as unknown as typeof fetch })).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(await synthesize('a', 'hi-IN', { apiKey: KEY, timeoutMs: 50, fetchImpl: (async () => new Response(stalled())) as unknown as typeof fetch })).toMatchObject({ ok: false, code: 'TIMEOUT' })
    expect(await synthesize('a', 'hi-IN', { apiKey: KEY, timeoutMs: 50, fetchImpl: (() => new Promise(() => {})) as unknown as typeof fetch })).toMatchObject({ ok: false, code: 'TIMEOUT' })
  })
})

// ---------- endpoint
const TOKEN = 'demo-token-0123456789abcdef'
const env: Env = { TTS_ENABLED: 'true', EXTRACTION_ENABLED: 'false', ALLOWED_ORIGINS: 'http://localhost:5173', DEMO_TOKEN: TOKEN, DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z', SARVAM_API_KEY: KEY, ...edgeAllow() }
function setup(reply: () => Response | Promise<Response> = okReply, o: { limiter?: RateLimiter; now?: () => number } = {}) {
  const calls: string[] = []
  const f = vi.fn(async (_u: string, init: RequestInit) => { calls.push(JSON.parse(init.body as string).text); return reply() }) as unknown as typeof fetch
  const h = makeHandler({ fetchImpl: f, ttsLimiter: o.limiter ?? new RateLimiter(1000, 1000), ttsBudget: new ShadowBudget(o.now), ttsCache: new TtsCache(o.now), ttsTimeoutMs: 60, newId: () => 'r' })
  const call = (body: unknown, e: Env = env, headers: Record<string, string> = {}) => h.fetch!(new Request('https://w/v1/tts', {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...headers },
  }) as never, e, {} as never)
  return { call, calls, h }
}
const say = (text = 'बासठ हज़ार पाँच सौ रुपये प्रति दस ग्राम', lang = 'hi-IN') => ({ text, lang })

describe('POST /v1/tts', () => {
  it('off unless TTS_ENABLED is exactly "true"; no provider call when off', async () => {
    for (const v of [undefined, 'false', 'TRUE', '1']) {
      const s = setup()
      const r = await s.call(say(), { ...env, TTS_ENABLED: v })
      expect([v, r.status, ((await r.json()) as { error: { code: string } }).error.code]).toEqual([v, 503, 'tts_disabled'])
      expect(s.calls).toEqual([])
    }
  })
  it('independent of the extraction kill switch', async () => {
    expect((await setup().call(say(), { ...env, EXTRACTION_ENABLED: 'false' })).status).toBe(200)
  })
  it('returns audio/wav; the same sentence again comes from the cache with no Sarvam call', async () => {
    const s = setup()
    const a = await s.call(say())
    expect(a.status).toBe(200)
    expect(a.headers.get('Content-Type')).toBe('audio/wav')
    expect(a.headers.get('X-TTS-Cache')).toBe('miss')
    expect(new Uint8Array(await a.arrayBuffer())).toEqual(WAV)
    const b = await s.call(say('  बासठ हज़ार   पाँच सौ रुपये प्रति दस ग्राम ')) // same after trimming spaces
    expect(b.headers.get('X-TTS-Cache')).toBe('hit')
    expect(s.calls).toHaveLength(1)
    await s.call(say(undefined, 'en-IN'))
    expect(s.calls).toHaveLength(2) // other language = other audio
  })
  it('cache entries expire after 10 minutes', async () => {
    let now = 0
    const s = setup(okReply, { now: () => now })
    await s.call(say()); now = 600_001; await s.call(say())
    expect(s.calls).toHaveLength(2)
  })
  it('credit guard: TTS_MAX_PER_HOUR new sentences per hour; cached ones stay free', async () => {
    const s = setup()
    const e = { ...env, TTS_MAX_PER_HOUR: '2' }
    expect((await s.call(say('एक'), e)).status).toBe(200)
    expect((await s.call(say('दो'), e)).status).toBe(200)
    const r = await s.call(say('तीन'), e)
    expect(r.status).toBe(429)
    expect((await s.call(say('एक'), e)).status).toBe(200) // cache hit, no call
    expect(s.calls).toEqual(['एक', 'दो'])
    const z = setup()
    expect((await z.call(say(), { ...env, TTS_MAX_PER_HOUR: '0' })).status).toBe(429)
    expect(z.calls).toEqual([])
  })
  it('rejects bad input before any provider call', async () => {
    const s = setup()
    const cases: [unknown, number, Record<string, string>?][] = [
      ['not json', 400], [[], 400], [{ text: 'x' }, 400], [{ text: 'x', lang: 'fr-FR' }, 400], [{ text: 5, lang: 'hi-IN' }, 400],
      [{ text: '   ', lang: 'hi-IN' }, 400], [{ text: 'x'.repeat(301), lang: 'hi-IN' }, 413], [{ text: 'a\u0000b', lang: 'hi-IN' }, 400],
      [{ text: 'x'.repeat(5000), lang: 'hi-IN' }, 413], [say(), 400, { 'Content-Type': 'text/plain' }],
    ]
    for (const [b, st, h] of cases) expect((await s.call(b, env, h)).status).toBe(st)
    expect((await s.call({ text: 'x'.repeat(300), lang: 'hi-IN' })).status).toBe(200)
    expect(s.calls).toHaveLength(1)
  })
  it('same gate as the rest: token, origin, per-client rate limit, method', async () => {
    const s = setup(okReply, { limiter: new RateLimiter(1, 100) })
    expect((await s.call(say(), env, { Authorization: 'Bearer wrong-token-xxxxxxxxxxxxx' })).status).toBe(401)
    expect((await s.call(say(), env, { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await s.call(say())).status).toBe(200)
    expect((await s.call(say('दूसरा'))).status).toBe(429)
    expect((await s.h.fetch!(new Request('https://w/v1/tts') as never, env, {} as never)).status).toBe(405)
  })
  it('provider failures → clear codes, no secret or provider text in the answer', async () => {
    const cases: [() => Response | Promise<Response>, number][] = [
      [() => new Response(`bad key ${KEY}`, { status: 401 }), 502], [() => new Response('slow', { status: 429 }), 429],
      [() => new Response('x', { status: 500 }), 502], [() => new Response('nope'), 502], [() => new Response(stalled()), 504],
    ]
    for (const [reply, st] of cases) {
      const r = await setup(reply).call(say())
      const t = await r.text()
      expect(r.status).toBe(st)
      expect(t).not.toContain(KEY)
      expect(t).not.toContain('bad key')
    }
    const nokey = await setup().call(say(), { ...env, SARVAM_API_KEY: undefined })
    expect(nokey.status).toBe(503)
  })
  it('failures are not cached', async () => {
    let n = 0
    const s = setup(() => (++n === 1 ? new Response('x', { status: 500 }) : okReply()))
    expect((await s.call(say())).status).toBe(502)
    expect((await s.call(say())).status).toBe(200)
    expect(s.calls).toHaveLength(2)
  })
  it('health reports tts on/off', async () => {
    const h = makeHandler()
    const r = await h.fetch!(new Request('https://w/v1/health') as never, { ...env, TTS_ENABLED: 'false' }, {} as never)
    expect(await r.json()).toMatchObject({ tts: 'disabled' })
  })
})
