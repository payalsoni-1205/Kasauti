#!/usr/bin/env node
// Kasauti — Sarvam probe (Developer C). Runs on your laptop; the key never leaves .dev.vars and is never printed.
//
//   node scripts/sarvam-probe.mjs check                 key present? one tiny TTS call
//   node scripts/sarvam-probe.mjs roundtrip             Hindi gold sentences: TTS → STT, compare
//   node scripts/sarvam-probe.mjs stt <file> [lang] [mode]   transcribe your own recording
//   node scripts/sarvam-probe.mjs tts "<text>" <out.wav>     make a Hindi sample
//   node scripts/sarvam-probe.mjs worker <file> [url] [lang]  send .webm/.wav through the local worker (npm run dev)
//   node scripts/sarvam-probe.mjs negative              wrong key / empty / garbage audio behave as expected
//   node scripts/sarvam-probe.mjs keyterms <files...>   same recordings with/without the gold key-word list
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai' // override only for offline tests
const OUT = join(ROOT, 'scripts', 'out')
// Keep in sync with GOLD_KEYTERMS in src/sarvam.ts
export const GOLD_KEYTERMS = ['प्योरिटी', 'purity', 'शुद्धता', 'कैरेट', 'karat', 'हॉलमार्क', 'hallmark', 'HUID', 'मेकिंग चार्ज', 'making charge', 'कटौती', 'deduction', 'gross weight', 'net weight', 'ग्राम', 'तोला']
const MIME = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.aac': 'audio/aac' }

if (Number(process.versions.node.split('.')[0]) < 18) die('Node 18 or newer is needed (you have ' + process.versions.node + ').')

let SECRET = ''
const mask = (s) => (SECRET ? String(s).split(SECRET).join('***') : String(s))
function die(msg, code = 1) { console.error('✗ ' + mask(msg)); process.exit(code) }

export function readVars(file = join(ROOT, '.dev.vars')) {
  if (!existsSync(file)) die('worker/.dev.vars not found. Copy .dev.vars.example to .dev.vars and add SARVAM_API_KEY.')
  const vars = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && !line.trimStart().startsWith('#')) vars[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return vars
}

function key() {
  const k = (readVars().SARVAM_API_KEY || '').trim()
  if (!k) die('SARVAM_API_KEY is empty in worker/.dev.vars.')
  SECRET = k
  return k
}

async function tts(text, apiKey) {
  // Try the documented field name first, then the older one, and report which worked (needed for C6).
  for (const field of ['target_language_code', 'language_code']) {
    const res = await fetch(`${BASE}/text-to-speech`, {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, [field]: 'hi-IN', model: 'bulbul:v3', speech_sample_rate: 16000 }),
    })
    if (res.ok) {
      const body = await res.json()
      const b64 = body?.audios?.[0]
      if (typeof b64 !== 'string') throw new Error('TTS reply had no audio')
      return { wav: Buffer.from(b64, 'base64'), field }
    }
    if (res.status !== 400 && res.status !== 422) throw new Error(`TTS HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
    if (field === 'language_code') throw new Error(`TTS HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  }
}

async function stt(buf, mime, apiKey, lang = 'hi-IN', mode = 'transcribe', keyterms = null) {
  const form = new FormData()
  form.append('file', new Blob([buf], { type: mime }), 'recording' + (Object.entries(MIME).find(([, m]) => m === mime)?.[0] ?? '.wav'))
  form.append('model', 'saaras:v4')
  form.append('mode', mode)
  form.append('language_code', lang)
  if (keyterms) form.append('keyterms', JSON.stringify(keyterms))
  const t0 = Date.now()
  const res = await fetch(`${BASE}/speech-to-text`, { method: 'POST', headers: { 'api-subscription-key': apiKey }, body: form })
  const ms = Date.now() - t0
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch {}
  return { status: res.status, ms, transcript: body?.transcript ?? null, language: body?.language_code ?? null, raw: res.ok ? null : text.slice(0, 200) }
}

// Gold-exchange sentences with the kinds of numbers the app needs.
export const SENTENCES = [
  { id: 'weight-int', text: 'पुराना हार बारह ग्राम का है', expect: ['बारह', '12'] },
  { id: 'weight-half', text: 'कुल वज़न साढ़े बारह ग्राम है', expect: ['साढ़े बारह', 'साढ़े 12', '12.5', '12½'] },
  { id: 'weight-decimal', text: 'नेट वज़न ग्यारह दशमलव चार ग्राम', expect: ['ग्यारह दशमलव चार', '11.4', '11 दशमलव 4'] },
  { id: 'rate', text: 'आज का रेट बासठ हज़ार पाँच सौ रुपये दस ग्राम का', expect: ['बासठ हज़ार पाँच सौ', '62500', '62,500', '62 हज़ार 500'] },
  { id: 'lakh', text: 'कुल कीमत एक लाख बीस हज़ार रुपये', expect: ['एक लाख बीस हज़ार', '120000', '1,20,000', '1.2 लाख', '1 लाख 20 हज़ार'] },
  { id: 'percent-hinglish', text: 'मेकिंग चार्ज आठ परसेंट और कटौती दो परसेंट', expect: ['आठ', '8'] },
  { id: 'karat', text: 'यह बाईस कैरेट का सोना है', expect: ['बाईस', '22'] },
]

const norm = (s) => (s ?? '').normalize('NFC').replace(/[\s,]+/g, '').replace(/ज़/g, 'ज').replace(/ं/g, 'ँ')
export const heard = (transcript, expect) => expect.some((e) => norm(transcript).includes(norm(e)))

async function main() {
  const [cmd = 'check', ...args] = process.argv.slice(2)
  mkdirSync(OUT, { recursive: true })

  if (cmd === 'check') {
    const k = key()
    console.log(`• Key found in .dev.vars (${k.length} characters; not shown).`)
    const { wav, field } = await tts('नमस्ते', k)
    console.log(`✓ Sarvam answered. TTS returned ${wav.length} bytes of audio (field "${field}").`)
    return
  }

  if (cmd === 'tts') {
    const [text, out = join(OUT, 'sample.wav')] = args
    if (!text) die('Usage: tts "<hindi text>" [out.wav]')
    const { wav } = await tts(text, key())
    writeFileSync(out, wav)
    console.log(`✓ Saved ${out} (${wav.length} bytes)`)
    return
  }

  if (cmd === 'stt') {
    const [file, lang = 'hi-IN', mode = 'codemix'] = args
    if (!file || !existsSync(file)) die('Usage: stt <audio file> [hi-IN|en-IN|unknown] [transcribe|codemix|verbatim]')
    const mime = MIME[extname(file).toLowerCase()]
    if (!mime) die('Unsupported file type. Use .wav .mp3 .m4a .webm .ogg .aac')
    const buf = readFileSync(file)
    if (buf.length > 2 * 1024 * 1024) console.warn('! File is over 2 MB; the worker would refuse it (keep recordings under 30 s).')
    const r = await stt(buf, mime, key(), lang, mode)
    if (r.status !== 200) die(`STT HTTP ${r.status}: ${r.raw}`)
    console.log(`✓ ${r.ms} ms  [${r.language}]  ${r.transcript}`)
    return
  }

  if (cmd === 'keyterms') {
    // A/B: same recordings with and without the gold key-word list. Paste the output to Claude.
    if (!args.length) die('Usage: keyterms <file1> [file2 ...]')
    const k = key()
    for (const file of args) {
      if (!existsSync(file)) { console.log(`✗ not found: ${file}`); continue }
      const mime = MIME[extname(file).toLowerCase()]
      if (!mime) { console.log(`✗ unsupported: ${file}`); continue }
      const buf = readFileSync(file)
      const a = await stt(buf, mime, k, 'hi-IN', 'codemix')
      const b = await stt(buf, mime, k, 'hi-IN', 'codemix', GOLD_KEYTERMS)
      console.log(`${file}\n   without: HTTP ${a.status} ${a.transcript ?? a.raw}\n   with   : HTTP ${b.status} ${b.transcript ?? b.raw}`)
    }
    return
  }

  if (cmd === 'roundtrip') {
    const k = key()
    const rows = []
    for (const s of SENTENCES) {
      const { wav } = await tts(s.text, k)
      writeFileSync(join(OUT, `${s.id}.wav`), wav)
      for (const mode of ['transcribe', 'codemix']) {
        const r = await stt(wav, 'audio/wav', k, 'hi-IN', mode)
        const ok = r.status === 200 && heard(r.transcript, s.expect)
        rows.push({ id: s.id, mode, status: r.status, ms: r.ms, ok, said: s.text, heard: r.transcript ?? r.raw })
      }
    }
    for (const r of rows) console.log(`${r.ok ? '✓' : '✗'} ${r.id.padEnd(17)} ${r.mode.padEnd(10)} ${String(r.ms).padStart(5)} ms  ${r.heard}`)
    const pass = rows.filter((r) => r.ok).length
    writeFileSync(join(OUT, 'roundtrip.json'), JSON.stringify(rows, null, 2))
    console.log(`\n${pass}/${rows.length} heard the number correctly. Details: scripts/out/roundtrip.json (paste that file's content to Claude).`)
    return
  }

  if (cmd === 'negative') {
    const k = key()
    const sample = join(OUT, 'weight-int.wav')
    if (!existsSync(sample)) writeFileSync(sample, (await tts(SENTENCES[0].text, k)).wav)
    const wav = readFileSync(sample)
    const cases = [
      ['wrong key', await stt(wav, 'audio/wav', 'sk_wrong_key_000', 'hi-IN'), (r) => r.status === 403 || r.status === 401],
      ['empty audio', await stt(new Uint8Array(0), 'audio/wav', k), (r) => r.status === 400 || r.status === 422 || (r.status === 200 && !r.transcript)],
      ['garbage bytes', await stt(new Uint8Array(4000).fill(7), 'audio/wav', k), (r) => r.status === 400 || r.status === 422 || (r.status === 200 && !r.transcript)],
      ['silence 3 s', await stt(silentWav(3), 'audio/wav', k), (r) => r.status === 200 && !(r.transcript ?? '').trim()],
    ]
    for (const [name, r, ok] of cases) console.log(`${ok(r) ? '✓' : '?'} ${name.padEnd(14)} HTTP ${r.status}  ${r.transcript ?? r.raw ?? ''}`)
    console.log('\n"?" means Sarvam behaved differently than the worker assumes. Paste this output to Claude.')
    return
  }

  if (cmd === 'worker') {
    const [file, url = 'http://localhost:8787/v1/extract/audio', lang = 'hi-IN'] = args
    if (!file || !existsSync(file)) die('Usage: worker <file.webm|file.wav> [url] [hi-IN|en-IN]   (start the worker first: npm run dev)')
    const ext = extname(file).toLowerCase()
    if (ext !== '.webm' && ext !== '.wav') die('The worker accepts only .webm (Opus) and .wav. Use "stt" for .m4a/.mp3 files.')
    const vars = readVars()
    const form = new FormData()
    form.append('audio', new Blob([readFileSync(file)], { type: MIME[ext] }), 'rec' + ext)
    form.append('meta', JSON.stringify({ lang, consentId: ulid(), docRev: 1, clientVersion: 'probe' }))
    const key = ulid()
    const send = () => fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${vars.DEMO_TOKEN ?? ''}`, 'Idempotency-Key': key }, body: form })
    const res = await send()
    console.log(`HTTP ${res.status}`, mask(await res.text()))
    const again = await send()
    console.log(`Retry with same Idempotency-Key → HTTP ${again.status}, replay=${again.headers.get('Idempotent-Replay') ?? 'no'}`)
    return
  }

  die(`Unknown command "${cmd}". Use: check | roundtrip | stt | tts | worker | negative | keyterms`)
}

const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function ulid() {
  let t = Date.now(), head = ''
  for (let i = 0; i < 10; i++) { head = CROCK[t % 32] + head; t = Math.floor(t / 32) }
  let tail = ''
  for (let i = 0; i < 16; i++) tail += CROCK[Math.floor(Math.random() * 32)]
  return head + tail
}

export function silentWav(seconds, rate = 16000) {
  const n = rate * seconds
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  return b
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => die(e?.message ?? e))
}
