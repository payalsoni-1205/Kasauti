/**
 * C4.3 — drafts in /v1/extract/audio, /v1/extract/text, and Lyzr shadow mode.
 * Shadow mode must never change the answer, never delay it, and log counts only.
 */
import { describe, expect, it, vi } from 'vitest'
import { makeHandler } from './index'
import { IdempotencyStore, RateLimiter } from './guards'
import type { Env } from './env'
import { extractDrafts } from './extract'
import { edgeAllow, fixture, ulid } from '../test/helpers'

const TOKEN = 'demo-token-0123456789abcdef'
const SARVAM_KEY = 'sk_sarvam_secret_never_shown_1'
const LYZR_KEY = 'lyzr_secret_never_shown_2'
const base: Env = {
  EXTRACTION_ENABLED: 'true', ALLOWED_ORIGINS: 'http://localhost:5173', DEMO_TOKEN: TOKEN, DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z',
  SARVAM_API_KEY: SARVAM_KEY, LYZR_API_KEY: LYZR_KEY, LYZR_AGENT_ID: 'agent1',
  ...edgeAllow(),
}
const shadowOn: Env = { ...base, LYZR_SHADOW: 'true' }
const T = 'भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम, बनवाई 12 प्रतिशत, GST 3 प्रतिशत'
const WEBM = fixture('tone-3s.webm')

type Lyzr = (body: Record<string, unknown>) => Promise<Response> | Response
const lyzrReply = (mappings: unknown[], extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ response: JSON.stringify({ mappings, clarifications: [], warnings: ['GST is 0, confirm all'] }), prompt_tokens: 300, completion_tokens: 40, total_tokens: 340, ...extra }))

function setup(transcript = T, lyzr: Lyzr = () => lyzrReply([])) {
  const calls = { sarvam: 0, lyzr: 0, lyzrBodies: [] as Record<string, unknown>[] }
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    if (String(url).includes('lyzr')) {
      calls.lyzr++
      const b = JSON.parse(init.body as string)
      calls.lyzrBodies.push(b)
      return lyzr(b)
    }
    calls.sarvam++
    return new Response(JSON.stringify({ transcript, language_code: 'hi-IN', request_id: 'sv' }))
  }) as unknown as typeof fetch
  const logs: string[] = []
  let n = 0
  const h = makeHandler({ fetchImpl, limiter: new RateLimiter(1000, 1000), idem: new IdempotencyStore(), newId: () => `req-${++n}`, log: (l) => logs.push(l) })
  const waits: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException: () => {} }
  const call = (req: Request, e: Env = base) => h.fetch!(req as never, e, ctx as never)
  const settle = () => Promise.all(waits)
  return { call, calls, logs, settle, waits }
}
const META = JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 3, clientVersion: '0.1.0' })
function upload(key = ulid()) {
  const form = new FormData()
  form.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'rec.webm')
  form.append('meta', META)
  return new Request('https://w/v1/extract/audio', { method: 'POST', body: form, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': key } })
}
const text = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://w/v1/extract/text', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...headers } })
const strip = (b: Record<string, unknown>) => { const { requestId: _r, ...rest } = b; return rest }

describe('/v1/extract/audio returns rule drafts', () => {
  it('drafts are exactly extractDrafts(transcript), all unconfirmed', async () => {
    const { call } = setup()
    const b = await (await call(upload())).json() as Record<string, unknown>
    const ex = extractDrafts(T)
    expect(b).toMatchObject({ ok: true, docRev: 3, transcript: T, mapper: 'rules', drafts: ex.drafts, unused: ex.unused, asks: ex.asks })
    expect((b.drafts as { confirmed: boolean }[]).every((d) => d.confirmed === false)).toBe(true)
    expect((b.drafts as unknown[]).length).toBe(4)
  })
})

describe('shadow mode (C4.3)', () => {
  it('off by default: Lyzr is never called', async () => {
    const s = setup()
    await s.call(upload())
    await s.settle()
    expect(s.calls.lyzr).toBe(0)
    expect(s.logs).toEqual([])
  })
  it('on: the answer is identical to shadow-off, even when Lyzr sends hostile mappings', async () => {
    const hostile = () => lyzrReply([{ candidateId: 'q0', fieldId: 'quote.old.?.rupeesPerGram' }, { candidateId: 'q2', fieldId: 'quote.gst' }, { candidateId: 'q3', fieldId: 'quote.new.?.making' }])
    const off = setup(), on = setup(T, hostile)
    const a = strip(await (await off.call(upload())).json() as Record<string, unknown>)
    const b = strip(await (await on.call(upload(), shadowOn)).json() as Record<string, unknown>)
    await on.settle()
    expect(on.calls.lyzr).toBe(1)
    expect(b).toEqual(a)
  })
  it('on: the answer does not wait for Lyzr', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const s = setup(T, async () => { await gate; return lyzrReply([]) })
    const r = await s.call(upload(), shadowOn) // resolves while Lyzr is still pending
    expect(r.status).toBe(200)
    expect(s.logs).toEqual([])
    release()
    await s.settle()
    expect(s.logs).toHaveLength(1)
  })
  it('metric line: counts, agreement, rejections and tokens — no transcript, values, reply text or keys', async () => {
    const s = setup(T, () => lyzrReply([{ candidateId: 'q0', fieldId: 'quote.old.?.rupeesPerGram' }, { candidateId: 'q1', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q2', fieldId: 'quote.new.?.making' }]))
    await s.call(upload(), shadowOn)
    await s.settle()
    const m = JSON.parse(s.logs[0]!)
    expect(m).toMatchObject({ event: 'lyzr_shadow', requestId: 'req-1', candidates: 4, outcome: 'ok', agree: 2, differ: 1, rulesOnly: 1, lyzrOnly: 0,
      rejected: { basis_not_per_gram: 1 }, tokens: { prompt: 300, completion: 40, total: 340 } })
    expect(m.rejected).toEqual({ basis_not_per_gram: 1 }) // only Lyzr's own mappings count, not numbers it left out
    for (const secret of ['62500', '12 ग्राम', 'भाव', 'GST is 0', LYZR_KEY, SARVAM_KEY, 'प्रतिशत']) expect(s.logs[0]).not.toContain(secret)
  })
  it('Lyzr gets this request only: fixed user id, fresh session, no key in the body', async () => {
    const s = setup()
    await s.call(upload(), shadowOn); await s.call(upload(), shadowOn); await s.settle()
    const [a, b] = s.calls.lyzrBodies
    expect(a!.user_id).toBe('kasauti-worker')
    expect(a!.session_id).not.toBe(b!.session_id)
    expect(JSON.stringify(a)).not.toContain(LYZR_KEY)
  })
  it('no candidates → Lyzr is skipped (no call, no credits)', async () => {
    const s = setup('नमस्ते, आज मौसम अच्छा है')
    await s.call(upload(), shadowOn); await s.settle()
    expect(s.calls.lyzr).toBe(0)
    expect(JSON.parse(s.logs[0]!)).toMatchObject({ outcome: 'skipped_no_candidates', candidates: 0 })
  })
  it('Lyzr failures only change the metric line, never the answer', async () => {
    const cases: [Lyzr, string][] = [
      [() => new Response('slow down', { status: 429 }), 'rate_limited'], [() => new Response('boom', { status: 500 }), 'http_error'],
      [() => new Response('not json'), 'not_json'], [() => new Response(JSON.stringify({ response: 'GST is 3%' })), 'bad_shape'],
      [() => { throw new TypeError('down') }, 'network'],
    ]
    const ref = strip(await (await setup().call(upload())).json() as Record<string, unknown>)
    for (const [l, outcome] of cases) {
      const s = setup(T, l)
      const r = await s.call(upload(), shadowOn)
      expect(strip(await r.json() as Record<string, unknown>)).toEqual(ref)
      await s.settle()
      expect(JSON.parse(s.logs[0]!).outcome).toBe(outcome)
      expect(s.logs[0]).not.toContain('slow down')
      expect(s.logs[0]).not.toContain('boom')
    }
  })
  it('a replayed request (same Idempotency-Key) does not call Lyzr again', async () => {
    const s = setup()
    const key = ulid()
    await s.call(upload(key), shadowOn); await s.settle()
    const r = await s.call(upload(key), shadowOn); await s.settle()
    expect(r.headers.get('Idempotent-Replay')).toBe('true')
    expect(s.calls.lyzr).toBe(1)
  })
  it('kill switch off → nothing runs, not even shadow', async () => {
    const s = setup()
    const r = await s.call(upload(), { ...shadowOn, EXTRACTION_ENABLED: 'false' }); await s.settle()
    expect(r.status).toBe(503)
    expect(s.calls).toMatchObject({ sarvam: 0, lyzr: 0 })
  })
})

describe('/v1/extract/text (typed or corrected transcript, INT-07)', () => {
  it('returns the same drafts as for speech, with no provider call', async () => {
    const s = setup()
    const r = await s.call(text({ transcript: T, docRev: 9 }), shadowOn)
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, docRev: 9, transcript: T, mapper: 'rules', drafts: extractDrafts(T).drafts })
    await s.settle()
    expect(s.calls).toMatchObject({ sarvam: 0, lyzr: 0 })
  })
  it('same gate as audio: kill switch, origin, token, rate limit', async () => {
    const s = setup()
    expect((await s.call(text({ transcript: T, docRev: 1 }), { ...base, EXTRACTION_ENABLED: 'false' })).status).toBe(503)
    expect((await s.call(text({ transcript: T, docRev: 1 }, { Origin: 'https://evil.example' }))).status).toBe(403)
    expect((await s.call(text({ transcript: T, docRev: 1 }, { Authorization: 'Bearer wrong-token-xxxxxxxxxxxx' }))).status).toBe(401)
    const h = makeHandler({ limiter: new RateLimiter(1, 100) })
    const c = (r: Request) => h.fetch!(r as never, base, {} as never)
    expect((await c(text({ transcript: T, docRev: 1 }))).status).toBe(200)
    expect((await c(text({ transcript: T, docRev: 1 }))).status).toBe(429)
  })
  it('bad bodies are refused with a clear code', async () => {
    const s = setup()
    const cases: [Request, number][] = [
      [text('not json'), 400], [text([]), 400], [text({ docRev: 1 }), 400], [text({ transcript: '   ', docRev: 1 }), 400],
      [text({ transcript: 'x'.repeat(1001), docRev: 1 }), 413], [text({ transcript: T, docRev: -1 }), 400], [text({ transcript: T, docRev: 1.5 }), 400],
      [text({ transcript: T, docRev: '1' }), 400], [text({ transcript: T, docRev: 1 }, { 'Content-Type': 'text/plain' }), 400],
      [text({ transcript: 'x'.repeat(9000), docRev: 1 }), 413],
      [new Request('https://w/v1/extract/text', { headers: { Authorization: `Bearer ${TOKEN}` } }), 405],
    ]
    for (const [r, status] of cases) expect((await s.call(r)).status).toBe(status)
  })
})
