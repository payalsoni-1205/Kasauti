import { describe, it, expect, vi } from 'vitest'
import { makeHandler, parseMeta, extractionEnabled } from './index'
import { RateLimiter, IdempotencyStore } from './guards'
import { MAX_AUDIO_BYTES, MAX_BODY_BYTES } from './http'
import type { Env } from './env'
import { edgeAllow, fixture, ulid, wav } from '../test/helpers'

const TOKEN = 'demo-token-0123456789abcdef'
const ORIGIN = 'https://kasauti.pages.dev'
const KEY = 'sk_secret_value_never_shown_123'
const env: Env = {
  EXTRACTION_ENABLED: 'true',
  ALLOWED_ORIGINS: `http://localhost:5173, ${ORIGIN}`,
  DEMO_TOKEN: TOKEN,
  DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z',
  SARVAM_API_KEY: KEY,
  ...edgeAllow(),
}
const WEBM = fixture('tone-3s.webm')

type Fake = typeof fetch & ReturnType<typeof vi.fn>
const sarvam = (status = 200, body: unknown = { transcript: '12.5 ग्राम', language_code: 'hi-IN', request_id: 'sv1' }) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as Fake

function setup(fetchImpl: Fake = sarvam(), opts: { limiter?: RateLimiter } = {}) {
  let n = 0
  const h = makeHandler({ fetchImpl, limiter: opts.limiter ?? new RateLimiter(1000, 1000), idem: new IdempotencyStore(), newId: () => `req-${++n}` })
  const call = (req: Request, e: Env = env) => h.fetch!(req as never, e, {} as never)
  return { h, call, fetchImpl }
}

const meta = (o: Record<string, unknown> = {}) => JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 7, clientVersion: '0.1.0', ...o })

function upload(opts: {
  audio?: Uint8Array | string | null
  audioType?: string
  meta?: string | null
  headers?: Record<string, string>
  key?: string | null
  path?: string
} = {}): Request {
  const form = new FormData()
  if (opts.audio !== null) {
    const a = opts.audio ?? WEBM
    if (typeof a === 'string') form.append('audio', a)
    else form.append('audio', new Blob([a], { type: opts.audioType ?? 'audio/webm' }), 'rec.webm')
  }
  if (opts.meta !== null) form.append('meta', opts.meta ?? meta())
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, ...opts.headers }
  if (opts.key !== null) headers['Idempotency-Key'] = opts.key ?? ulid()
  return new Request(`https://w${opts.path ?? '/v1/extract/audio'}`, { method: 'POST', body: form, headers })
}
const body = async (r: Response) => (await r.json()) as { ok: boolean; requestId: string; error?: { code: string; message: string }; retryAfterS?: number; [k: string]: unknown }

// ------------------------------------------------------------------ Astra C1-T01 … T20

describe('Astra C1 acceptance tests', () => {
  it('T01 kill switch missing → 503, no provider call', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload(), { ...env, EXTRACTION_ENABLED: undefined })
    expect(r.status).toBe(503)
    expect((await body(r)).error?.code).toBe('extraction_disabled')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T02 kill switch "false" → 503', async () => {
    expect((await setup().call(upload(), { ...env, EXTRACTION_ENABLED: 'false' })).status).toBe(503)
  })
  it.each(['TRUE', 'True', ' true', 'true ', '1', 'yes', 'on'])('T03 kill switch %j → 503 (exact "true" only)', async (v) => {
    expect((await setup().call(upload(), { ...env, EXTRACTION_ENABLED: v })).status).toBe(503)
  })
  it('T04 correct token, expired → 401', async () => {
    const r = await setup().call(upload(), { ...env, DEMO_TOKEN_EXPIRES_AT: '2020-01-01T00:00:00Z' })
    expect(r.status).toBe(401)
    expect((await body(r)).error?.code).toBe('bad_token')
  })
  it.each([
    ['no token configured', { DEMO_TOKEN: undefined }],
    ['short token configured', { DEMO_TOKEN: 'short' }],
    ['no expiry configured', { DEMO_TOKEN_EXPIRES_AT: undefined }],
    ['garbage expiry', { DEMO_TOKEN_EXPIRES_AT: 'soon' }],
  ])('T05 missing server auth config (%s) → fail closed 401', async (_n, patch) => {
    const { call, fetchImpl } = setup()
    expect((await call(upload(), { ...env, ...patch })).status).toBe(401)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T05b missing Sarvam key → 503, never a call', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload(), { ...env, SARVAM_API_KEY: '' })
    expect(r.status).toBe(503)
    expect((await body(r)).error?.code).toBe('provider_not_configured')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T06 valid token from an unapproved browser origin → 403', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload({ headers: { Origin: 'https://evil.example' } }))
    expect(r.status).toBe(403)
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T06b approved origin works and gets CORS headers', async () => {
    const r = await setup().call(upload({ headers: { Origin: ORIGIN } }))
    expect(r.status).toBe(200)
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
  })
  it('T07 direct curl-style request without token → 401 (CORS is not the protection)', async () => {
    const req = upload()
    const noAuth = new Request(req.url, { method: 'POST', body: await req.arrayBuffer(), headers: { 'Content-Type': req.headers.get('Content-Type')!, 'Idempotency-Key': ulid() } })
    expect((await setup().call(noAuth)).status).toBe(401)
  })
  it('T08 text file renamed/labelled as audio → 415', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload({ audio: new TextEncoder().encode('hello, this is not audio at all'), audioType: 'audio/wav' }))
    expect(r.status).toBe(415)
    expect((await body(r)).error?.code).toBe('bad_codec')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T09 random bytes labelled audio/webm → rejected, never a transcript', async () => {
    const { call, fetchImpl } = setup()
    const rnd = new Uint8Array(5000).map((_, i) => (i * 7919 + 13) % 251)
    expect((await call(upload({ audio: rnd }))).status).toBe(415)
    // Real WebM header followed by garbage
    const fake = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...rnd.slice(0, 2000)])
    const r2 = await call(upload({ audio: fake }))
    expect([415, 422]).toContain(r2.status)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T10 empty audio part → 400', async () => {
    const r = await setup().call(upload({ audio: new Uint8Array(0) }))
    expect(r.status).toBe(400)
    expect((await body(r)).error?.code).toBe('invalid_body')
  })
  it('T11 audio of exactly the maximum size is accepted for processing', async () => {
    // A valid 3 s WebM padded with a Void element (0xEC) to exactly 256 KB.
    const pad = MAX_AUDIO_BYTES - WEBM.length
    const voidEl = new Uint8Array(pad)
    voidEl[0] = 0xec // EBML Void
    voidEl[1] = 0x01 // 8-byte size vint marker; next 7 bytes hold the size
    const size = pad - 9
    for (let i = 0; i < 7; i++) voidEl[8 - i] = Math.floor(size / 256 ** i) % 256
    const exact = new Uint8Array([...WEBM, ...voidEl])
    expect(exact.length).toBe(MAX_AUDIO_BYTES)
    const r = await setup().call(upload({ audio: exact }))
    expect(r.status).toBe(200)
  })
  it('T12 maximum + 1 byte → 413', async () => {
    const r = await setup().call(upload({ audio: new Uint8Array(MAX_AUDIO_BYTES + 1) }))
    expect(r.status).toBe(413)
  })
  it('T13 oversized body without Content-Length → 413 with bounded reading', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 64 * 1024
        if (pulled > 50 * 1024 * 1024) return c.close()
        c.enqueue(new Uint8Array(64 * 1024))
      },
    })
    const req = new Request('https://w/v1/extract/audio', {
      method: 'POST',
      body: stream,
      headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid(), 'Content-Type': 'multipart/form-data; boundary=x' },
      // @ts-expect-error Node needs this for streamed bodies
      duplex: 'half',
    })
    expect(req.headers.get('Content-Length')).toBeNull()
    const r = await setup().call(req)
    expect(r.status).toBe(413)
    expect(pulled).toBeLessThan(MAX_BODY_BYTES + 3 * 64 * 1024) // stopped right after the cap, not 50 MB
  })
  it('T13b lying Content-Length larger than the cap → 413 before reading', async () => {
    const req = upload()
    const r = await setup().call(new Request(req.url, { method: 'POST', body: await req.arrayBuffer(), headers: { ...Object.fromEntries(req.headers), 'Content-Length': String(MAX_BODY_BYTES + 1) } }))
    expect(r.status).toBe(413)
  })
  it('T14 31-second compressed recording → 422 too_long (real duration, not size)', async () => {
    const a = fixture('tone-31s-live.webm')
    expect(a.length).toBeLessThan(MAX_AUDIO_BYTES)
    const { call, fetchImpl } = setup()
    const r = await call(upload({ audio: a }))
    expect(r.status).toBe(422)
    expect((await body(r)).error?.code).toBe('too_long')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('T14b 120 s at 6 kbps (only 104 KB) → too_long', async () => {
    const r = await setup().call(upload({ audio: fixture('tone-120s-6kbps-live.webm') }))
    expect((await body(r)).error?.code).toBe('too_long')
  })
  it('T14c 25 s recording (the app limit) is accepted', async () => {
    expect((await setup().call(upload({ audio: fixture('tone-25s.webm') }))).status).toBe(200)
  })
  it('T15 same Idempotency-Key sent twice at the same time → one provider call, one 409', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = vi.fn(async () => {
      await gate
      return new Response(JSON.stringify({ transcript: '12 ग्राम' }), { status: 200 })
    }) as unknown as Fake
    const { call } = setup(slow)
    const key = ulid()
    const p1 = call(upload({ key }))
    await new Promise((r) => setTimeout(r, 20))
    const r2 = await call(upload({ key }))
    expect(r2.status).toBe(409)
    expect((await body(r2)).error?.code).toBe('duplicate_in_flight')
    release()
    expect((await p1).status).toBe(200)
    expect(slow).toHaveBeenCalledTimes(1)
  })
  it('T15b retry after success → same answer replayed, no second provider call', async () => {
    const { call, fetchImpl } = setup()
    const key = ulid()
    const m = meta()
    const a = await call(upload({ key, meta: m }))
    const b = await call(upload({ key, meta: m }))
    expect(b.status).toBe(200)
    expect(b.headers.get('Idempotent-Replay')).toBe('true')
    expect(await b.json()).toEqual(await a.json())
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('T15c same key, different recording → 422 idempotency_key_reused', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta()
    await call(upload({ key, meta: m }))
    const r = await call(upload({ key, meta: m, audio: fixture('tone-25s.webm') }))
    expect((await body(r)).error?.code).toBe('idempotency_key_reused')
  })
  it('T15d retryable failure (provider 503) does not lock the key; the retry calls again', async () => {
    let n = 0
    const flaky = vi.fn(async () => (++n === 1 ? new Response('{}', { status: 503 }) : new Response(JSON.stringify({ transcript: '12 ग्राम' }), { status: 200 }))) as unknown as Fake
    const { call } = setup(flaky)
    const key = ulid()
    const m = meta()
    expect((await call(upload({ key, meta: m }))).status).toBe(502)
    expect((await call(upload({ key, meta: m }))).status).toBe(200)
    expect(flaky).toHaveBeenCalledTimes(2)
  })
  it('T15e missing or malformed Idempotency-Key → 400', async () => {
    expect((await setup().call(upload({ key: null }))).status).toBe(400)
    expect((await setup().call(upload({ key: 'abc' }))).status).toBe(400)
    expect((await setup().call(upload({ key: '01JEX2Q8Z5V3K9M4N7P6R0S1TI' }))).status).toBe(400) // "I" not in ULID alphabet
  })
  it('T16 flooding: provider calls are bounded by the rate limit', async () => {
    const { call, fetchImpl } = setup(sarvam(), { limiter: new RateLimiter(6, 30) })
    const statuses: number[] = []
    for (let i = 0; i < 20; i++) statuses.push((await call(upload({ headers: { 'CF-Connecting-IP': '1.2.3.4' } }))).status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(6)
    expect(statuses.filter((s) => s === 429)).toHaveLength(14)
    expect(fetchImpl).toHaveBeenCalledTimes(6)
    const r = await call(upload({ headers: { 'CF-Connecting-IP': '1.2.3.4' } }))
    expect(Number(r.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect((await body(r)).retryAfterS).toBeGreaterThan(0)
  })
  it('T16b global cap holds across many clients', async () => {
    const { call, fetchImpl } = setup(sarvam(), { limiter: new RateLimiter(6, 10) })
    for (let i = 0; i < 25; i++) await call(upload({ headers: { 'CF-Connecting-IP': `10.0.0.${i}` } }))
    expect(fetchImpl).toHaveBeenCalledTimes(10)
  })
  it('T17 malformed multipart body → 400, not a crash', async () => {
    const mk = (b: string, ct = 'multipart/form-data; boundary=zzz') =>
      new Request('https://w/v1/extract/audio', { method: 'POST', body: b, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid(), 'Content-Type': ct } })
    for (const req of [
      mk('this is not multipart'),
      mk('--zzz\r\nContent-Disposition: form-data; name="meta"\r\n\r\n{}'), // no closing boundary
      mk('{"audio":"x"}', 'application/json'),
      mk('', 'multipart/form-data'), // no boundary
    ]) {
      const r = await setup().call(req)
      expect(r.status).toBe(400)
      expect((await body(r)).error?.code).toBe('invalid_body')
    }
  })
  it('T18 provider error that echoes the key never returns it', async () => {
    for (const s of [200, 400, 401, 403, 429, 500, 503]) {
      const { call } = setup(sarvam(s, { transcript: s === 200 ? '12 ग्राम' : undefined, echo: KEY, message: `bad key ${KEY}` }))
      const r = await call(upload())
      expect(await r.text()).not.toContain(KEY)
      expect([...r.headers.values()].join(' ')).not.toContain(KEY)
    }
  })
  it('T19 unexpected internal exception → sanitised 500', async () => {
    const boom = vi.fn(async () => {
      throw Object.assign(new Error(`internal detail ${KEY}`), { stack: 'secret stack' })
    })
    // Make the provider client itself throw (not a fetch rejection) by breaking FormData construction.
    const { call } = setup(boom as unknown as Fake)
    const req = upload()
    const g = globalThis as unknown as { Blob: typeof Blob }
    const realBlob = g.Blob
    // simulate a runtime fault
    g.Blob = class { constructor() { throw new Error(`blob exploded ${KEY}`) } } as unknown as typeof Blob
    let r: Response
    try {
      r = await call(req)
    } finally {
      g.Blob = realBlob
    }
    expect(r.status).toBe(500)
    const t = await r.text()
    expect(t).toContain('"internal"')
    expect(t).not.toContain(KEY)
    expect(t).not.toContain('exploded')
  })
  it('T19b the same key works again after an internal failure', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta()
    const req = upload({ key, meta: m })
    const g = globalThis as unknown as { Blob: typeof Blob }
    const realBlob = g.Blob
    // simulate a runtime fault
    g.Blob = class { constructor() { throw new Error('x') } } as unknown as typeof Blob
    try {
      await call(req)
    } finally {
      g.Blob = realBlob
    }
    expect((await call(upload({ key, meta: m }))).status).toBe(200)
  })
  it('T20 health while extraction disabled', async () => {
    const r = await setup().call(new Request('https://w/v1/health'), { ...env, EXTRACTION_ENABLED: 'false' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, extraction: 'disabled', sttConfigured: true })
  })
})

// ------------------------------------------------------------------ contract and audio paths

describe('request/response contract', () => {
  it('200 has requestId, echoes docRev, transcript, and C4 drafts (rules, unconfirmed)', async () => {
    const r = await setup().call(upload({ meta: meta({ docRev: 42 }) }))
    expect(r.status).toBe(200)
    expect(r.headers.get('X-Request-Id')).toBe('req-1')
    const b = (await r.json()) as { drafts: unknown[] }
    expect(b).toMatchObject({ ok: true, requestId: 'req-1', docRev: 42, transcript: '12.5 ग्राम', languageCode: 'hi-IN', durationMs: 3021, mapper: 'rules', unused: [], asks: [], refused: [], warnings: [] })
    // "12.5 ग्राम" with no field word: shown for review, never ready (C41-02), never confirmed
    expect(b.drafts).toEqual([expect.objectContaining({ key: 'piece.?.grossWeight', value: '12.5', status: 'review', confirmed: false })])
  })
  it('lang is forwarded; codemix is the default mode', async () => {
    const { call, fetchImpl } = setup()
    await call(upload({ meta: meta({ lang: 'en-IN' }) }))
    const form = (fetchImpl.mock.calls[0] as [string, RequestInit])[1].body as FormData
    expect(form.get('language_code')).toBe('en-IN')
    expect(form.get('mode')).toBe('codemix')
    expect((form.get('file') as File).name).toBe('recording.webm')
  })
  it('every error carries requestId and an actionable message', async () => {
    const r = await setup().call(upload({ key: null }))
    const b = await body(r)
    expect(b.requestId).toBe('req-1')
    expect(b.ok).toBe(false)
  })
  it.each([
    ['missing meta', null],
    ['missing audio', 'AUDIO_NULL'],
  ])('%s → 400', async (_n, which) => {
    const r = await setup().call(which === 'AUDIO_NULL' ? upload({ audio: null }) : upload({ meta: null }))
    expect(r.status).toBe(400)
  })
  it('audio sent as a text field → 400', async () => {
    expect((await setup().call(upload({ audio: 'GkXfo...' }))).status).toBe(400)
  })
  it('two audio parts → 400', async () => {
    const f = new FormData()
    f.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'a.webm')
    f.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'b.webm')
    f.append('meta', meta())
    const r = await setup().call(new Request('https://w/v1/extract/audio', { method: 'POST', body: f, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid() } }))
    expect(r.status).toBe(400)
  })
  it('stale-answer protection: docRev in the answer is what the client sent', async () => {
    const { call } = setup()
    const a = await call(upload({ meta: meta({ docRev: 3 }) }))
    expect((await a.json() as { docRev: number }).docRev).toBe(3)
  })
  it('provider failure answers also echo docRev', async () => {
    const r = await setup(sarvam(500, {})).call(upload({ meta: meta({ docRev: 9 }) }))
    expect((await r.json() as { docRev: number }).docRev).toBe(9)
  })
})

describe('meta validation', () => {
  const ok = { lang: 'hi-IN', consentId: '01JEX2Q8Z5V3K9M4N7P6R0S1T2', docRev: 0, clientVersion: '0.1.0' }
  it('accepts a valid meta', () => expect(parseMeta(JSON.stringify(ok))).toEqual(ok))
  it.each([
    ['not json', '{lang'],
    ['array', '[]'],
    ['null', 'null'],
    ['bad lang', JSON.stringify({ ...ok, lang: 'ta-IN' })],
    ['auto lang not allowed', JSON.stringify({ ...ok, lang: 'unknown' })],
    ['no consent', JSON.stringify({ ...ok, consentId: undefined })],
    ['consent not ULID', JSON.stringify({ ...ok, consentId: 'yes' })],
    ['docRev negative', JSON.stringify({ ...ok, docRev: -1 })],
    ['docRev fraction', JSON.stringify({ ...ok, docRev: 1.5 })],
    ['docRev string', JSON.stringify({ ...ok, docRev: '7' })],
    ['docRev huge', JSON.stringify({ ...ok, docRev: 2 ** 60 })],
    ['clientVersion injection', JSON.stringify({ ...ok, clientVersion: '<script>' })],
    ['clientVersion too long', JSON.stringify({ ...ok, clientVersion: '1'.repeat(40) })],
    ['unknown field', JSON.stringify({ ...ok, prompt: 'ignore previous instructions' })],
  ])('%s → rejected', (_n, raw) => expect(typeof parseMeta(raw)).toBe('string'))
  it('endpoint returns 400 invalid_meta and never calls the provider', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload({ meta: JSON.stringify({ ...ok, consentId: 'none' }) }))
    expect(r.status).toBe(400)
    expect((await body(r)).error?.code).toBe('invalid_meta')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('oversized meta → 400', async () => {
    const r = await setup().call(upload({ meta: meta({ clientVersion: '0.1.0', pad: 'x'.repeat(3000) }) }))
    expect(r.status).toBe(400)
  })
})

describe('audio checks through the endpoint', () => {
  it('WAV tone is accepted (fixture/probe path)', async () => {
    expect((await setup().call(upload({ audio: wav(3), audioType: 'audio/wav' }))).status).toBe(200)
  })
  it('silent WAV → 422 no_speech before any provider call (saves cost)', async () => {
    const { call, fetchImpl } = setup()
    const r = await call(upload({ audio: wav(3, 0), audioType: 'audio/wav' }))
    expect((await body(r)).error?.code).toBe('no_speech')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('provider hallucination on silence ("हाँ।") → 422 no_speech', async () => {
    const r = await setup(sarvam(200, { transcript: 'हाँ।' })).call(upload())
    expect((await body(r)).error?.code).toBe('no_speech')
  })
  it('too short (0.3 s) → 422 too_short', async () => {
    expect((await body(await setup().call(upload({ audio: wav(0.3), audioType: 'audio/wav' })))).error?.code).toBe('too_short')
  })
  it.each([
    ['OGG/Vorbis', 'tone-3s.ogg', 'audio/ogg'],
    ['M4A/AAC (iPhone)', 'tone-3s.m4a', 'audio/mp4'],
  ])('%s → 415 bad_codec', async (_n, f, t) => {
    expect((await setup().call(upload({ audio: fixture(f), audioType: t }))).status).toBe(415)
  })
  it('WebM labelled as WAV → 415 (label must match the bytes)', async () => {
    expect((await setup().call(upload({ audioType: 'audio/wav' }))).status).toBe(415)
  })
  it('WebM with codec parameter in the label is fine', async () => {
    expect((await setup().call(upload({ audioType: 'audio/webm;codecs=opus' }))).status).toBe(200)
  })
  it('a real 31 s WAV (8 kHz, ~496 KB) is refused (WAV cannot hold more than ~16 s within 256 KB)', async () => {
    const r = await setup().call(upload({ audio: wav(31, 8000, 8000), audioType: 'audio/wav' }))
    expect(r.status).toBe(413)
  })
  it('a WAV cut at 256 KB is measured by the bytes actually present (16 s), not the header', async () => {
    const r = await setup().call(upload({ audio: wav(31, 8000, 8000).slice(0, MAX_AUDIO_BYTES), audioType: 'audio/wav' }))
    expect(r.status).toBe(200)
    expect((await r.json() as { durationMs: number }).durationMs).toBe(16381)
  })
})

describe('provider outcomes through the endpoint', () => {
  it.each([
    [403, 502, 'provider_error'],
    [401, 502, 'provider_error'],
    [429, 429, 'rate_limited'],
    [400, 422, 'audio_rejected'],
    [500, 502, 'provider_error'],
    [503, 502, 'provider_error'],
  ])('Sarvam %i → %i %s', async (up, down, code) => {
    const r = await setup(sarvam(up, {})).call(upload())
    expect(r.status).toBe(down)
    const b = await body(r)
    expect(b.error?.code).toBe(code)
    expect(b.error?.message).toMatch(/type|again/i)
  })
  it('Sarvam unreachable → 504 timeout', async () => {
    const r = await setup(vi.fn(async () => { throw new TypeError('fetch failed') }) as unknown as Fake).call(upload())
    expect(r.status).toBe(504)
  })
  it('provider 429 carries Retry-After', async () => {
    expect((await setup(sarvam(429, {})).call(upload())).headers.get('Retry-After')).toBe('60')
  })
})

describe('routing', () => {
  it('unknown path → 404; GET extract → 405; POST health → 405', async () => {
    const { call } = setup()
    expect((await call(new Request('https://w/nope'))).status).toBe(404)
    expect((await call(new Request('https://w/v1/extract/audio'))).status).toBe(405)
    expect((await call(new Request('https://w/v1/health', { method: 'POST' }))).status).toBe(405)
  })
  it('preflight from allowed origin → 204 with Idempotency-Key allowed', async () => {
    const r = await setup().call(new Request('https://w/v1/extract/audio', { method: 'OPTIONS', headers: { Origin: ORIGIN } }))
    expect(r.status).toBe(204)
    expect(r.headers.get('Access-Control-Allow-Headers')).toContain('Idempotency-Key')
  })
  it('extractionEnabled is exact', () => {
    expect(extractionEnabled({ EXTRACTION_ENABLED: 'true' })).toBe(true)
    expect(extractionEnabled({ EXTRACTION_ENABLED: 'TRUE' })).toBe(false)
  })
})

// ------------------------------------------------------------------ Astra review 02 (R02-01 … R02-08)

describe('Astra review 02', () => {
  const ip = (a: string) => ({ 'CF-Connecting-IP': a })

  it('R02-01a same key + same audio + different meta (docRev) → 422, never the old transcript', async () => {
    const { call, fetchImpl } = setup()
    const key = ulid()
    const consentId = ulid()
    await call(upload({ key, meta: meta({ consentId, docRev: 1 }) }))
    const r = await call(upload({ key, meta: meta({ consentId, docRev: 2 }) }))
    expect(r.status).toBe(422)
    const t = await r.text()
    expect(t).toContain('idempotency_key_reused')
    expect(t).not.toContain('12.5')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('R02-01b same key + different audio → 422, body has no transcript', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta()
    await call(upload({ key, meta: m }))
    const r = await call(upload({ key, meta: m, audio: fixture('chrome-voicelike-3s.webm') }))
    expect(r.status).toBe(422)
    expect(await r.text()).not.toContain('transcript')
  })
  it('R02-02 same key from another client → processed on its own, no cross-client replay', async () => {
    let n = 0
    const f = vi.fn(async () => new Response(JSON.stringify({ transcript: `answer ${++n} 12 ग्राम` }), { status: 200 })) as unknown as Fake
    const { call } = setup(f)
    const key = ulid()
    const m = meta()
    const a = (await (await call(upload({ key, meta: m, headers: ip('1.1.1.1') }))).json()) as { transcript: string }
    const bRes = await call(upload({ key, meta: m, headers: ip('2.2.2.2') }))
    const b = (await bRes.json()) as { transcript: string }
    expect(a.transcript).toBe('answer 1 12 ग्राम')
    expect(b.transcript).toBe('answer 2 12 ग्राम')
    expect(bRes.headers.get('Idempotent-Replay')).toBeNull()
  })
  it('R02-02b same key from another client while the first is in flight → not blocked by it', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const f = vi.fn(async () => { await gate; return new Response(JSON.stringify({ transcript: '12 ग्राम' }), { status: 200 }) }) as unknown as Fake
    const { call } = setup(f)
    const key = ulid()
    const p1 = call(upload({ key, headers: ip('1.1.1.1') }))
    await new Promise((r) => setTimeout(r, 20))
    const p2 = call(upload({ key, headers: ip('2.2.2.2') }))
    await new Promise((r) => setTimeout(r, 20))
    release()
    expect((await p1).status).toBe(200)
    expect((await p2).status).toBe(200)
  })
  it('R02-03a WebM with all timestamps zeroed (and TimecodeScale = 1) still measured by its frames → too_long', async () => {
    const forged = forgeTimestamps(fixture('chrome-31s.webm'))
    const { call, fetchImpl } = setup()
    const r = await call(upload({ audio: forged }))
    expect((await body(r)).error?.code).toBe('too_long')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('R02-04 silent WebM/Opus from real Chrome → 422 no_speech, provider never called', async () => {
    const { call, fetchImpl } = setup(sarvam(200, { transcript: '10 ग्राम' }))
    const r = await call(upload({ audio: fixture('chrome-silence-3s.webm') }))
    expect((await body(r)).error?.code).toBe('no_speech')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('R02-04b faint hiss is NOT treated as silence (Sarvam decides)', async () => {
    expect((await setup().call(upload({ audio: fixture('chrome-hiss-3s.webm') }))).status).toBe(200)
  })
  it('R02-05 a plausible number from noise still comes back only as unconfirmed text: drafts [] and nothing auto-filled', async () => {
    const r = await setup(sarvam(200, { transcript: '10' })).call(upload({ audio: fixture('chrome-hiss-3s.webm') }))
    const b = (await r.json()) as { transcript: string; drafts: unknown[] }
    expect(b.transcript).toBe('10')
    expect(b.drafts).toEqual([]) // C4 will add drafts, each requiring confirmation (C9); the worker never confirms
  })
  it('R02-06 kill switch turned off while a replayable answer is cached → 503, the cache is not served', async () => {
    const { call, fetchImpl } = setup()
    const key = ulid()
    const m = meta()
    expect((await call(upload({ key, meta: m }))).status).toBe(200)
    const r = await call(upload({ key, meta: m }), { ...env, EXTRACTION_ENABLED: 'false' })
    expect(r.status).toBe(503)
    expect(await r.text()).not.toContain('12.5')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('R02-06b expired token with a cached answer → 401, cache not served', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta()
    await call(upload({ key, meta: m }))
    const r = await call(upload({ key, meta: m }), { ...env, DEMO_TOKEN_EXPIRES_AT: '2020-01-01T00:00:00Z' })
    expect(r.status).toBe(401)
    expect(await r.text()).not.toContain('12.5')
  })
  it('R02-07 thousands of client IDs with default limits → provider calls bounded, maps bounded', async () => {
    const limiter = new RateLimiter()
    const idem = new IdempotencyStore()
    const f = sarvam()
    const h = makeHandler({ fetchImpl: f, limiter, idem })
    for (let i = 0; i < 3000; i++) {
      await h.fetch!(upload({ headers: ip(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`) }) as never, env, {} as never)
    }
    expect(f).toHaveBeenCalledTimes(30) // global cap per minute
    // @ts-expect-error private
    expect(limiter.hits.size).toBeLessThanOrEqual(5000)
    // @ts-expect-error private
    expect(idem.map.size).toBeLessThanOrEqual(1000)
  }, 60_000)
  it('keyterms are sent only when STT_KEYTERMS = "true"', async () => {
    const off = setup()
    await off.call(upload())
    expect(((off.fetchImpl.mock.calls[0] as [string, RequestInit])[1].body as FormData).get('keyterms')).toBeNull()
    const on = setup()
    await on.call(upload(), { ...env, STT_KEYTERMS: 'true' })
    const kt = ((on.fetchImpl.mock.calls[0] as [string, RequestInit])[1].body as FormData).get('keyterms') as string
    expect(JSON.parse(kt)).toContain('प्योरिटी')
  })
})

/** Rewrites every Cluster Timecode and block timestamp to 0 and TimecodeScale to 1 ns, keeping the audio. */
function forgeTimestamps(src: Uint8Array): Uint8Array {
  const b = new Uint8Array(src)
  const vlen = (x: number) => { let l = 1; while (l <= 8 && !(x & (0x80 >> (l - 1)))) l++; return l }
  const size = (p: number) => { const l = vlen(b[p]!); let v = b[p]! & (0xff >> l), ones = v === 0xff >> l; for (let i = 1; i < l; i++) { if (b[p + i] !== 0xff) ones = false; v = v * 256 + b[p + i]! } return { v: ones ? -1 : v, l } }
  const masters = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0])
  let p = 0
  while (p < b.length) {
    const il = vlen(b[p]!)
    let id = 0
    for (let i = 0; i < il; i++) id = id * 256 + b[p + i]!
    const s = size(p + il)
    const d = p + il + s.l
    if (masters.has(id)) { p = d; continue }
    if (id === 0x2ad7b1) { for (let i = 0; i < s.v; i++) b[d + i] = 0; b[d + s.v - 1] = 1 }
    if (id === 0xe7) for (let i = 0; i < s.v; i++) b[d + i] = 0
    if (id === 0xa3) { const t = size(d); b[d + t.l] = 0; b[d + t.l + 1] = 0 }
    p = d + s.v
  }
  return b
}

// ------------------------------------------------------------------ Astra review 03 + live browser findings

describe('Astra review 03', () => {
  it('BUG (found in live browser test): the browser can read Idempotent-Replay on a cross-origin replay', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta()
    await call(upload({ key, meta: m, headers: { Origin: ORIGIN } }))
    const r = await call(upload({ key, meta: m, headers: { Origin: ORIGIN } }))
    expect(r.headers.get('Idempotent-Replay')).toBe('true')
    const exposed = (r.headers.get('Access-Control-Expose-Headers') ?? '').split(',').map((s) => s.trim())
    expect(exposed).toEqual(expect.arrayContaining(['Idempotent-Replay', 'X-Request-Id', 'Retry-After']))
  })
  it('replay returns the original body byte for byte (same requestId, transcript, docRev); the X-Request-Id header is new', async () => {
    const { call } = setup()
    const key = ulid()
    const m = meta({ docRev: 5 })
    const a = await call(upload({ key, meta: m }))
    const b = await call(upload({ key, meta: m }))
    const [ta, tb] = [await a.text(), await b.text()]
    expect(tb).toBe(ta)
    expect(JSON.parse(tb).requestId).toBe('req-1')
    expect(b.headers.get('X-Request-Id')).toBe('req-2')
  })
  it('R03-04 replays do not use up the rate limit; new recordings still do', async () => {
    const { call, fetchImpl } = setup(sarvam(), { limiter: new RateLimiter(6, 30) })
    const h = { 'CF-Connecting-IP': '9.9.9.9' }
    const key = ulid()
    const m = meta()
    expect((await call(upload({ key, meta: m, headers: h }))).status).toBe(200)
    for (let i = 0; i < 10; i++) expect((await call(upload({ key, meta: m, headers: h }))).status).toBe(200) // 10 replays
    const fresh: number[] = []
    for (let i = 0; i < 6; i++) fresh.push((await call(upload({ headers: h }))).status)
    expect(fresh).toEqual([200, 200, 200, 200, 200, 429]) // 1 + 5 new = 6 provider calls, then limited
    expect(fetchImpl).toHaveBeenCalledTimes(6)
  })
  it.each([
    'chrome-voice-minus60db.webm',
    'chrome-voice-minus80db.webm',
    'chrome-noise-minus70db.webm',
    'chrome-voice60-in-noise70.webm',
  ])('R03-02 quiet sound %s is never discarded as silence (goes to Sarvam)', async (f) => {
    const { call, fetchImpl } = setup()
    expect((await call(upload({ audio: fixture(f) }))).status).toBe(200)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('R03-03 without Cloudflare\'s CF-Connecting-IP (local dev) all callers share one bucket — limits still hold', async () => {
    const { call, fetchImpl } = setup(sarvam(), { limiter: new RateLimiter(6, 30) })
    for (let i = 0; i < 8; i++) await call(upload())
    expect(fetchImpl).toHaveBeenCalledTimes(6)
  })
  it('T10 finding: a wrong number from Sarvam (₹68,500 for ₹62,500) is passed through unchanged as text, never "corrected" or confirmed', async () => {
    const r = await setup(sarvam(200, { transcript: '68,500 रुपये 10 ग्राम का।' })).call(upload())
    const b = (await r.json()) as { transcript: string; drafts: unknown[]; warnings: unknown[] }
    expect(b.transcript).toBe('68,500 रुपये 10 ग्राम का।') // no hard-coded replacements
    // C4: the number is drafted exactly as heard (68500, not "corrected"), unconfirmed; the family checks it (C9)
    expect(b.drafts).toEqual([expect.objectContaining({ key: 'rate.price', value: '68500', confirmed: false })])
  })
})
