#!/usr/bin/env node
// Starts the worker in the REAL Workers runtime (wrangler dev, local, no Cloudflare login, no provider calls) and
// checks it boots and answers. Catches what vitest cannot: entry-module exports, runtime-only APIs.
//   node scripts/runtime-smoke.mjs
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PORT = 8798
const TOKEN = 'smoke-token-0123456789abcdef'
// Run wrangler's own JS with this node: no shell (no Windows quoting issues, no DEP0190 warning).
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url))
const args = [WRANGLER, 'dev', '--port', String(PORT), '--var', 'EXTRACTION_ENABLED:true', '--var', 'TTS_ENABLED:false', '--var', 'LYZR_SHADOW:false',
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
    check('GET /v1/health', h.ok === true && h.extraction === 'enabled' && h.tts === 'disabled', JSON.stringify(h))
    const r = await fetch(`${base}/v1/extract/text`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'भाव 62500 रुपये 10 ग्राम का है, बनवाई 12 प्रतिशत', docRev: 1 }) })
    const b = await r.json()
    check('POST /v1/extract/text → rule drafts, unconfirmed', r.status === 200 && b.drafts?.length === 2 && b.drafts.every((d) => d.confirmed === false), `${r.status} ${b.drafts?.map((d) => d.key + '=' + d.value).join(', ')}`)
    const bad = await fetch(`${base}/v1/extract/text`, { method: 'POST', headers: { Authorization: 'Bearer wrong-token-xxxxxxxxxxxx', 'Content-Type': 'application/json' }, body: '{}' })
    check('bad token → 401', bad.status === 401)
    const t = await fetch(`${base}/v1/tts`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'एक', lang: 'hi-IN' }) })
    check('POST /v1/tts while off → 503', t.status === 503)
  }
} finally { await stop() }
const ok = results.length > 1 && results.every(Boolean)
console.log(ok ? '\nRuntime smoke test passed.' : '\nRuntime smoke test FAILED.')
process.exitCode = ok ? 0 : 1
