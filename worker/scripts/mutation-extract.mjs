#!/usr/bin/env node
// Mutation check for C4 extraction (worker/src/extract). Each mutation removes one safety rule.
// CAUGHT only when the test run reports failed tests. Mutations are made in a temporary copy, never in src/.
//   node scripts/mutation-extract.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** vitest run directly with this node: no shell, no npx, Ctrl+C reaches us. */
const VITEST = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Mutations happen in a DISPOSABLE COPY of the worker: the real files are only ever read. If this run is killed in any
// way (even a forced kill or power loss), the real source is untouched; only a temp folder may be left behind.
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WORK = mkdtempSync(join(tmpdir(), 'kasauti-mutation-'))
cpSync(ROOT, WORK, { recursive: true, filter: (src) => !/[\\/](node_modules|\.wrangler|\.git|out)([\\/]|$)|\.dev\.vars$/.test('/' + src.slice(ROOT.length)) })
symlinkSync(join(ROOT, 'node_modules'), join(WORK, 'node_modules'), 'junction')
const cleanup = () => { try { rmSync(WORK, { recursive: true, force: true }) } catch {} }

const FILES = ['src/extract/validate.ts', 'src/extract/fields.ts', 'src/extract/rules.ts', 'src/extract/context.ts', 'src/extract/lyzr.ts', 'src/extract/shadow.ts', 'src/index.ts', 'src/net.ts', 'src/sarvam.ts', 'src/tts/speak.ts', 'src/tts/sarvam-tts.ts', 'src/edge-limit.ts', 'scripts/secret-scan.mjs']
const orig = Object.fromEntries(FILES.map((f) => [f, readFileSync(join(WORK, f), 'utf8')]))
const restore = () => { for (const f of FILES) writeFileSync(join(WORK, f), orig[f]) }
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { cleanup(); process.exit(130) })
process.on('uncaughtException', (e) => { cleanup(); console.error(e); process.exit(1) })

/** [name, file, from, to] */
const M = [
  ["C7.2 missing binding lets paid calls through", "src/edge-limit.ts", "if (typeof fn !== 'function') return 'unavailable'", "if (typeof fn !== 'function') return 'ok'"],
  ["C7.2 limiter error lets paid calls through", "src/edge-limit.ts", "  } catch {\n    return 'unavailable'\n  } finally", "  } catch {\n    return 'ok'\n  } finally"],
  ["C7.2 junk limiter answer treated as allowed", "src/edge-limit.ts", "if (success === true) return 'ok'", "if (success !== false) return 'ok'"],
  ["C7.2.1 stalled limiter waited on forever", "src/edge-limit.ts", "await Promise.race([call, late])", "await call"],
  ["C7.2.1 binding read outside try (throwing getter crashes)", "src/edge-limit.ts", "    const b = binding as { limit?: unknown } | null | undefined\n    const fn = b ? b.limit : undefined\n", "    const fn = undefined as unknown\n    const b = binding as { limit?: unknown } | null | undefined\n    if (b && typeof b.limit !== 'function') return 'unavailable'\n"],
  ["C7.2.1 unknown meta field names echoed", "src/index.ts", "if (extra.length) return 'meta has unsupported fields'", "if (extra.length) return `unknown meta field(s): ${extra.join(', ')}`"],
  ["C7.2.1 submitted MIME label echoed", "src/index.ts", "'The audio label does not match the audio content.'", "`Audio is labelled ${labelled}.`"],
  ["C7.2.1 replays not counted by the ingress limit", "src/index.ts", "if (iw > 0) return f(", "if (false) return f("],
  ["C7.2.1 scan with unknown secrets reported clean", "scripts/secret-scan.mjs", "if (gaps.length) return { code: 2", "if (false) return { code: 2"],
  ["C7.2.1 single-quoted .dev.vars values misread", "scripts/secret-scan.mjs", "if ((q === '\"' || q === \"'\") && v.indexOf(q, 1) > 0)", "if (q === '\"' && v.indexOf(q, 1) > 0)"],
  ["C7.2.1 inline comments kept in the value", "scripts/secret-scan.mjs", "else v = v.replace(/\\s+#.*$/, '').trim()", "else v = v.trim()"],
  ["C7.2.1 encoded secrets not searched", "scripts/secret-scan.mjs", "const forms = (v) => [v, Buffer.from(v).toString('base64').replace(/=+$/, ''), encodeURIComponent(v)]", "const forms = (v) => [v]"],
  ["C7.2.1 environment secrets ignored", "scripts/secret-scan.mjs", "const value = (env[name] ?? file[name] ?? '').trim()", "const value = (file[name] ?? '').trim()"],
  ["C7.2 per-location limit skipped", "src/edge-limit.ts", "  if (a !== 'ok') return a\n  return edgeOne(all, `${route}:all`)", "  return a"],
  ["C7.2 one key for every client", "src/edge-limit.ts", "const a = await edgeOne(perClient, `${route}:ip:${client}`)", "const a = await edgeOne(perClient, `${route}:ip`)"],
  ["C7.2 audio skips the edge limit", "src/index.ts", "    const edge = edgeRefusal(req, env, rid, await edgeLimit(env.RL_EXTRACT_CLIENT, env.RL_EXTRACT_ALL, 'stt', client), 'voice')\n    if (edge) return edge", "    void edgeRefusal"],
  ["C7.2 TTS skips the edge limit", "src/index.ts", "    const edge = edgeRefusal(req, env, rid, await edgeLimit(env.RL_TTS_CLIENT, env.RL_TTS_ALL, 'tts', g.client), 'read-aloud')\n    if (edge) return edge", "    void edgeLimit"],
  ["C7.2 TTS spends the voice limits", "src/index.ts", "edgeLimit(env.RL_TTS_CLIENT, env.RL_TTS_ALL, 'tts', g.client)", "edgeLimit(env.RL_EXTRACT_CLIENT, env.RL_EXTRACT_ALL, 'tts', g.client)"],
  ["C7.2 Lyzr skips the edge limit", "src/index.ts", "if (v !== 'ok') return log(JSON.stringify({ event: 'lyzr_shadow', requestId: rid, outcome: v === 'limited' ? 'edge_limited' : 'edge_unavailable' }))", ""],
  ["C7.2 edge limit spent before the token check", "src/index.ts", "    const g = gate(req, env, rid, 'tts')\n    if (g instanceof Response) return g", "    await edgeLimit(env.RL_TTS_CLIENT, env.RL_TTS_ALL, 'tts', 'pre')\n    const g = gate(req, env, rid, 'tts')\n    if (g instanceof Response) return g"],
  ["C6 TTS on by default", "src/index.ts", "export const ttsEnabled = (env: Env) => env.TTS_ENABLED === 'true'", "export const ttsEnabled = (env: Env) => env.TTS_ENABLED !== 'false'"],
  ["C6 cache bypassed (every repeat costs credits)", "src/index.ts", "if (cached) return wavOut(cached, 'hit')", ""],
  ["C6 TTS credit guard off", "src/index.ts", "if (!ttsBudget.take(ttsMax(env))) return", "if (false) return"],
  ["C6 control characters accepted", "src/index.ts", "return f('invalid_body', '\"text\" has control characters.')", "void 0"],
  ["C6 failures cached", "src/index.ts", "if (r.ok) { ttsCache.set(key, r.wav); return wavOut(r.wav, 'miss') }", "ttsCache.set(key, (r as { wav?: Uint8Array }).wav ?? new Uint8Array(0)); if (r.ok) return wavOut(r.wav, 'miss')"],
  ["C6 non-WAV audio accepted", "src/tts/sarvam-tts.ts", "if (!wav || !isWav(wav))", "if (!wav)"],
  ["C6 TTS error bodies read", "src/tts/sarvam-tts.ts", "      await res.body?.cancel().catch(() => {})\n      const st = res.status", "      await res.text()\n      const st = res.status"],
  ["C6.1 point after हज़ार spoken", "src/tts/speak.ts", "if (n >= 1000n && n % 1000n === 0n) return null", ""],
  ["C6.1 trailing zeros read", "src/tts/speak.ts", "const digits = f.replace(/0+$/, '')", "const digits = f"],
  ["C6.1 crore dropped", "src/tts/speak.ts", "if (crore) parts.push(say(Number(crore)), lang === 'hi' ? 'करोड़' : 'crore')", ""],
  ["C6.1 basis on a percent allowed", "src/tts/speak.ts", "    if (unit !== 'rupees') return null\n", ""],
  ["R12 deadline only via abort (no race)", "src/net.ts", "return await Promise.race([work, deadline])", "return await work"],
  ["R12 body read without cap", "src/net.ts", "if (size > cap) { await reader.cancel().catch(() => {}); return null }", ""],
  ["R12 Content-Length ignored", "src/net.ts", "if (Number.isFinite(declared) && declared > cap) { await res.body?.cancel().catch(() => {}); return null }", ""],
  ["R12 Sarvam error bodies read", "src/sarvam.ts", "if (!res.ok) { await res.body?.cancel().catch(() => {}); return { kind: 'status', status: res.status } }", "if (!res.ok) { await res.text(); return { kind: 'status', status: res.status } }"],
  ["credit guard off", "src/index.ts", "if (!budget.take(shadowMax(env))) {", "if (false) {"],
  ["credit guard junk value = unlimited", "src/index.ts", "Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 500) : 20", "Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 500) : 1e9"],
  ["C4.2 extra reply properties accepted", "src/extract/lyzr.ts", "if (Object.keys(o).some((k) => !allowedTop.has(k))) return null", ""],
  ["C4.2 values inside a mapping accepted", "src/extract/lyzr.ts", "if (keys.length !== 2 || !keys.includes('candidateId') || !keys.includes('fieldId')) return null", "if (!keys.includes('candidateId') || !keys.includes('fieldId')) return null"],
  ["C4.2 unknown candidate ids accepted", "src/extract/lyzr.ts", "if (!ID_RE.test(candidateId) || !candidateIds.has(candidateId)) return null", ""],
  ["C4.2 unknown field keys accepted", "src/extract/lyzr.ts", "if (!(FIELD_KEYS as readonly string[]).includes(fieldId)) return null\n    if (seen", "if (seen"],
  ["C4.2 duplicate mappings accepted", "src/extract/lyzr.ts", "if (seen.has(candidateId)) return null", ""],
  ["C4.2 empty candidates still call Lyzr", "src/extract/lyzr.ts", "if (candidates.length === 0) return { ok: true, mappings: [], notes: 0, ms: 0, skipped: true }", ""],
  ["C4.2 429 not told apart", "src/extract/lyzr.ts", "reason: res.status === 429 ? 'rate_limited' : 'http_error'", "reason: 'http_error'"],
  ["C4.2 too many candidates sent", "src/extract/lyzr.ts", "if (candidates.length > MAX_CANDIDATES) return { ok: false, reason: 'too_many_candidates', ms: 0 }", ""],
  ["C4.2 same session reused", "src/extract/lyzr.ts", "const session = opts.sessionId ?? `${env.LYZR_AGENT_ID}-${crypto.randomUUID()}`", "const session = opts.sessionId ?? `${env.LYZR_AGENT_ID}-fixed`"],
  ["C4.3 shadow on by default", "src/extract/shadow.ts", "export const shadowEnabled = (env: Env) => env.LYZR_SHADOW === 'true'", "export const shadowEnabled = (env: Env) => env.LYZR_SHADOW !== 'false'"],
  ["C4.3 shadow metrics count Lyzr rejections wrongly", "src/extract/shadow.ts", "if (lyzrMap.has(u.candidateId)) base.rejected[u.reason]", "if (true) base.rejected[u.reason]"],
  ["C4.3 replay re-runs shadow", "src/index.ts", "      limiter.refund(client) // a replay costs no provider call", "      shadow(env, ctx, '62500 रुपये 10 ग्राम का', rid)\n      limiter.refund(client) // a replay costs no provider call"],
  ["C4.3 text route skips the gate", "src/index.ts", "    const g = gate(req, env, rid)\n    if (g instanceof Response) return g\n    if (!/^application", "    if (!/^application"],
  ["ambiguous/superseded numbers become drafts", "src/extract/validate.ts", "return q.status === 'stated' && !q.bare", "return !q.bare"],
  ["bare number words become drafts", "src/extract/validate.ts", "q.status === 'stated' && !q.bare &&", "q.status === 'stated' &&"],
  ["money with unclear basis becomes a draft", "src/extract/validate.ts", "!q.basisUnclear && ", ""],
  ["bounds (\"at least\") become drafts", "src/extract/validate.ts", " && q.bound === undefined", ""],
  ["INT-09 unknown field keys accepted", "src/extract/validate.ts", "if (!isFieldKey(field)) {", "if (false) {"],
  ["one candidate mapped to two fields accepted", "src/extract/validate.ts", "if ((count.get(id) ?? 0) > 1) {", "if (false) {"],
  ["topic guard off (making number into GST)", "src/extract/validate.ts", "if (c.topic && !TOPIC_KEYS[c.topic].includes(field)) return", "if (false) return"],
  ["C410-03 mapper may override the words", "src/extract/validate.ts", "if (words && words !== field) {", "if (false) {"],
  ["C41-02 topic-less values ready", "src/extract/validate.ts", "if (!c.topic && !selfNamed) flag(d, 'no_field_word')", ""],
  ["old/new side guard off (numbers)", "src/extract/validate.ts", "if ((isOld && c.side === 'new') || (isNew && c.side === 'old')) return { refused: 'side_mismatch'", "if (false) return { refused: 'side_mismatch'"],
  ["C41-05 zero side guard off", "src/extract/validate.ts", "if ((isOld && c.side === 'new') || (isNew && c.side === 'old')) { unusedAt(id, z.span, 'side_mismatch'", "if (false) { unusedAt(id, z.span, 'side_mismatch'"],
  ["C41-05 zero skips past/mixed checks", "src/extract/validate.ts", "    commonChecks(d, c, f.key)\n", "\n"],
  ["C41-07 mixed old/new ignored", "src/extract/validate.ts", "if (sideMatters(field) && c.side === 'mixed') flag(d, 'side_unclear')", ""],
  ["C410-05 mixed old/new ignored for pieces", "src/extract/validate.ts", "k.startsWith('piece.') || k.startsWith('quote.old')", "k.startsWith('quote.old')"],
  ["net/gross guard off", "src/extract/validate.ts", "if ((field === 'piece.?.grossWeight' && c.weightKind === 'net')", "if (false && (field === 'piece.?.grossWeight' && c.weightKind === 'net')"],
  ["mixed net/gross ignored", "src/extract/validate.ts", "if (c.weightKind === 'mixed') flag(d, 'weight_kind_unclear')", ""],
  ["grams next to a price taken as weight", "src/extract/validate.ts", "if (isWeight && c.topic !== 'weight' && c.sentenceUnits.includes('INR')) return { refused: 'possible_rate_basis' }", ""],
  ["INT-03 out-of-range prefilled", "src/extract/validate.ts", "if (a.outOfRange) flag(d, 'out_of_range')", ""],
  ["INT-08 past values prefilled", "src/extract/validate.ts", "  if (c.past) flag(d, 'past_value')\n", "\n"],
  ["INT-04 drafts marked confirmed", "src/extract/validate.ts", "    status: 'ready', issues: [], origin, confirmed: false,\n  }\n  commonChecks(d, c, field)", "    status: 'ready', issues: [], origin, confirmed: true as false,\n  }\n  commonChecks(d, c, field)"],
  ["INT-06 rate basis flag dropped", "src/extract/validate.ts", "if (a.basis) flag(d, 'confirm_rate_basis')", ""],
  ["INT-02 \"not known\" does not block values", "src/extract/validate.ts", "for (const m of made) if ((SUBJECT_KEYS[u.subject] ?? []).includes(m.draft.key)) flag(m.draft, 'also_said_unknown')", ""],
  ["C41-01 unmapped evidence ignored", "src/extract/validate.ts", "if (drafted.has(cl.q)) continue", "continue"],
  ["C410-01 claims compared by number only", "src/extract/validate.ts", "[d.value, d.unit, d.kind ?? '', d.basis?.perGrams ?? '', d.side ?? '', d.direction ?? '', d.percentBase ?? '', ctx.included ? 'incl' : '']", "[d.value]"],
  ["C410-01 rate denominator not compared", "src/extract/validate.ts", "d.basis?.perGrams ?? '', ", ""],
  ["C410-01 cash direction not compared", "src/extract/validate.ts", "d.direction ?? '', ", ""],
  ["C410-01 percent base not compared", "src/extract/validate.ts", "d.percentBase ?? '', ", ""],
  ["C410-01 GST inclusion not compared", "src/extract/validate.ts", "ctx.included ? 'incl' : ''", "''"],
  ["omitted repeat does not pass on its blocking issues", "src/extract/validate.ts", "for (const i of cl.a.draft.issues) if (isBlocking(i)) flag(d, i)", ""],
  ["C41-13 ineligible evidence ignored", "src/extract/validate.ts", "if (!isEligible(cl.q)) { flag(d, 'unresolved_evidence'); continue }", "if (!isEligible(cl.q)) continue"],
  ["C41-13 unreadable numbers ignored", "src/extract/validate.ts", "for (const m of made) if (TOPIC_KEYS[c.topic].includes(m.draft.key)) flag(m.draft, 'unreadable_value')", ""],
  ["INT-01 competing drafts not blocked", "src/extract/validate.ts", "} else if (new Set(group.map((m) => m.meaning.sig)).size > 1) {", "} else if (false) {"],
  ["C41-03 equal piece weights merged", "src/extract/validate.ts", "if (group[0]!.draft.key.startsWith('piece.')) {", "if (false) {"],
  ["C41-04 merge keeps only the first status", "src/extract/validate.ts", "if (RANK[d.status] > RANK[keep.status]) keep.status = d.status", ""],
  ["conflicting \"none\" prefilled", "src/extract/validate.ts", "if (z.conflict) flag(d, 'also_said_none')", ""],
  ["C410-04 net > gross not checked", "src/extract/validate.ts", "if (net.cmp(gross) > 0) flag(d, 'net_more_than_gross')", ""],
  ["D02 hallmark mismatch not flagged", "src/extract/validate.ts", "if (diff.cmp(lim) > 0 || diff.cmp(Dec.of(0).sub(lim)) < 0) flag(d, 'hallmark_mismatch')", ""],
  ["R10-07 \"not verified\" ignored", "src/extract/validate.ts", "if (c.unverified) flag(d, 'not_verified')", ""],
  ["D04 unknown cash direction ready", "src/extract/validate.ts", "if (d.direction === null) flag(d, 'confirm_direction')", ""],
  ["D06 \"GST included\" ignored", "src/extract/validate.ts", "if (field === 'quote.gst' && c.included) flag(d, 'gst_inclusion_said')", ""],
  ["D07 odd percent base ready", "src/extract/validate.ts", "if (c.percentBase === 'unclear') flag(d, 'percent_base_unclear')", "if (false) flag(d, 'percent_base_unclear')"],
  ["D07 unspoken percent base not flagged", "src/extract/validate.ts", "else if (c.percentBase === null) flag(d, 'confirm_percent_base')", ""],
  ["C410-02 making % of weight looks like pct_of_gold", "src/extract/validate.ts", "      delete d.kind\n      flag(d, 'percent_base_unsupported')", ""],
  ["D09 stones not flagged", "src/extract/validate.ts", "if (c.nonGold) flag(d, 'has_non_gold')", ""],
  ["karat converted to fineness", "src/extract/fields.ts", "if (q.unit === 'karat') return { refused: 'karat_not_fineness' }", "if (q.unit === 'karat') return { unit: 'ppt', outOfRange: false }"],
  ["making per 10 g accepted", "src/extract/fields.ts", "        if (!isOneGram(q)) return { refused: 'basis_not_per_gram' }\n        return { unit: 'rupees', kind: 'per_gram'", "        return { unit: 'rupees', kind: 'per_gram'"],
  ["rate without basis accepted", "src/extract/fields.ts", "      if (!q.per) return { refused: 'needs_rate_basis' }\n      if (q.per.unit !== 'g') return { refused: 'tola_not_supported' }", "      if (!q.per) return { unit: 'rupees', outOfRange: false }\n      if (q.per.unit !== 'g') return { refused: 'tola_not_supported' }"],
  ["rate range lower bound too low", "src/extract/fields.ts", "ratePerGram: ['1000', '50000'],", "ratePerGram: ['100', '50000'],"],
  ["GST range too wide", "src/extract/fields.ts", "gstPct: ['0', '28'],", "gstPct: ['0', '40'],"],
  ["net weight mapped as gross", "src/extract/rules.ts", "c.weightKind === 'net' ? 'piece.?.netWeight' : 'piece.?.grossWeight'", "'piece.?.grossWeight'"],
  ["unitless number guessed as rupees/grams", "src/extract/rules.ts", "return skip(c.topic === 'rate' ? 'rate_without_basis' : 'no_unit')", "return c.topic === 'rate' ? 'rate.price' : 'piece.?.grossWeight'"],
  ["context window crosses sentence ends", "src/extract/context.ts", "for (let i = span.start - 1; i >= 0; i--) if (isEnd(t, i)) { sStart = i + 1; break }", ""],
  ["C41-06 net/gross after the number ignored", "src/extract/context.ts", "const near = [...before, ...afterNear]", "const near = [...before]"],
  ["previous clause topic leaks to the next number", "src/extract/context.ts", "    if (last) head = head.slice(last.index! + last[0].length)", ""],
  ["after-window not stopped at a comma", "src/extract/context.ts", "const afterNear = words(stop >= 0 ? tail.slice(0, stop) : tail)", "const afterNear = words(tail)"],
  ["C410-02 \"gold weight\" read as gold value", "src/extract/context.ts", "  else if (bw) percentBase = 'weight'\n", "  else if (bg) percentBase = 'gold_value'\n  else if (bw) percentBase = 'weight'\n"],
  ["hallmark half read without its pair", "src/extract/context.ts", "return contextAt(p, span, q.id, false, pair?.id)", "return contextAt(p, q.span, q.id)"],
]


/** Async child run, so signal handlers (Ctrl+C, kill, timeout) can run and restore the files at any moment. */
function run(cmd, args, opts) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d))
    c.on('close', (status) => resolve({ status, out }))
    c.on('error', () => resolve({ status: 1, out }))
  })
}

async function runTests() {
  const r = await run(process.execPath, [VITEST, 'run', 'src/extract', 'src/c43.test.ts', 'src/review12.test.ts', 'src/tts', 'src/c72.test.ts', 'src/c721.test.ts', '--reporter=dot'], { cwd: WORK })
  const clean = r.out.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g'), '')
  const failed = Number((clean.match(/Tests\s+(\d+) failed/) ?? [])[1] ?? 0)
  const passed = Number((clean.match(/Tests\s+(?:\d+ failed \| )?(\d+) passed/) ?? [])[1] ?? 0)
  const first = (clean.match(/FAIL\s+\S+\s+>\s+(.+)/) ?? [])[1]?.slice(0, 90) ?? ''
  return { code: r.status, failed, passed, first }
}

const base = await runTests()
if (base.code !== 0 || base.failed !== 0 || base.passed === 0) { console.log('Baseline test run is not green.'); cleanup(); process.exit(2) }
console.log(`Baseline: ${base.passed} tests passed.\n`)
let bad = 0
try {
  for (const [name, file, from, to] of M) {
    if (!orig[file].includes(from)) { console.log(`?  PATTERN NOT FOUND  ${name}`); bad++; continue }
    writeFileSync(join(WORK, file), orig[file].replace(from, to))
    const r = await runTests()
    restore()
    if (r.failed > 0) console.log(`✓ caught (${r.failed} failed)  ${name}  ← ${r.first}`)
    else if (r.code !== 0) { console.log(`✗ ERROR (no failed tests)  ${name}`); bad++ }
    else { console.log(`✗ SURVIVED  ${name}`); bad++ }
  }
} finally { restore(); cleanup() }
console.log(bad ? `\n${bad} of ${M.length} mutations NOT caught` : `\nAll ${M.length} mutations caught by failing tests.`)
process.exit(bad ? 1 : 0)
