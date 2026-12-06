import { describe, expect, it } from 'vitest'
import { createVoiceClient, parseExtraction } from './api'
import { DEMO_SAMPLES } from './fixtures'

const TOKEN = 'demo-token-ABCDEFGHIJKLMNOP-123'
const BASE = 'https://voice.example.test/'
const sample = DEMO_SAMPLES[1]!
const okBody = (docRev: number, extra: Record<string, unknown> = {}) => ({ ok: true, requestId: 'r1', docRev, transcript: sample.transcript, drafts: sample.drafts, unused: [], asks: [], refused: [], mapper: 'rules', warnings: [], ...extra })
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json', ...headers } })

function setup(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, token: string | null = TOKEN, timeouts = {}) {
  const calls: { url: string; init: RequestInit }[] = []
  let n = 0
  const client = createVoiceClient({
    baseUrl: BASE,
    getToken: () => token,
    newKey: () => `01KEY${String(++n).padStart(21, '0')}`,
    clientVersion: '0.1.0',
    timeouts,
    fetchImpl: (async (u: string, i: RequestInit) => {
      calls.push({ url: u, init: i })
      return fetchImpl(u, i)
    }) as typeof fetch,
  })
  return { client, calls }
}
const audio = () => new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: 'audio/webm' })
const META = { lang: 'hi-IN' as const, docRev: 3, consentId: '01JCONSENT0000000000000000' }

describe('voice client: the demo token', () => {
  it('goes only in the Authorization header — never the URL, never cookies or referrer', async () => {
    const { client, calls } = setup(async () => json(okBody(3)))
    const r = await client.extractAudio(audio(), META)
    expect(r.ok).toBe(true)
    const c = calls[0]!
    expect(c.url).toBe('https://voice.example.test/v1/extract/audio')
    expect(c.url).not.toContain(TOKEN)
    expect(new Headers(c.init.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`)
    expect(c.init.credentials).toBe('omit')
    expect(c.init.referrerPolicy).toBe('no-referrer')
    expect(c.init.cache).toBe('no-store')
  })
  it('missing token → no request at all', async () => {
    const { client, calls } = setup(async () => json(okBody(3)), null)
    const r = await client.extractText('भाव 62500', 3)
    expect(r).toMatchObject({ ok: false, code: 'no_token' })
    expect(calls).toHaveLength(0)
  })
  it('never appears in any error message', async () => {
    for (const f of [async () => { throw new TypeError('x') }, async () => new Response('<html>', { status: 500 }), async () => json({ ok: false, error: { code: 'bad_token', message: 'Demo token invalid.' } }, 401)]) {
      const { client } = setup(f)
      const r = await client.extractText('x', 0)
      expect(r.ok).toBe(false)
      expect(JSON.stringify(r)).not.toContain(TOKEN)
    }
  })
  it('health needs no token and sends none', async () => {
    const { client, calls } = setup(async () => json({ ok: true, service: 'kasauti-worker', extraction: 'disabled', tts: 'enabled' }), null)
    expect(await client.health()).toEqual({ ok: true, value: { extraction: false, tts: true } })
    expect(new Headers(calls[0]!.init.headers).has('Authorization')).toBe(false)
  })
})

describe('voice client: audio upload', () => {
  it('sends one audio part and one meta part with the exact meta fields', async () => {
    const { client, calls } = setup(async () => json(okBody(3)))
    await client.extractAudio(audio(), META)
    const form = calls[0]!.init.body as FormData
    expect(form.getAll('audio')).toHaveLength(1)
    expect((form.get('audio') as File).name).toBe('clip.webm')
    expect(JSON.parse(form.get('meta') as string)).toEqual({ lang: 'hi-IN', consentId: META.consentId, docRev: 3, clientVersion: '0.1.0' })
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toMatch(/^01KEY/)
  })
  it('a network failure is retried once with the SAME Idempotency-Key (never paid twice)', async () => {
    let n = 0
    const { client, calls } = setup(async () => (n++ === 0 ? Promise.reject(new TypeError('offline')) : json(okBody(3))))
    const r = await client.extractAudio(audio(), META)
    expect(r.ok).toBe(true)
    expect(calls).toHaveLength(2)
    const k = calls.map((c) => new Headers(c.init.headers).get('Idempotency-Key'))
    expect(k[0]).toBe(k[1])
  })
  it('two network failures → network error, only two tries', async () => {
    const { client, calls } = setup(async () => Promise.reject(new TypeError('offline')))
    expect(await client.extractAudio(audio(), META)).toMatchObject({ ok: false, code: 'network' })
    expect(calls).toHaveLength(2)
  })
  it('a timeout is not retried', async () => {
    const { client, calls } = setup((_u, init) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))), TOKEN, { audio: 20 })
    expect(await client.extractAudio(audio(), META)).toMatchObject({ ok: false, code: 'timeout' })
    expect(calls).toHaveLength(1)
  })
  it('each recording gets a new key', async () => {
    const { client, calls } = setup(async () => json(okBody(3)))
    await client.extractAudio(audio(), META)
    await client.extractAudio(audio(), META)
    const k = calls.map((c) => new Headers(c.init.headers).get('Idempotency-Key'))
    expect(k[0]).not.toBe(k[1])
  })
})

describe('voice client: answers', () => {
  it('worker errors keep their code, message and Retry-After', async () => {
    const { client } = setup(async () => json({ ok: false, requestId: 'r', error: { code: 'rate_limited', message: 'Too many recordings. Wait a minute, or type.' } }, 429, { 'Retry-After': '42' }))
    expect(await client.extractText('x', 0)).toEqual({ ok: false, code: 'rate_limited', message: 'Too many recordings. Wait a minute, or type.', retryAfterS: 42 })
  })
  it('a non-JSON error page → http_<status>, generic text (no provider body shown)', async () => {
    const { client } = setup(async () => new Response('<html>secret stack</html>', { status: 502 }))
    const r = await client.extractText('x', 0)
    expect(r).toMatchObject({ ok: false, code: 'http_502' })
    expect(JSON.stringify(r)).not.toContain('secret')
  })
  it('an answer for another docRev is refused', async () => {
    const { client } = setup(async () => json(okBody(2)))
    expect(await client.extractText('x', 3)).toMatchObject({ ok: false, code: 'bad_response' })
  })
  it('a 200 with a broken envelope is refused', async () => {
    for (const b of [null, [], { ok: false }, { ok: true, docRev: '3', transcript: 'x', drafts: [] }, { ok: true, docRev: 3, drafts: [] }]) {
      const { client } = setup(async () => json(b))
      expect(await client.extractText('x', 3)).toMatchObject({ ok: false, code: 'bad_response' })
    }
  })
  it('TTS must come back as audio/wav', async () => {
    const wav = setup(async () => new Response(new Uint8Array([82, 73, 70, 70]), { headers: { 'Content-Type': 'audio/wav' } }))
    const r = await wav.client.tts('बासठ हज़ार', 'hi-IN')
    expect(r.ok).toBe(true)
    expect(JSON.parse(wav.calls[0]!.init.body as string)).toEqual({ text: 'बासठ हज़ार', lang: 'hi-IN' })
    const html = setup(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))
    expect(await html.client.tts('x', 'hi-IN')).toMatchObject({ ok: false, code: 'bad_response' })
  })
})

describe('parseExtraction: drafts are checked one by one', () => {
  const base = sample.drafts[0]!
  const bad: [string, unknown][] = [
    ['confirmed true', { ...base, confirmed: true }],
    ['number value', { ...base, value: 18.45 }],
    ['exponent', { ...base, value: '1e3' }],
    ['commas', { ...base, value: '1,45,000' }],
    ['unknown key', { ...base, key: 'quote.secret' }],
    ['status', { ...base, status: 'confirmed' }],
    ['span past transcript', { ...base, span: { start: 0, end: 9999, text: 'x' } }],
    ['span backwards', { ...base, span: { start: 5, end: 2, text: 'x' } }],
    ['not an object', 'drop table'],
    ['missing confirmed', (({ confirmed: _c, ...rest }) => rest)(base)],
  ]
  for (const [name, d] of bad) {
    it(`drops: ${name}`, () => {
      const r = parseExtraction(okBody(0, { drafts: [d, base] }))
      expect(r.ok && r.value.drafts.length).toBe(1)
      expect(r.ok && r.value.dropped).toBe(1)
    })
  }
  it('unknown extra fields on a draft are not passed on', () => {
    const r = parseExtraction(okBody(0, { drafts: [{ ...base, evil: '<img onerror=x>' }] }))
    expect(r.ok && 'evil' in r.value.drafts[0]!).toBe(false)
  })
  it('every demo sample parses with nothing dropped', () => {
    for (const s of DEMO_SAMPLES) {
      const r = parseExtraction({ ok: true, docRev: 0, transcript: s.transcript, drafts: s.drafts })
      expect(r.ok && r.value.dropped).toBe(0)
    }
  })
})

