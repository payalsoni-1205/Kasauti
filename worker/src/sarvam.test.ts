import { describe, it, expect, vi } from 'vitest'
import { transcribe, fileNameFor, looksLikeNoSpeech, SARVAM_STT_URL, STT_MODEL } from './sarvam'

const KEY = 'sk_secret_value_123'
const audio = new Uint8Array([1, 2, 3, 4])
const reply = (status: number, body: unknown, raw = false) =>
  vi.fn(async () => new Response(raw ? (body as string) : JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>

describe('transcribe: request', () => {
  it('sends key header, model, mode, language and a named file', async () => {
    const f = reply(200, { transcript: 'नमस्ते' })
    await transcribe(audio, { apiKey: KEY, mime: 'audio/webm', fetchImpl: f })
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(SARVAM_STT_URL)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['api-subscription-key']).toBe(KEY)
    const form = init.body as FormData
    expect(form.get('model')).toBe(STT_MODEL)
    expect(form.get('mode')).toBe('codemix') // faster and keeps English words; chosen after the live run
    expect(form.get('language_code')).toBe('hi-IN')
    const file = form.get('file') as File
    expect(file.name).toBe('recording.webm')
    expect(file.size).toBe(4)
    expect(file.type).toBe('audio/webm')
  })
  it('passes language and mode through', async () => {
    const f = reply(200, { transcript: 'x' })
    await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', languageCode: 'unknown', mode: 'codemix', fetchImpl: f })
    const form = (f.mock.calls[0] as [string, RequestInit])[1].body as FormData
    expect(form.get('language_code')).toBe('unknown')
    expect(form.get('mode')).toBe('codemix')
  })
  it.each([
    ['audio/webm', 'recording.webm'],
    ['audio/ogg', 'recording.ogg'],
    ['audio/mp4', 'recording.m4a'],
    ['audio/mpeg', 'recording.mp3'],
    ['audio/wav', 'recording.wav'],
    ['audio/x-wav', 'recording.wav'],
    ['audio/aac', 'recording.aac'],
    ['audio/unknown', 'recording.webm'],
  ])('%s → %s', (mime, name) => expect(fileNameFor(mime)).toBe(name))
  it('trims whitespace around the key', async () => {
    const f = reply(200, { transcript: 'x' })
    await transcribe(audio, { apiKey: `  ${KEY}\n`, mime: 'audio/wav', fetchImpl: f })
    expect(((f.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>)['api-subscription-key']).toBe(KEY)
  })
})

describe('transcribe: results', () => {
  it('ok with language and request id', async () => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(200, { transcript: ' बारह  ग्राम ', language_code: 'hi-IN', request_id: 'abc' }) })
    expect(r).toEqual({ ok: true, transcript: 'बारह ग्राम', languageCode: 'hi-IN', requestId: 'abc' })
  })
  it('null language / id become null', async () => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(200, { transcript: '12 ग्राम', language_code: null, request_id: null }) })
    expect(r).toMatchObject({ ok: true, languageCode: null, requestId: null })
  })
  it('normalises Unicode to NFC (decomposed nukta → composed)', async () => {
    const decomposed = 'ज़ेवर 12 ग्राम' // ज + nukta
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(200, { transcript: decomposed }) })
    expect(r.ok && r.transcript).toBe(decomposed.normalize('NFC'))
  })
  it.each(['', '   ', '\n\t'])('empty transcript %j → NO_SPEECH', async (t) => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(200, { transcript: t }) })
    expect(r).toMatchObject({ ok: false, code: 'NO_SPEECH' })
  })
  it.each([
    [undefined, 'PROVIDER_NOT_CONFIGURED'],
    ['', 'PROVIDER_NOT_CONFIGURED'],
    ['   ', 'PROVIDER_NOT_CONFIGURED'],
  ])('key %j → %s and no network call', async (key, code) => {
    const f = reply(200, { transcript: 'x' })
    const r = await transcribe(audio, { apiKey: key, mime: 'audio/wav', fetchImpl: f })
    expect(r).toMatchObject({ ok: false, code })
    expect(f).not.toHaveBeenCalled()
  })
  it.each([
    [401, 'PROVIDER_AUTH', false],
    [403, 'PROVIDER_AUTH', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [400, 'AUDIO_REJECTED', false],
    [413, 'AUDIO_REJECTED', false],
    [422, 'AUDIO_REJECTED', false],
    [500, 'PROVIDER_UNAVAILABLE', true],
    [502, 'PROVIDER_UNAVAILABLE', true],
    [503, 'PROVIDER_UNAVAILABLE', true],
    [404, 'PROVIDER_UNAVAILABLE', true],
  ])('HTTP %i → %s (retryable %s)', async (status, code, retryable) => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(status, { error: 'x' }) })
    expect(r).toEqual({ ok: false, code, status, retryable })
  })
  it.each([
    ['not json', 'oops <html>', true],
    ['json without transcript', '{"text":"x"}', true],
    ['transcript not a string', '{"transcript":12}', true],
    ['json null', 'null', true],
    ['json array', '[]', true],
  ])('200 with %s → PROVIDER_BAD_RESPONSE', async (_n, body, raw) => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: reply(200, body, raw) })
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_BAD_RESPONSE' })
  })
  it('network error → PROVIDER_UNAVAILABLE with null status', async () => {
    const f = (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch
    expect(await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: f })).toEqual({ ok: false, code: 'PROVIDER_UNAVAILABLE', status: null, retryable: true })
  })
  it('times out a hanging provider', async () => {
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch
    const t0 = Date.now()
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/wav', fetchImpl: hang, timeoutMs: 50 })
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE', status: null })
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

describe('no-speech guard (live finding: silence → "हाँ।")', () => {
  it.each(['हाँ।', 'हां', 'जी', 'ok.', 'Yes!', 'हम्म', '...', 'ठीक है'])('%j → no speech', (t) => expect(looksLikeNoSpeech(t)).toBe(true))
  it.each(['12 ग्राम', '₹62500', '8%', '१२', 'दस ग्राम सोना है', 'प्योरिटी पता नहीं है', 'Five percent making charge'])('%j → speech', (t) =>
    expect(looksLikeNoSpeech(t)).toBe(false),
  )
  it('transcribe maps a filler-only reply to NO_SPEECH', async () => {
    const r = await transcribe(audio, { apiKey: KEY, mime: 'audio/webm', fetchImpl: reply(200, { transcript: 'हाँ।' }) })
    expect(r).toMatchObject({ ok: false, code: 'NO_SPEECH' })
  })
})
