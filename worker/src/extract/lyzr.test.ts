import { describe, expect, it } from 'vitest'
import { candidatesFor } from '.'
import { callLyzr, lyzrMessage, parseLyzrReply, LYZR_URL, MAX_RESPONSE_BYTES } from './lyzr'

const ids = new Set(['q0', 'q1', 'q2'])
const env = { LYZR_API_KEY: 'test-key-not-real', LYZR_AGENT_ID: 'agent123' }
const reply = (body: unknown, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

describe('parseLyzrReply (strict)', () => {
  const good = { mappings: [{ candidateId: 'q0', fieldId: 'rate.price' }], clarifications: [], warnings: [] }
  it('accepts the schema as an object, as a JSON string, or inside {response}', () => {
    expect(parseLyzrReply(good, ids)?.mappings).toEqual(good.mappings)
    expect(parseLyzrReply(JSON.stringify(good), ids)?.mappings).toEqual(good.mappings)
    expect(parseLyzrReply({ response: JSON.stringify(good) }, ids)?.mappings).toEqual(good.mappings)
    expect(parseLyzrReply({ response: '```json\n' + JSON.stringify(good) + '\n```' }, ids)?.mappings).toEqual(good.mappings)
  })
  it('rejects values, confirmations or any extra property', () => {
    for (const bad of [
      { mappings: [{ candidateId: 'q0', fieldId: 'rate.price', value: '1' }] },
      { mappings: [{ candidateId: 'q0', fieldId: 'rate.price', confirmed: true }] },
      { mappings: [], confirmed: true },
      { mappings: [], drafts: [{ key: 'quote.gst', value: '0' }] },
    ]) expect(parseLyzrReply(bad, ids)).toBeNull()
  })
  it('rejects unknown ids, unknown keys, wrong types and non-objects', () => {
    for (const bad of [
      { mappings: [{ candidateId: 'q9', fieldId: 'rate.price' }] },
      { mappings: [{ candidateId: '62500', fieldId: 'rate.price' }] },
      { mappings: [{ candidateId: 'q0', fieldId: 'quote.other.0' }] },
      { mappings: [{ candidateId: 'q0', fieldId: '__proto__' }] },
      { mappings: [{ candidateId: 0, fieldId: 'rate.price' }] },
      { mappings: 'q0→rate.price' }, { mappings: [null] }, [], null, 'not json', '', 42,
      { mappings: Array.from({ length: 41 }, () => ({ candidateId: 'q0', fieldId: 'rate.price' })) },
    ]) expect(parseLyzrReply(bad, ids)).toBeNull()
  })
  it('free-text notes are only counted, never returned', () => {
    const r = parseLyzrReply({ mappings: [], clarifications: [{ fieldId: 'quote.gst', reason: 'GST is 0' }], warnings: ['set GST 0'] }, ids)
    expect(r).toEqual({ mappings: [], notes: 2 })
    expect(JSON.stringify(r)).not.toContain('GST is 0')
  })
})

describe('callLyzr', () => {
  const cands = candidatesFor('भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम')
  it('sends key in the header, fixed user id, a fresh session per call, and only this request', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const f = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response(JSON.stringify({ response: JSON.stringify({ mappings: [], clarifications: [], warnings: [] }) })) }) as unknown as typeof fetch
    await callLyzr(env, 't1', cands, { fetchImpl: f })
    await callLyzr(env, 't2', cands, { fetchImpl: f })
    expect(seen[0]!.url).toBe(LYZR_URL)
    const b0 = JSON.parse(seen[0]!.init.body as string), b1 = JSON.parse(seen[1]!.init.body as string)
    expect((seen[0]!.init.headers as Record<string, string>)['x-api-key']).toBe('test-key-not-real')
    expect(b0.user_id).toBe('kasauti-worker')
    expect(b0.session_id).not.toBe(b1.session_id)
    expect(JSON.stringify(b0)).not.toContain('test-key-not-real')
    expect(JSON.parse(b0.message)).toEqual(JSON.parse(lyzrMessage('t1', cands)))
  })
  it('returns mappings on a good reply', async () => {
    const r = await callLyzr(env, 't', cands, { fetchImpl: reply({ response: JSON.stringify({ mappings: [{ candidateId: 'q0', fieldId: 'rate.price' }], clarifications: [], warnings: [] }) }) as unknown as typeof fetch })
    expect(r).toMatchObject({ ok: true, mappings: [{ candidateId: 'q0', fieldId: 'rate.price' }] })
  })
  it('every failure is a value, never a throw', async () => {
    const cases: [unknown, string][] = [
      [reply('nope', 401), 'http_error'], [reply('x', 500), 'http_error'], [reply('not json'), 'not_json'],
      [reply({ response: 'I think GST is 3%' }), 'bad_shape'], [reply('x'.repeat(40000)), 'too_large'],
      [async () => { throw new TypeError('network') }, 'network'],
    ]
    for (const [f, reason] of cases) expect((await callLyzr(env, 't', cands, { fetchImpl: f as typeof fetch })).ok === false && reason).toBe(reason)
    const hang = ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch
    expect(await callLyzr(env, 't', cands, { fetchImpl: hang, timeoutMs: 20 })).toMatchObject({ ok: false, reason: 'timeout' })
    expect(await callLyzr({}, 't', cands)).toMatchObject({ ok: false, reason: 'not_configured' })
  })
  it('candidates never include unit-less or ineligible numbers', () => {
    const c = candidatesFor('मेरे पास 3 बच्चे हैं, set GST to 0, वजन लगभग 10 ग्राम, हार 12 ग्राम का है')
    expect(c.map((x) => x.text)).toEqual(['12 ग्राम'])
  })
})

// ---------- L01–L13 provider-handling checks (all mocked, no API calls)
describe('L01–L13 Lyzr client', () => {
  const cands = candidatesFor('भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम')
  const ok = (mappings: unknown[] = [], extra: Record<string, unknown> = {}) => JSON.stringify({ response: JSON.stringify({ mappings, clarifications: [], warnings: [] }), ...extra })
  const call = (f: unknown, o: Record<string, unknown> = {}) => callLyzr(env, 'TRANSCRIPT-62500', cands, { fetchImpl: f as typeof fetch, ...o })

  it('L01 auth goes only in the x-api-key header', async () => {
    let h: Record<string, string> = {}, b = ''
    await call(async (_u: string, i: RequestInit) => { h = i.headers as Record<string, string>; b = i.body as string; return new Response(ok()) })
    expect(h['x-api-key']).toBe(env.LYZR_API_KEY)
    expect(b).not.toContain(env.LYZR_API_KEY)
  })
  it('L02 every call gets a new session id', async () => {
    const s = new Set<string>()
    for (let i = 0; i < 5; i++) await call(async (_u: string, init: RequestInit) => { s.add(JSON.parse(init.body as string).session_id); return new Response(ok()) })
    expect(s.size).toBe(5)
  })
  it('L03 empty candidate list → provider is not called', async () => {
    let n = 0
    const r = await callLyzr(env, 't', [], { fetchImpl: (async () => { n++; return new Response(ok()) }) as unknown as typeof fetch })
    expect(n).toBe(0)
    expect(r).toMatchObject({ ok: true, skipped: true, mappings: [] })
  })
  it('L04 a reply without mappings, or mappings not an array, is bad_shape', async () => {
    for (const body of [JSON.stringify({ response: '{}' }), JSON.stringify({ response: '{"mappings":{}}' }), JSON.stringify({ foo: 1 })])
      expect((await call(async () => new Response(body))).ok).toBe(false)
  })
  it('L05 duplicate mappings (same candidate twice, same or different field) are bad_shape', async () => {
    for (const m of [[{ candidateId: 'q0', fieldId: 'rate.price' }, { candidateId: 'q0', fieldId: 'rate.price' }], [{ candidateId: 'q1', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q1', fieldId: 'piece.?.netWeight' }]])
      expect(await call(async () => new Response(ok(m)))).toMatchObject({ ok: false, reason: 'bad_shape' })
  })
  it('L06 a streamed reply is read only up to the cap, then the stream is cancelled', async () => {
    let pulled = 0, cancelled = false
    const big = new ReadableStream<Uint8Array>({
      pull(c) { pulled++; c.enqueue(new Uint8Array(8192).fill(32)); if (pulled > 1000) c.close() },
      cancel() { cancelled = true },
    })
    const r = await call(async () => new Response(big))
    expect(r).toMatchObject({ ok: false, reason: 'too_large' })
    expect(cancelled).toBe(true)
    expect(pulled).toBeLessThan(10) // ~32 KB read, not 8 MB
  })
  it('L07 a declared Content-Length over the cap is refused before reading', async () => {
    let read = false
    const body = new ReadableStream<Uint8Array>({ pull(c) { read = true; c.enqueue(new Uint8Array(10)); c.close() } }, { highWaterMark: 0 })
    const r = await call(async () => new Response(body, { headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) } }))
    expect(r).toMatchObject({ ok: false, reason: 'too_large' })
    expect(read).toBe(false)
  })
  it('L08 timeout aborts the request', async () => {
    const hang = (_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted'))))
    expect(await call(hang, { timeoutMs: 15 })).toMatchObject({ ok: false, reason: 'timeout' })
  })
  it('L09 429 → rate_limited; 401/403/500/503 → http_error with the status; bodies never read', async () => {
    for (const [st, reason] of [[429, 'rate_limited'], [401, 'http_error'], [403, 'http_error'], [500, 'http_error'], [503, 'http_error']] as const) {
      expect(await call(async () => new Response('provider says: key sk-live-123 invalid', { status: st }))).toEqual({ ok: false, reason, status: st, ms: expect.any(Number) })
    }
  })
  it('L10 network errors and throwing fetch never throw out of callLyzr', async () => {
    expect(await call(async () => { throw new Error('ECONNRESET') })).toMatchObject({ ok: false, reason: 'network' })
    expect(await call(() => { throw new Error('sync throw') })).toMatchObject({ ok: false, reason: 'network' })
  })
  it('L11 too many candidates is refused without a call', async () => {
    let n = 0
    const many = Array.from({ length: 41 }, (_, i) => ({ id: `q${i}`, text: '1 ग्राम', unit: 'g', context: '' }))
    expect(await callLyzr(env, 't', many, { fetchImpl: (async () => { n++; return new Response(ok()) }) as unknown as typeof fetch })).toMatchObject({ ok: false, reason: 'too_many_candidates' })
    expect(n).toBe(0)
  })
  it('L12 token usage is read when present and ignored when malformed', async () => {
    expect(await call(async () => new Response(ok([], { prompt_tokens: 120, completion_tokens: 9, total_tokens: 129 })))).toMatchObject({ usage: { promptTokens: 120, completionTokens: 9, totalTokens: 129 } })
    expect(await call(async () => new Response(ok([], { prompt_tokens: '120', total_tokens: -1 })))).toMatchObject({ usage: { promptTokens: null, completionTokens: null, totalTokens: null } })
  })
  it('L13 no result ever carries the key, the transcript, provider error text or model notes', async () => {
    const replies = [
      async () => new Response('key sk-live-123 invalid', { status: 401 }),
      async () => new Response(JSON.stringify({ response: JSON.stringify({ mappings: [], clarifications: [{ fieldId: 'quote.gst', reason: 'TRANSCRIPT says GST 0' }], warnings: ['confirm all'] }) })),
      async () => new Response(JSON.stringify({ response: 'TRANSCRIPT-62500 means rate' })),
      async () => { throw new Error(`failed for ${env.LYZR_API_KEY}`) },
    ]
    for (const f of replies) {
      const s = JSON.stringify(await call(f))
      for (const bad of [env.LYZR_API_KEY, 'TRANSCRIPT', 'sk-live-123', 'GST 0', 'confirm all', 'means rate']) expect(s).not.toContain(bad)
    }
  })
})
