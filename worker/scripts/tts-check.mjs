#!/usr/bin/env node
// C6.3 listen check: asks the LOCAL worker (npm run dev, TTS_ENABLED=true in .dev.vars) to read 7 sentences,
// saves them to scripts/out/tts/*.wav for you to play, then repeats one to prove the cache (no extra credit).
// 7 Sarvam TTS calls in total. Uses only synthetic sentences.
//   node scripts/tts-check.mjs            (worker on http://127.0.0.1:8787)
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'

const vars = Object.fromEntries(readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]))
const BASE = process.argv[2] ?? 'http://127.0.0.1:8787'
const TOKEN = vars.DEMO_TOKEN
if (!TOKEN) { console.log('DEMO_TOKEN missing in .dev.vars'); process.exit(2) }

// Phrases made by src/tts/speak.ts (speakValue), plus one with raw digits to hear the difference.
const CASES = [
  ['1-rate-hi', 'hi-IN', 'बासठ हज़ार पाँच सौ रुपये प्रति दस ग्राम', 'rate ₹62,500 per 10 g'],
  ['2-rate-en', 'en-IN', 'sixty-two thousand five hundred rupees per ten grams', 'same, English'],
  ['3-weight', 'hi-IN', 'बारह दशमलव शून्य पाँच ग्राम', 'weight 12.05 g (the 0 must be heard)'],
  ['4-purity', 'hi-IN', 'शुद्धता नौ सौ सोलह', 'purity 916'],
  ['5-making', 'hi-IN', 'बारह प्रतिशत', 'making 12%'],
  ['6-total', 'hi-IN', 'एक लाख चालीस हज़ार रुपये', 'total ₹1,40,000'],
  ['7-raw-digits', 'hi-IN', 'भाव 62500 रुपये 10 ग्राम का', 'RAW DIGITS — how Sarvam reads digits on its own'],
]
const out = new URL('./out/tts/', import.meta.url)
mkdirSync(out, { recursive: true })
const post = (text, lang) => fetch(`${BASE}/v1/tts`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }) })

let health
try { health = await (await fetch(`${BASE}/v1/health`)).json() } catch { console.log(`Worker not reachable at ${BASE}. Run "npm run dev" in another terminal first.`); process.exit(2) }
if (health.tts !== 'enabled') { console.log('TTS is disabled. Add TTS_ENABLED=true to worker/.dev.vars and restart "npm run dev".'); process.exit(2) }

for (const [name, lang, text, what] of CASES) {
  const t0 = Date.now()
  const r = await post(text, lang)
  const ms = Date.now() - t0
  if (r.status !== 200) { console.log(`✗ ${name}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`); continue }
  const buf = Buffer.from(await r.arrayBuffer())
  writeFileSync(new URL(`${name}.wav`, out), buf)
  console.log(`✓ ${name}  ${(buf.length / 1024).toFixed(0)} KB  ${ms} ms  cache:${r.headers.get('x-tts-cache')}  — ${what}`)
}
const again = await post(CASES[0][2], CASES[0][1])
console.log(`\nrepeat of 1-rate-hi: HTTP ${again.status}, cache: ${again.headers.get('x-tts-cache')} (must be "hit": no Sarvam call)`)
console.log(`\nPlay the files in worker\\scripts\\out\\tts\\ and note for each: correct number? clear Hindi? (1-6 must be exactly right)`)
