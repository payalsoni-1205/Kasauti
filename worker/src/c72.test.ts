/**
 * C7.2 — Cloudflare rate-limit bindings in front of paid calls, fail-closed, trusted keys, no leaks
 * (Astra C7.1 review, requirements 1–10). Bindings are faked here; `npm run smoke` checks the real ones.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeHandler, ShadowBudget, TtsCache } from './index'
import { IdempotencyStore, RateLimiter } from './guards'
import type { Env } from './env'
import { edgeAllow, fixture, ulid, wav } from '../test/helpers'
// @ts-expect-error plain .mjs script, no types
import { scan } from '../scripts/secret-scan.mjs'

const TOKEN = 'demo-token-0123456789abcdef'
const SARVAM_KEY = 'sk_sarvam_secret_value_never_shown_9'
const T = 'भाव 62500 रुपये 10 ग्राम का है, बनवाई 12 प्रतिशत'
type Verdict = boolean | 'throw' | 'junk'
const fakeRl = (log: string[], allow: (key: string) => Verdict) => ({
  limit: vi.fn(async ({ key }: { key: string }) => {
    log.push(key)
    const a = allow(key)
    if (a === 'throw') throw new Error('limiter down')
    if (a === 'junk') return {} as { success: boolean }
    return { success: a }
  }),
}) as unknown as RateLimit
const base: Env = { EXTRACTION_ENABLED: 'true', TTS_ENABLED: 'true', LYZR_SHADOW: 'true', DEMO_TOKEN: TOKEN, DEMO_TOKEN_EXPIRES_AT: '2099-01-01T00:00:00Z', SARVAM_API_KEY: SARVAM_KEY, LYZR_API_KEY: 'lk', LYZR_AGENT_ID: 'a' }
const WAVB64 = btoa(String.fromCharCode(...wav(0.2)))

function setup(env: Env, o: { limiter?: RateLimiter } = {}) {
  const provider: string[] = []
  const f = vi.fn(async (url: string) => {
    const u = String(url)
    provider.push(u.includes('lyzr') ? 'lyzr' : u.includes('text-to-speech') ? 'tts' : 'stt')
    if (u.includes('lyzr')) return new Response(JSON.stringify({ response: JSON.stringify({ mappings: [], clarifications: [], warnings: [] }) }))
    if (u.includes('text-to-speech')) return new Response(JSON.stringify({ audios: [WAVB64] }))
    return new Response(JSON.stringify({ transcript: T, language_code: 'hi-IN' }))
  }) as unknown as typeof fetch
  const logs: string[] = []
  const waits: Promise<unknown>[] = []
  const h = makeHandler({ fetchImpl: f, limiter: o.limiter ?? new RateLimiter(1000, 1000), ttsLimiter: new RateLimiter(1000, 1000), idem: new IdempotencyStore(), shadowBudget: new ShadowBudget(), ttsBudget: new ShadowBudget(), ttsCache: new TtsCache(), log: (l) => logs.push(l) })
  const call = (r: Request) => h.fetch!(r as never, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as never)
  return { call, provider, logs, settle: () => Promise.all(waits) }
}
const audio = (h: Record<string, string> = {}) => {
  const form = new FormData()
  form.append('audio', new Blob([fixture('tone-3s.webm')], { type: 'audio/webm' }), 'r.webm')
  form.append('meta', JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: '0.1.0' }))
  return new Request('https://w/v1/extract/audio', { method: 'POST', body: form, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid(), 'CF-Connecting-IP': '1.2.3.4', ...h } })
}
const tts = (text = 'एक', h: Record<string, string> = {}) => new Request('https://w/v1/tts', { method: 'POST', body: JSON.stringify({ text, lang: 'hi-IN' }), headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4', ...h } })
const textReq = (h: Record<string, string> = {}) => new Request('https://w/v1/extract/text', { method: 'POST', body: JSON.stringify({ transcript: T, docRev: 1 }), headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4', ...h } })
const code = async (r: Response) => ((await r.json()) as { error?: { code: string } }).error?.code
const limits = (keys: string[], allow: (k: string) => Verdict = () => true) => ({
  RL_EXTRACT_CLIENT: fakeRl(keys, allow), RL_EXTRACT_ALL: fakeRl(keys, allow), RL_TTS_CLIENT: fakeRl(keys, allow), RL_TTS_ALL: fakeRl(keys, allow),
})

describe('#3 limits sit right before paid calls', () => {
  it('audio: per-client then per-location key, then Sarvam', async () => {
    const keys: string[] = []
    const s = setup({ ...base, LYZR_SHADOW: 'false', ...limits(keys) })
    expect((await s.call(audio())).status).toBe(200)
    expect(keys).toEqual(['stt:ip:1.2.3.4', 'stt:all'])
    expect(s.provider).toEqual(['stt'])
  })
  it('audio: limited (per client or per location) → 429, Sarvam not called', async () => {
    for (const blocked of ['stt:ip:1.2.3.4', 'stt:all']) {
      const s = setup({ ...base, ...limits([], (k) => k !== blocked) })
      const r = await s.call(audio())
      expect([blocked, r.status, r.headers.get('Retry-After')]).toEqual([blocked, 429, '60'])
      expect(s.provider).toEqual([])
    }
  })
  it('TTS: limited → 429, Sarvam not called; a cached sentence never touches the limiter (it is free)', async () => {
    const s = setup({ ...base, ...limits([], (k) => k !== 'tts:all') })
    expect((await s.call(tts())).status).toBe(429)
    expect(s.provider).toEqual([])
    const keys: string[] = []
    const ok = setup({ ...base, ...limits(keys) })
    await ok.call(tts('दो')); await ok.call(tts('दो'))
    expect(keys).toEqual(['tts:ip:1.2.3.4', 'tts:all'])
    expect(ok.provider).toEqual(['tts'])
  })
  it('TTS and voice use separate bindings: read-aloud cannot spend the recording limit', async () => {
    const ex: string[] = [], tt: string[] = []
    const s = setup({ ...base, RL_EXTRACT_CLIENT: fakeRl(ex, () => true), RL_EXTRACT_ALL: fakeRl(ex, () => true), RL_TTS_CLIENT: fakeRl(tt, () => true), RL_TTS_ALL: fakeRl(tt, () => true) })
    await s.call(tts())
    expect(ex).toEqual([])
    expect(tt).toEqual(['tts:ip:1.2.3.4', 'tts:all'])
  })
  it('/v1/extract/text calls no provider, so it never spends an edge limit', async () => {
    const keys: string[] = []
    const s = setup({ ...base, ...limits(keys) })
    expect((await s.call(textReq())).status).toBe(200)
    expect(keys).toEqual([])
  })
  it('kill switch, origin and token are checked before any limit is spent', async () => {
    const keys: string[] = []
    const rl = limits(keys)
    await setup({ ...base, ...rl, EXTRACTION_ENABLED: 'false' }).call(audio())
    await setup({ ...base, ...rl, TTS_ENABLED: 'false' }).call(tts())
    await setup({ ...base, ...rl }).call(audio({ Authorization: 'Bearer wrong-token-xxxxxxxxxxxxx' }))
    await setup({ ...base, ...rl, ALLOWED_ORIGINS: 'https://app.example' }).call(tts('एक', { Origin: 'https://evil.example' }))
    expect(keys).toEqual([])
  })
  it('a replayed recording (same Idempotency-Key) never reaches the limiter or Sarvam again', async () => {
    const keys: string[] = []
    const s = setup({ ...base, LYZR_SHADOW: 'false', ...limits(keys) })
    const meta = JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: '0.1.0' })
    const k = ulid()
    const mk = () => { const f = new FormData(); f.append('audio', new Blob([fixture('tone-3s.webm')], { type: 'audio/webm' }), 'r.webm'); f.append('meta', meta); return new Request('https://w/v1/extract/audio', { method: 'POST', body: f, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': k, 'CF-Connecting-IP': '1.2.3.4' } }) }
    await s.call(mk())
    const r = await s.call(mk())
    expect(r.headers.get('Idempotent-Replay')).toBe('true')
    expect(keys).toEqual(['stt:ip:1.2.3.4', 'stt:all'])
    expect(s.provider).toEqual(['stt'])
  })
})

describe('#4 fail closed when the protection itself is missing or broken', () => {
  const broken: [string, Partial<Env>][] = [
    ['no bindings at all', {}],
    ['per-client binding missing', { RL_EXTRACT_ALL: edgeAllow().RL_EXTRACT_ALL, RL_TTS_ALL: edgeAllow().RL_TTS_ALL }],
    ['per-location binding missing', { RL_EXTRACT_CLIENT: edgeAllow().RL_EXTRACT_CLIENT, RL_TTS_CLIENT: edgeAllow().RL_TTS_CLIENT }],
    ['limiter throws', limits([], () => 'throw')],
    ['limiter returns junk', limits([], () => 'junk')],
    ['binding is not a limiter', { RL_EXTRACT_CLIENT: 'x' as never, RL_EXTRACT_ALL: {} as never, RL_TTS_CLIENT: 42 as never, RL_TTS_ALL: null as never }],
  ]
  for (const [name, rl] of broken) it(name, async () => {
    const s = setup({ ...base, ...rl })
    const a = await s.call(audio())
    expect([a.status, await code(a)]).toEqual([503, 'protection_unavailable'])
    const t = await s.call(tts())
    expect([t.status, await code(t)]).toEqual([503, 'protection_unavailable'])
    await s.settle()
    expect(s.provider).toEqual([]) // no Sarvam STT, no Sarvam TTS, no Lyzr
  })
  it('Lyzr shadow: per-location Lyzr key limited → no Lyzr call, only a metric line', async () => {
    const s = setup({ ...base, ...limits([], (k) => k !== 'lyzr:all') })
    expect((await s.call(audio())).status).toBe(200)
    await s.settle()
    expect(s.provider).toEqual(['stt'])
    expect(JSON.parse(s.logs[0]!)).toMatchObject({ event: 'lyzr_shadow', outcome: 'edge_limited' })
  })
  it('Lyzr shadow: binding throws → no Lyzr call', async () => {
    const keys: string[] = []
    const s = setup({ ...base, ...limits(keys, (k) => (k === 'lyzr:all' ? 'throw' : true)) })
    expect((await s.call(audio())).status).toBe(200)
    await s.settle()
    expect(s.provider).toEqual(['stt'])
    expect(JSON.parse(s.logs[0]!)).toMatchObject({ outcome: 'edge_unavailable' })
  })
  it('health says whether all four bindings are present', async () => {
    const h = makeHandler()
    const get = async (e: Env) => (await h.fetch!(new Request('https://w/v1/health') as never, e, {} as never)).json()
    expect(await get({ ...base, ...edgeAllow() })).toMatchObject({ edgeRateLimit: true })
    expect(await get(base)).toMatchObject({ edgeRateLimit: false })
  })
})

describe('#2 trusted keys only', () => {
  it('rotating Idempotency-Key, consentId, User-Agent or X-Forwarded-For does not change the key', async () => {
    const keys: string[] = []
    const s = setup({ ...base, LYZR_SHADOW: 'false', ...limits(keys) })
    await s.call(audio({ 'X-Forwarded-For': '8.8.8.8', 'User-Agent': 'a', 'X-Client-Id': 'abc' }))
    await s.call(audio({ 'X-Forwarded-For': '9.9.9.9', 'User-Agent': 'b', 'X-Client-Id': 'xyz' }))
    expect(new Set(keys.filter((k) => k.includes(':ip:')))).toEqual(new Set(['stt:ip:1.2.3.4']))
  })
  it('only CF-Connecting-IP (set by Cloudflare) distinguishes clients; without it everyone shares one key', async () => {
    const keys: string[] = []
    const s = setup({ ...base, LYZR_SHADOW: 'false', ...limits(keys) })
    const r = audio(); r.headers.delete('CF-Connecting-IP')
    await s.call(r)
    expect(keys[0]).toBe('stt:ip:unknown')
  })
})

describe('#5 per-instance limits stay on as defence in depth', () => {
  it('edge allows everything, the in-memory limiter still stops the 3rd recording', async () => {
    const s = setup({ ...base, LYZR_SHADOW: 'false', ...edgeAllow() }, { limiter: new RateLimiter(2, 100) })
    const st = [await s.call(audio()), await s.call(audio()), await s.call(audio())].map((r) => r.status)
    expect(st).toEqual([200, 200, 429])
  })
})

describe('#6 no transcripts, values, keys or provider text in logs or errors', () => {
  afterEach(() => vi.restoreAllMocks())
  it('across success, limits, failures and fail-closed paths', async () => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const bodies: string[] = []
    const envs: Env[] = [{ ...base, ...edgeAllow() }, { ...base, ...limits([], () => false) }, { ...base }, { ...base, ...limits([], () => 'throw') }]
    for (const e of envs) {
      const s = setup(e)
      for (const r of [audio(), tts('बासठ हज़ार पाँच सौ'), textReq()]) bodies.push(await (await s.call(r)).text())
      await s.settle()
      bodies.push(...s.logs)
    }
    const consoleText = spies.flatMap((s) => s.mock.calls.map((c) => c.join(' '))).join('\n')
    expect(consoleText).toBe('') // the worker itself writes nothing to the console (shadow lines go through deps.log)
    const errorBodies = bodies.filter((b) => b.includes('"ok":false'))
    expect(errorBodies.length).toBeGreaterThan(5)
    for (const b of [...errorBodies, ...bodies.filter((b) => b.startsWith('{"event"'))]) {
      for (const bad of ['62500', 'भाव', 'बासठ', SARVAM_KEY, 'limiter down', TOKEN]) expect([bad, b.includes(bad)]).toEqual([bad, false])
    }
  })
})

describe('#7 CORS is not authentication', () => {
  it('an allowed Origin without the token is refused; a direct request with the token works', async () => {
    const s = setup({ ...base, ALLOWED_ORIGINS: 'https://app.example', ...edgeAllow() })
    const r = new Request('https://w/v1/extract/text', { method: 'POST', body: JSON.stringify({ transcript: T, docRev: 1 }), headers: { Origin: 'https://app.example', 'Content-Type': 'application/json' } })
    expect((await s.call(r)).status).toBe(401)
    expect((await s.call(textReq())).status).toBe(200) // no Origin header at all (curl / script): the token decides
  })
})

describe('#8 secret scan for the web bundle', () => {
  it('finds a leaked key value, the demo token, or a generic key pattern; never reports the secret itself', () => {
    const d = mkdtempSync(join(tmpdir(), 'bundle-'))
    mkdirSync(join(d, 'assets'))
    writeFileSync(join(d, 'index.html'), '<html>ok</html>')
    writeFileSync(join(d, 'assets', 'a.js'), `const t="${TOKEN}";`)
    writeFileSync(join(d, 'assets', 'b.js'), `headers:{"api-subscription-key":"abcdefghijklmnop"}`)
    const found = scan(d, [{ name: 'DEMO_TOKEN', value: TOKEN }, { name: 'SARVAM_API_KEY', value: SARVAM_KEY }]).findings
    expect(found.map((f: { file: string; what: string }) => f.what).sort()).toEqual(['DEMO_TOKEN', expect.stringMatching(/^pattern/)].sort())
    expect(JSON.stringify(found)).not.toContain(TOKEN)
    const clean = mkdtempSync(join(tmpdir(), 'bundle-'))
    writeFileSync(join(clean, 'app.js'), 'fetch(url,{headers:{Authorization:"Bearer "+tokenFromSettings}})')
    expect(scan(clean, [{ name: 'DEMO_TOKEN', value: TOKEN }])).toEqual({ findings: [], unreadable: [] })
  })
})

describe('#9 Node version: the agreed versions only', () => {
  it('engines allow 22 and 24 (the team versions; .nvmrc = 24); not 26 until CI runs it', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(pkg.engines.node).toBe('^22.12.0 || ^24.0.0')
    expect(readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()).toBe('24')
  })
})

describe('C7.2 wrangler.toml', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')
  it('declares the four rate limits with the same numbers as the in-memory limits', () => {
    for (const [name, id, limit] of [['RL_EXTRACT_CLIENT', '7101', 6], ['RL_EXTRACT_ALL', '7102', 30], ['RL_TTS_CLIENT', '7103', 20], ['RL_TTS_ALL', '7104', 60]] as const) {
      expect(toml).toMatch(new RegExp(`name = "${name}"\\r?\\nnamespace_id = "${id}"\\r?\\nsimple = \\{ limit = ${limit}, period = 60 \\}`))
    }
  })
  it('does not claim a global quota', () => {
    expect(toml).not.toMatch(/shared by all instances/i)
    expect(readFileSync(new URL('../README.md', import.meta.url), 'utf8')).not.toMatch(/shared by all instances/i)
  })
  it('stored logs are off; paid features stay off except approved demo extraction', () => {
    expect(toml).toMatch(/^logpush = false$/m)
    expect(toml).toMatch(/\[observability\]\r?\nenabled = false/)
    // Extraction was switched on for the demo with Astra's approval (controlled activation). It must still be an
    // exact "true"/"false" string. Lyzr shadow and cloud TTS stay off until separately approved.
    expect(toml).toMatch(/^EXTRACTION_ENABLED = "(true|false)"$/m)
    for (const f of ['LYZR_SHADOW', 'TTS_ENABLED']) expect(toml).toMatch(new RegExp(`^${f} = "false"$`, 'm'))
  })
})
