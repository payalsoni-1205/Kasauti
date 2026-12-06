/**
 * C7.2.1 — Astra review 14 corrections: secret-scan false negatives, no reflected input in errors, fail-closed edge
 * cases, the real default logger, non-refundable audio ingress, mutation runs in a disposable copy.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nodeFs from 'node:fs'
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeHandler, ShadowBudget } from './index'
import { IdempotencyStore, RateLimiter } from './guards'
import { edgeOne } from './edge-limit'
import type { Env } from './env'
import { edgeAllow, fixture, ulid } from '../test/helpers'
// @ts-expect-error plain .mjs script, no types
import { check, collectSecrets, parseDevVars, scan } from '../scripts/secret-scan.mjs'

const TOKEN = 'demo-token-0123456789abcdef'
const SARVAM = 'sk_sarvam_synthetic_value_0001'
const LYZR = 'lyzr-synthetic-value-0002'
const tmp = () => mkdtempSync(join(tmpdir(), 'c721-'))

describe('Finding 1 — secret scan', () => {
  it('parses .dev.vars like dotenv: quotes, inline comments, export, CRLF', () => {
    const v = parseDevVars(`# c\r\nexport DEMO_TOKEN='${TOKEN}'\r\nSARVAM_API_KEY=${SARVAM}   # main key\nLYZR_API_KEY="${LYZR}" # q\nEMPTY=\n`)
    expect(v).toEqual({ DEMO_TOKEN: TOKEN, SARVAM_API_KEY: SARVAM, LYZR_API_KEY: LYZR, EMPTY: '' })
  })
  it('finds the token whether the bundle has it single-quoted, double-quoted, after a comment, base64, URL-encoded or in a source map', () => {
    const secrets = [{ name: 'DEMO_TOKEN', value: TOKEN }]
    const cases = [`const t='${TOKEN}'`, `const t="${TOKEN}"`, `/* ${TOKEN} */`, `t=${TOKEN}// note`, `atob("${Buffer.from(TOKEN).toString('base64')}")`, `u="?t=${encodeURIComponent(TOKEN)}"`]
    for (const c of cases) {
      const d = tmp(); writeFileSync(join(d, 'a.js'), c)
      expect([c, scan(d, secrets).findings.length]).toEqual([c, 1])
    }
    const d = tmp(); mkdirSync(join(d, 'assets')); writeFileSync(join(d, 'assets', 'index.js.map'), JSON.stringify({ sourcesContent: [`const k = '${TOKEN}'`] }))
    expect(scan(d, secrets).findings).toEqual([{ file: join('assets', 'index.js.map'), what: 'DEMO_TOKEN' }])
  })
  it('missing .dev.vars and no environment values → INCOMPLETE (exit 2), never "clean"', () => {
    const d = tmp(); writeFileSync(join(d, 'a.js'), 'ok')
    const r = check(d, { devVarsPath: join(d, 'nope.vars'), env: {} })
    expect(r.code).toBe(2)
    expect(r.lines.join('\n')).toMatch(/INCOMPLETE: no value known for SARVAM_API_KEY/)
  })
  it('CI: values from environment variables are used (and override the file)', () => {
    const env = { SARVAM_API_KEY: SARVAM, LYZR_API_KEY: LYZR, DEMO_TOKEN: TOKEN }
    expect(collectSecrets({ env }).missing).toEqual([])
    const d = tmp(); writeFileSync(join(d, 'a.js'), `x="${LYZR}"`)
    const r = check(d, { env })
    expect(r.code).toBe(1)
    expect(r.lines).toEqual(['✗ LYZR_API_KEY found in a.js'])
    expect(r.lines.join()).not.toContain(LYZR)
    const clean = tmp(); writeFileSync(join(clean, 'a.js'), 'fetch(u,{headers:{Authorization:"Bearer "+tokenFromSettings}})')
    expect(check(clean, { env }).code).toBe(0)
  })
  it('unreadable files or a missing folder → INCOMPLETE', () => {
    const env = { SARVAM_API_KEY: SARVAM, LYZR_API_KEY: LYZR, DEMO_TOKEN: TOKEN }
    const d = tmp(); writeFileSync(join(d, 'a.js'), 'ok')
    // Windows needs admin or Developer Mode for symlinks; skip only that half there.
    let linked = true
    try { symlinkSync(join(d, 'gone.js'), join(d, 'broken.js')) } catch { linked = false }
    if (linked) {
      const r = check(d, { env })
      expect(r.code).toBe(2)
      expect(r.lines).toEqual(['INCOMPLETE: could not read broken.js'])
    } else {
      expect(process.platform).toBe('win32')
    }
    expect(check(join(d, 'no-such-dir'), { env }).code).toBe(2)
  })
  it('a file that cannot be read → INCOMPLETE, on every OS (no symlink needed)', () => {
    const env = { SARVAM_API_KEY: SARVAM, LYZR_API_KEY: LYZR, DEMO_TOKEN: TOKEN }
    const d = tmp(); writeFileSync(join(d, 'a.js'), 'ok'); writeFileSync(join(d, 'locked.js'), 'ok')
    mkdirSync(join(d, 'sub')); writeFileSync(join(d, 'sub', 'b.js'), 'ok')
    const fs = { ...nodeFs, readFileSync: (p: string, e: BufferEncoding) => { if (p.endsWith('locked.js')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return nodeFs.readFileSync(p, e) } }
    expect(check(d, { env, fs })).toEqual({ code: 2, lines: ['INCOMPLETE: could not read locked.js'] })
    const noDir = { ...nodeFs, readdirSync: (p: string) => { if (p.endsWith('sub')) throw new Error('EACCES'); return nodeFs.readdirSync(p) } }
    expect(check(d, { env, fs: noDir })).toEqual({ code: 2, lines: [`INCOMPLETE: could not read sub`] })
    // A secret in a readable file still wins over an unreadable one: exit 1, not 2.
    writeFileSync(join(d, 'leak.js'), `x=${SARVAM}`)
    expect(check(d, { env, fs }).code).toBe(1)
  })
})

// ---------- endpoint helpers
const base: Env = { EXTRACTION_ENABLED: 'true', TTS_ENABLED: 'true', DEMO_TOKEN: TOKEN, DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z', SARVAM_API_KEY: SARVAM, ...edgeAllow() }
const audioReq = (meta: unknown, o: { mime?: string; file?: Uint8Array; key?: string } = {}) => {
  const form = new FormData()
  form.append('audio', new Blob([o.file ?? fixture('tone-3s.webm')], { type: o.mime ?? 'audio/webm' }), 'r.webm')
  form.append('meta', typeof meta === 'string' ? meta : JSON.stringify(meta))
  return new Request('https://w/v1/extract/audio', { method: 'POST', body: form, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': o.key ?? ulid(), 'CF-Connecting-IP': '1.2.3.4' } })
}
const goodMeta = () => ({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: '0.1.0' })

describe('Finding 2 — errors never echo what the caller sent', () => {
  const SENSITIVE = ['भाव_62500_रुपये', 'GST_3_percent', SARVAM, 'card-4111111111111111']
  it('unknown meta fields, odd MIME labels, bad values: static messages only', async () => {
    const h = makeHandler({ fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch, limiter: new RateLimiter(1000, 1000), ingressLimiter: new RateLimiter(1000, 1000) })
    const call = (r: Request) => h.fetch!(r as never, base, {} as never)
    const bodies: string[] = []
    for (const s of SENSITIVE) {
      bodies.push(await (await call(audioReq({ ...goodMeta(), [s]: s }))).text())
      bodies.push(await (await call(audioReq({ ...goodMeta(), lang: s }))).text())
      bodies.push(await (await call(audioReq({ ...goodMeta(), clientVersion: s }))).text())
      bodies.push(await (await call(audioReq(goodMeta(), { mime: `audio/wav; x=${s}` }))).text())
      if (/^[\x20-\x7e]+$/.test(s)) bodies.push(await (await call(audioReq(goodMeta(), { mime: `audio/${s}` }))).text())
      bodies.push(await (await call(audioReq(goodMeta(), { mime: 'audio/wav', file: new TextEncoder().encode(s.repeat(200)) }))).text())
      bodies.push(await (await call(audioReq(`{"${s}":`))).text())
    }
    expect(bodies.every((b) => b.includes('"ok":false'))).toBe(true)
    for (const b of bodies) for (const s of SENSITIVE) expect([s, b.toLowerCase().includes(s.toLowerCase())]).toEqual([s, false])
    expect(bodies[0]).toContain('meta has unsupported fields')
  })
})

describe('Finding 3 — fail closed even for strange bindings', () => {
  it('throwing getter, throwing proxy, sync throw, never-resolving limit → unavailable; never throws', async () => {
    const getter = Object.defineProperty({}, 'limit', { get() { throw new Error('boom') } })
    const proxy = new Proxy({}, { get() { throw new Error('boom') } })
    const sync = { limit() { throw new Error('boom') } }
    const hang = { limit: () => new Promise(() => {}) }
    const notObj = { limit: async () => 'yes' }
    const truthy = { limit: async () => ({ success: 'true' }) }
    for (const b of [getter, proxy, sync, notObj, truthy]) expect(await edgeOne(b, 'k')).toBe('unavailable')
    const t0 = Date.now()
    expect(await edgeOne(hang, 'k', 50)).toBe('unavailable')
    expect(Date.now() - t0).toBeLessThan(1000)
  })
  it('end to end: a throwing getter gives 503 protection_unavailable and no provider call', async () => {
    const calls: string[] = []
    const h = makeHandler({ fetchImpl: (async (u: string) => { calls.push(u); return new Response('{}') }) as unknown as typeof fetch, limiter: new RateLimiter(1000, 1000), ttsLimiter: new RateLimiter(1000, 1000) })
    const bad = Object.defineProperty({}, 'limit', { get() { throw new Error('boom') } })
    const env = { ...base, RL_EXTRACT_CLIENT: bad as never, RL_TTS_CLIENT: bad as never }
    const a = await h.fetch!(audioReq(goodMeta()) as never, env, {} as never)
    const t = await h.fetch!(new Request('https://w/v1/tts', { method: 'POST', body: JSON.stringify({ text: 'एक', lang: 'hi-IN' }), headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } }) as never, env, {} as never)
    expect([a.status, t.status]).toEqual([503, 503])
    expect(calls).toEqual([])
  })
})

describe('Finding 5 — the real default logger (console.log) leaks nothing', () => {
  afterEach(() => vi.restoreAllMocks())
  it('shadow on, default log: one line per request, counts only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const T = 'भाव 62500 रुपये 10 ग्राम का है, बनवाई 12 प्रतिशत'
    const f = (async (u: string) => String(u).includes('lyzr')
      ? new Response(JSON.stringify({ response: JSON.stringify({ mappings: [{ candidateId: 'q0', fieldId: 'rate.price' }], clarifications: [{ fieldId: 'quote.gst', reason: 'GST is 0 secret' }], warnings: ['62500'] }), prompt_tokens: 1 }))
      : new Response(JSON.stringify({ transcript: T, language_code: 'hi-IN' }))) as unknown as typeof fetch
    const h = makeHandler({ fetchImpl: f, limiter: new RateLimiter(1000, 1000), shadowBudget: new ShadowBudget(), idem: new IdempotencyStore() }) // no deps.log: the real console.log default
    const waits: Promise<unknown>[] = []
    const env = { ...base, LYZR_SHADOW: 'true', LYZR_API_KEY: LYZR, LYZR_AGENT_ID: 'a' }
    expect((await h.fetch!(audioReq(goodMeta()) as never, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as never)).status).toBe(200)
    await Promise.all(waits)
    expect(spy).toHaveBeenCalledTimes(1)
    const line = String(spy.mock.calls[0]![0])
    expect(JSON.parse(line)).toMatchObject({ event: 'lyzr_shadow', outcome: 'ok' })
    for (const bad of ['62500', 'भाव', 'बनवाई', 'GST is 0', LYZR, SARVAM, TOKEN]) expect([bad, line.includes(bad)]).toEqual([bad, false])
  })
})

describe('Finding 8 — audio replays spend a non-refundable ingress allowance', () => {
  it('replays are free for the provider but not unlimited', async () => {
    const calls: string[] = []
    const h = makeHandler({ fetchImpl: (async (u: string) => { calls.push(u); return new Response(JSON.stringify({ transcript: 'वजन 12 ग्राम है', language_code: 'hi-IN' })) }) as unknown as typeof fetch, limiter: new RateLimiter(1000, 1000), ingressLimiter: new RateLimiter(3, 100), idem: new IdempotencyStore() })
    const meta = JSON.stringify(goodMeta()), key = ulid()
    const st: number[] = []
    for (let i = 0; i < 5; i++) st.push((await h.fetch!(audioReq(meta, { key }) as never, base, {} as never)).status)
    expect(st).toEqual([200, 200, 200, 429, 429])
    expect(calls).toHaveLength(1)
  })
})

describe('Finding 6 — mutation runs never touch the real source files', () => {
  it('both runners copy the worker to a temporary folder and mutate only there', () => {
    for (const f of ['../scripts/mutation-extract.mjs', '../scripts/mutation-check.mjs']) {
      const s = readFileSync(new URL(f, import.meta.url), 'utf8')
      expect([f, /mkdtempSync/.test(s), /cwd: WORK/.test(s), /join\(WORK, /.test(s)]).toEqual([f, true, true, true])
    }
  })
})
