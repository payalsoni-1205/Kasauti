#!/usr/bin/env node
// Starts the worker in the REAL Workers runtime (wrangler dev, local, no Cloudflare login, no provider calls) and
// checks it boots and answers. Catches what vitest cannot: entry-module exports, runtime-only APIs, and the real
// Cloudflare rate-limit bindings actually refusing calls. Provider keys are forced EMPTY, so nothing paid can run.
//   node scripts/runtime-smoke.mjs
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'

// A copy of wrangler.toml with the per-client limits lowered to 2/min, so the 3rd call shows the binding refusing
// (the in-memory limits are higher, so a 429 with the edge message can only come from the binding).
const CONF = fileURLToPath(new URL('../.smoke.wrangler.toml', import.meta.url))
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')
  .replace(/(name = "RL_EXTRACT_CLIENT"\r?\nnamespace_id = "\d+"\r?\nsimple = \{ limit = )\d+/, '$12')
  .replace(/(name = "RL_TTS_CLIENT"\r?\nnamespace_id = "\d+"\r?\nsimple = \{ limit = )\d+/, '$12')
writeFileSync(CONF, toml)

const PORT = 8798
const TOKEN = 'smoke-token-0123456789abcdef'
// Run wrangler's own JS with this node: no shell (no Windows quoting issues, no DEP0190 warning).
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url))
const args = [WRANGLER, 'dev', '-c', CONF, '--port', String(PORT), '--var', 'EXTRACTION_ENABLED:true', '--var', 'TTS_ENABLED:true', '--var', 'LYZR_SHADOW:false',
  '--var', `DEMO_TOKEN:${TOKEN}`, '--var', 'DEMO_TOKEN_EXPIRES_AT:2099-01-01T00:00:00Z', '--var', 'SARVAM_API_KEY:', '--var', 'LYZR_API_KEY:']
const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
let log = ''
child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d))
// Stop wrangler AND its workerd child, and wait for that before exiting (exiting mid-kill crashed libuv on Windows).
const stop = async () => {
  if (child.exitCode !== null) return
  const gone = new Promise((r) => child.once('exit', r))
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch {}
  await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))])
}

const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`) }
try {
  const t0 = Date.now()
  while (!/Ready on/.test(log) && !/ERROR/.test(log) && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 300))
  check('runtime starts', /Ready on/.test(log) && !/ERROR/.test(log), /ERROR/.test(log) ? log.split('\n').find((l) => /ERROR/.test(l)) : '')
  if (/Ready on/.test(log)) {
    const base = `http://127.0.0.1:${PORT}`
    const h = await (await fetch(`${base}/v1/health`)).json()
    check('GET /v1/health', h.ok === true && h.extraction === 'enabled' && h.tts === 'enabled', JSON.stringify(h))
    // Safety: provider keys must be empty here, otherwise stop before anything could be paid for.
    if (h.sttConfigured !== false) { check('provider keys are empty (no paid calls possible)', false); throw new Error('stop') }
    check('Cloudflare rate-limit bindings present', h.edgeRateLimit === true)
    const r = await fetch(`${base}/v1/extract/text`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'भाव 62500 रुपये 10 ग्राम का है, बनवाई 12 प्रतिशत', docRev: 1 }) })
    const b = await r.json()
    check('POST /v1/extract/text → rule drafts, unconfirmed', r.status === 200 && b.drafts?.length === 2 && b.drafts.every((d) => d.confirmed === false), `${r.status} ${b.drafts?.map((d) => d.key + '=' + d.value).join(', ')}`)
    const bad = await fetch(`${base}/v1/extract/text`, { method: 'POST', headers: { Authorization: 'Bearer wrong-token-xxxxxxxxxxxx', 'Content-Type': 'application/json' }, body: '{}' })
    check('bad token → 401', bad.status === 401)
    // Real binding enforcement, no provider: keys are empty, so an allowed call ends at 503 provider_not_configured.
    const tts = (text) => fetch(`${base}/v1/tts`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: 'hi-IN' }) })
    const ts = []
    for (const w of ['एक', 'दो', 'तीन']) { const r = await tts(w); ts.push([r.status, (await r.json()).error?.message ?? '']) }
    check('TTS: binding allows 2, refuses the 3rd (no provider called)', ts[0][0] === 503 && ts[1][0] === 503 && ts[2][0] === 429 && ts[2][1].startsWith('Too many read-alouds. Read the values'), JSON.stringify(ts.map((x) => x[0])))
    const audio = readFileSync(new URL('../test/fixtures/tone-3s.webm', import.meta.url))
    const ulid = () => Array.from({ length: 26 }, () => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.floor(Math.random() * 32)]).join('').replace(/^./, '0')
    const rec = async () => {
      const f = new FormData()
      f.append('audio', new Blob([audio], { type: 'audio/webm' }), 'r.webm')
      f.append('meta', JSON.stringify({ lang: 'hi-IN', consentId: ulid(), docRev: 1, clientVersion: 'smoke' }))
      const r = await fetch(`${base}/v1/extract/audio`, { method: 'POST', body: f, headers: { Authorization: `Bearer ${TOKEN}`, 'Idempotency-Key': ulid() } })
      return [r.status, (await r.json()).error?.message ?? '']
    }
    const as = [await rec(), await rec(), await rec()]
    check('Voice: binding allows 2, refuses the 3rd (no provider called)', as[0][0] === 503 && as[1][0] === 503 && as[2][0] === 429 && as[2][1].startsWith('Too many recordings. Wait a minute'), JSON.stringify(as.map((x) => x[0])))
  }
} catch (e) { if (String(e?.message) !== 'stop') throw e } finally { await stop(); rmSync(CONF, { force: true }) }
const ok = results.length > 1 && results.every(Boolean)
console.log(ok ? '\nRuntime smoke test passed.' : '\nRuntime smoke test FAILED.')
process.exitCode = ok ? 0 : 1
