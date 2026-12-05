import { describe, it, expect } from 'vitest'
import { RateLimiter, IdempotencyStore, readCapped, sha256Hex, ULID_RE } from './guards'

describe('RateLimiter (best effort, per instance)', () => {
  it('allows up to the per-client limit per minute, then asks to wait', () => {
    const r = new RateLimiter(3, 100)
    const t = 1_000_000
    expect([r.take('a', t), r.take('a', t + 1), r.take('a', t + 2)]).toEqual([0, 0, 0])
    const wait = r.take('a', t + 3)
    expect(wait).toBeGreaterThan(55)
    expect(wait).toBeLessThanOrEqual(60)
  })
  it('window slides: allowed again after 60 s', () => {
    const r = new RateLimiter(1, 100)
    expect(r.take('a', 0)).toBe(0)
    expect(r.take('a', 59_000)).toBeGreaterThan(0)
    expect(r.take('a', 60_001)).toBe(0)
  })
  it('refused attempts do not extend the wait', () => {
    const r = new RateLimiter(1, 100)
    r.take('a', 0)
    for (let i = 1; i < 50; i++) r.take('a', i * 1000)
    expect(r.take('a', 60_001)).toBe(0)
  })
  it('clients are independent; the global cap still applies', () => {
    const r = new RateLimiter(5, 3)
    expect(['a', 'b', 'c'].map((c) => r.take(c, 0))).toEqual([0, 0, 0])
    expect(r.take('d', 1)).toBeGreaterThan(0)
  })
  it('memory is bounded', () => {
    const r = new RateLimiter(5, 1e9, 100)
    for (let i = 0; i < 10_000; i++) r.take(`ip${i}`, i)
    // @ts-expect-error private
    expect(r.hits.size).toBeLessThanOrEqual(100)
  })
})

describe('IdempotencyStore', () => {
  it('second begin on the same key fails while in flight', () => {
    const s = new IdempotencyStore()
    expect(s.begin('k', 0)).toBe(true)
    expect(s.begin('k', 1)).toBe(false)
  })
  it('kept answers replay until TTL, then expire', () => {
    const s = new IdempotencyStore(1000)
    s.begin('k', 0)
    s.finish('k', 'h', { status: 200, body: 'x' }, true, 10)
    expect(s.get('k', 500)).toMatchObject({ state: 'done', audioHash: 'h' })
    expect(s.get('k', 1500)).toBeUndefined()
    expect(s.begin('k', 1500)).toBe(true)
  })
  it('not-kept answers release the key at once', () => {
    const s = new IdempotencyStore()
    s.begin('k', 0)
    s.finish('k', 'h', { status: 502, body: '' }, false, 1)
    expect(s.get('k', 2)).toBeUndefined()
  })
  it('a stuck in-flight entry expires after TTL (worker died mid-call)', () => {
    const s = new IdempotencyStore(1000)
    s.begin('k', 0)
    expect(s.begin('k', 2000)).toBe(true)
  })
  it('memory is bounded', () => {
    const s = new IdempotencyStore(1e9, 50)
    for (let i = 0; i < 1000; i++) s.begin(`k${i}`, i)
    // @ts-expect-error private
    expect(s.map.size).toBeLessThanOrEqual(50)
  })
})

describe('readCapped', () => {
  const req = (n: number) => new Request('https://w', { method: 'POST', body: new Uint8Array(n) })
  it('reads up to the limit', async () => expect(await readCapped(req(100), 100)).toMatchObject({ ok: true }))
  it('refuses limit + 1', async () => expect(await readCapped(req(101), 100)).toEqual({ ok: false }))
  it('no body → empty', async () => {
    const r = await readCapped(new Request('https://w'), 10)
    expect(r.ok && r.bytes.length).toBe(0)
  })
})

describe('helpers', () => {
  it('sha256Hex', async () => expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'))
  it.each(['01JEX2Q8Z5V3K9M4N7P6R0S1T2', '7ZZZZZZZZZZZZZZZZZZZZZZZZZ'])('ULID ok %s', (k) => expect(ULID_RE.test(k)).toBe(true))
  it.each(['', 'abc', '01jex2q8z5v3k9m4n7p6r0s1t2', '01JEX2Q8Z5V3K9M4N7P6R0S1TU', '01JEX2Q8Z5V3K9M4N7P6R0S1T2X'])('ULID bad %j', (k) => expect(ULID_RE.test(k)).toBe(false))
})
