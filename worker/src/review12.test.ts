/**
 * Astra review 12: provider deadlines that hold even when the body stalls (R12-B01/B02), L02 / L07 end-to-end,
 * and the shadow-mode Lyzr credit guard.
 */
import { describe, expect, it, vi } from 'vitest'
import { transcribe, MAX_STT_RESPONSE_BYTES } from './sarvam'
import { callLyzr } from './extract/lyzr'
import { buildDrafts, candidatesFor } from './extract'
import { parseQuantities } from './numbers'
import { parseLyzrReply } from './extract/lyzr'
import { makeHandler, ShadowBudget } from './index'
import { IdempotencyStore, RateLimiter } from './guards'
import type { Env } from './env'
import { edgeAllow, fixture, ulid, wav } from '../test/helpers'

/** A body that never sends data and ignores cancel/abort entirely. */
const stalledBody = () => new ReadableStream<Uint8Array>({ pull() { return new Promise(() => {}) } }, { highWaterMark: 0 })
/** A fetch that never resolves and ignores its abort signal. */
const deafFetch = (() => new Promise(() => {})) as unknown as typeof fetch
const within = async <T>(p: Promise<T>, ms: number) => {
  const t0 = Date.now()
  const r = await Promise.race([p, new Promise<'HUNG'>((res) => setTimeout(() => res('HUNG'), ms))])
  return { r, took: Date.now() - t0 }
}

describe('R12-B01 Sarvam: one deadline for headers AND body', () => {
  const audio = wav(1)
  it('headers arrive, body stalls (and ignores abort) → settles at the deadline as PROVIDER_UNAVAILABLE', async () => {
    const f = (async () => new Response(stalledBody(), { status: 200 })) as unknown as typeof fetch
    const { r, took } = await within(transcribe(audio, { apiKey: 'k', mime: 'audio/wav', fetchImpl: f, timeoutMs: 60 }), 2000)
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE', retryable: true })
    expect(took).toBeLessThan(1000)
  })
  it('fetch that never resolves and ignores the signal still settles', async () => {
    const { r } = await within(transcribe(audio, { apiKey: 'k', mime: 'audio/wav', fetchImpl: deafFetch, timeoutMs: 60 }), 2000)
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE' })
  })
  it('body larger than the cap → PROVIDER_BAD_RESPONSE, stream cancelled', async () => {
    let cancelled = false
    const big = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(16384).fill(32)) }, cancel() { cancelled = true } })
    const r = await transcribe(audio, { apiKey: 'k', mime: 'audio/wav', fetchImpl: (async () => new Response(big)) as unknown as typeof fetch })
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_BAD_RESPONSE' })
    expect(cancelled).toBe(true)
    const declared = (async () => new Response('{}', { headers: { 'content-length': String(MAX_STT_RESPONSE_BYTES + 1) } })) as unknown as typeof fetch
    expect(await transcribe(audio, { apiKey: 'k', mime: 'audio/wav', fetchImpl: declared })).toMatchObject({ ok: false, code: 'PROVIDER_BAD_RESPONSE' })
  })
  it('error bodies are never read', async () => {
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull(c) { read = true; c.enqueue(new TextEncoder().encode('key sk-123 bad')); c.close() } }, { highWaterMark: 0 })
    const r = await transcribe(audio, { apiKey: 'k', mime: 'audio/wav', fetchImpl: (async () => new Response(body, { status: 403 })) as unknown as typeof fetch })
    expect(r).toMatchObject({ ok: false, code: 'PROVIDER_AUTH', status: 403 })
    expect(read).toBe(false)
  })
  it('the endpoint answers within the deadline when Sarvam stalls mid-body', async () => {
    const f = vi.fn(async () => new Response(stalledBody())) as unknown as typeof fetch
    const h = makeHandler({ fetchImpl: f, limiter: new RateLimiter(100, 100), idem: new IdempotencyStore(), sttTimeoutMs: 80 })
    const env: Env = { EXTRACTION_ENABLED: 'true', DEMO_TOKEN: 'demo-token-0123456789abcdef', DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z', SARVAM_API_KEY: 'k', ...edgeAllow() }
    const form = new FormData()
    form.append('audio', new Blob([fixture('tone-3s.webm')], { type: 'audio/webm' }), 'r.webm')
    form.append('meta', JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: '0.1.0' }))
    const req = new Request('https://w/v1/extract/audio', { method: 'POST', body: form, headers: { Authorization: 'Bearer demo-token-0123456789abcdef', 'Idempotency-Key': ulid() } })
    const { r, took } = await within(h.fetch!(req as never, env, {} as never) as Promise<Response>, 3000)
    expect(r).not.toBe('HUNG')
    const res = r as Response
    expect(res.status).toBe(504)
    expect(took).toBeLessThan(2000)
    expect(await res.text()).not.toContain('sk-')
  })
})

describe('R12-B02 Lyzr: deadline holds even when the transport ignores abort', () => {
  const env = { LYZR_API_KEY: 'lyzr-key-not-real', LYZR_AGENT_ID: 'a1' }
  const cands = candidatesFor('भाव 62500 रुपये 10 ग्राम का है')
  it('headers arrive, body stalls and ignores cancel → timeout at the deadline', async () => {
    const f = (async () => new Response(stalledBody())) as unknown as typeof fetch
    const { r, took } = await within(callLyzr(env, 't', cands, { fetchImpl: f, timeoutMs: 60 }), 2000)
    expect(r).toMatchObject({ ok: false, reason: 'timeout' })
    expect(took).toBeLessThan(1000)
  })
  it('fetch that never resolves and ignores the signal → timeout', async () => {
    const { r } = await within(callLyzr(env, 't', cands, { fetchImpl: deafFetch, timeoutMs: 60 }), 2000)
    expect(r).toMatchObject({ ok: false, reason: 'timeout' })
  })
})

// ---------- L02 / L07 end-to-end, and the credit guard
const TOKEN = 'demo-token-0123456789abcdef'
const T = 'भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम, बनवाई 12 प्रतिशत, GST 3 प्रतिशत'
const env: Env = { EXTRACTION_ENABLED: 'true', DEMO_TOKEN: TOKEN, DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z', SARVAM_API_KEY: 'k', LYZR_API_KEY: 'lk', LYZR_AGENT_ID: 'a', LYZR_SHADOW: 'true', ...edgeAllow() }
function setup(lyzr: () => Response, budget = new ShadowBudget()) {
  const calls = { lyzr: 0 }
  const f = vi.fn(async (url: string) => {
    if (String(url).includes('lyzr')) { calls.lyzr++; return lyzr() }
    return new Response(JSON.stringify({ transcript: T, language_code: 'hi-IN' }))
  }) as unknown as typeof fetch
  const logs: string[] = []
  const waits: Promise<unknown>[] = []
  const h = makeHandler({ fetchImpl: f, limiter: new RateLimiter(1000, 1000), ingressLimiter: new RateLimiter(1000, 1000), idem: new IdempotencyStore(), log: (l) => logs.push(l), shadowBudget: budget, newId: () => 'r' })
  const call = (e: Env = env) => {
    const form = new FormData()
    form.append('audio', new Blob([fixture('tone-3s.webm')], { type: 'audio/webm' }), 'r.webm')
    form.append('meta', JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: '0.1.0' }))
    return h.fetch!(new Request('https://w/v1/extract/audio', { method: 'POST', body: form, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid() } }) as never, e, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as never)
  }
  return { call, calls, logs, settle: () => Promise.all(waits) }
}

describe('L02 expired / revoked Lyzr key: the family still gets the rule drafts', () => {
  for (const status of [401, 403]) it(`Lyzr ${status}`, async () => {
    const ref = await (await setup(() => new Response('{}')).call({ ...env, LYZR_SHADOW: 'false' })).json() as { drafts: unknown[] }
    const s = setup(() => new Response('key revoked', { status }))
    const r = await s.call()
    expect(r.status).toBe(200)
    expect(((await r.json()) as { drafts: unknown[] }).drafts).toEqual(ref.drafts)
    await s.settle()
    expect(JSON.parse(s.logs[0]!)).toMatchObject({ outcome: 'http_error', httpStatus: status })
    expect(s.logs[0]).not.toContain('revoked')
  })
})

describe('L07 two different candidates for one field', () => {
  it('the parser accepts them (it is not its job to judge), the validator makes both conflict', () => {
    const t = 'GST 3 percent. GST 5 percent.'
    const parsed = parseLyzrReply({ mappings: [{ candidateId: 'q0', fieldId: 'quote.gst' }, { candidateId: 'q1', fieldId: 'quote.gst' }], clarifications: [], warnings: [] }, new Set(['q0', 'q1']))
    expect(parsed?.mappings).toHaveLength(2)
    const d = buildDrafts(parseQuantities(t), parsed!.mappings, 'lyzr').drafts
    expect(d.map((x) => [x.value, x.status])).toEqual([['3', 'conflict'], ['5', 'conflict']])
  })
  it('same value twice for one field from two candidates → one draft, repeated', () => {
    const t = 'GST 3 percent. हाँ GST 3 प्रतिशत'
    const d = buildDrafts(parseQuantities(t), [{ candidateId: 'q0', fieldId: 'quote.gst' }, { candidateId: 'q1', fieldId: 'quote.gst' }], 'lyzr').drafts
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ status: 'ready', issues: expect.arrayContaining(['repeated']) })
  })
})

describe('Lyzr credit guard (shadow mode)', () => {
  const good = () => new Response(JSON.stringify({ response: JSON.stringify({ mappings: [], clarifications: [], warnings: [] }) }))
  it('at most LYZR_SHADOW_MAX_PER_HOUR calls; then no call, a metric line, and the same answer', async () => {
    const s = setup(good)
    const e = { ...env, LYZR_SHADOW_MAX_PER_HOUR: '2' }
    for (let i = 0; i < 4; i++) expect((await s.call(e)).status).toBe(200)
    await s.settle()
    expect(s.calls.lyzr).toBe(2)
    expect(s.logs.filter((l) => l.includes('budget_exhausted'))).toHaveLength(2)
  })
  it('default is 20 per hour; 0 means never; junk falls back to 20; the window rolls', () => {
    let now = 0
    const b = new ShadowBudget(() => now)
    let n = 0
    for (let i = 0; i < 30; i++) if (b.take(20)) n++
    expect(n).toBe(20)
    now = 3_600_001
    expect(b.take(20)).toBe(true)
    expect(new ShadowBudget().take(0)).toBe(false)
  })
  it('LYZR_SHADOW_MAX_PER_HOUR=0 → Lyzr never called', async () => {
    const s = setup(good)
    await s.call({ ...env, LYZR_SHADOW_MAX_PER_HOUR: '0' }); await s.settle()
    expect(s.calls.lyzr).toBe(0)
  })
  it('junk value falls back to the default (20), never "unlimited"', async () => {
    const s = setup(good)
    const e = { ...env, LYZR_SHADOW_MAX_PER_HOUR: 'lots' }
    for (let i = 0; i < 22; i++) await s.call(e)
    await s.settle()
    expect(s.calls.lyzr).toBe(20)
  })
})
