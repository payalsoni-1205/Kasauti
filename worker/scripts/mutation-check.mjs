#!/usr/bin/env node
// Mutation check for the C3 number parser. Each mutation re-introduces one bug that a review found.
// A mutation counts as CAUGHT only when the test run reports failed tests (an import/compile error is an ERROR,
// not a catch). Mutations are made in a temporary copy, never in src/.
//   node scripts/mutation-check.mjs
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

const FILE = join(WORK, 'src/numbers/parse.ts')
const LEX = join(WORK, 'src/numbers/lexicon.ts')
const original = readFileSync(FILE, 'utf8')
const lexOriginal = readFileSync(LEX, 'utf8')
const restore = () => { writeFileSync(FILE, original); writeFileSync(LEX, lexOriginal) }
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { cleanup(); process.exit(130) })
process.on('uncaughtException', (e) => { cleanup(); console.error(e); process.exit(1) })
/** Mutations of the word lists (lexicon.ts). */
const LEX_MUTATIONS = [
  ['R07-adv conditional values ("if 22 karat", "अगर", "मान लो") stay stated', ["  K('if'), K('unless'), K('suppose'), K('supposing'), K('assume'), K('assuming'), K('अगर'), K('यदि'), K('मान लो'), K('मान लीजिए')]", ']']],
  ['R07-adv "approximately exactly 10" stays stated', ["export const SCOPE_SKIP = new Set([',', 'exactly', 'precisely', key('बिल्कुल'), key('ठीक'), ", "export const SCOPE_SKIP = new Set([',', "]],
]

/** [name, ...[from, to] pairs] */
const MUTATIONS = [
  // review 05
  ['C3-01 leading zeros after a spoken point are lost', ['digits: first.text.replace(', 'digits: String(Number(first.text)).replace(']],
  ['C3-02/03 minus sign is dropped', ['    if (signed) {', '    if (false) {']],
  ['C3-02 leading decimal point accepted', ["if (t.text === '.' && toks[i + 1]?.kind === 'num'", "if (false && toks[i + 1]?.kind === 'num'"]],
  ['C3-05 second decimal point accepted', ["if (closed || fractional()) return new Invalid('invalid_number', 'More than one decimal point', fr.next)", '']],
  ['C3-06 zero rate basis accepted', ['(a && a.value.isZero() ?', '(false ?']],
  ['C3-07 "not free"/"माफ़ नहीं" is a zero', ['if (!negNear) addZeroIfPlain(subj, i, i, waiveIdx)', 'addZeroIfPlain(subj, i, i, waiveIdx)']],
  ['C3-08 purity/weight/rate can be zero', ['if (!ZERO_ALLOWED.has(subject)) return addUnknown(subject, a, b)', '']],
  ['C3-09 negation around a number ignored', ["if (toks[s0 - 1]?.k === 'not' || negAfter) q.status = 'negated'", "if (toks[s0 - 1]?.k === 'not') q.status = 'negated'"]],
  ['C3-10 "not X but Y" is not a correction', ['(prevNot && (ks.length === 0 || is(BUT)))', '(prevNot && ks.length === 0)']],
  ['C3-11 nested fraction words accepted (both guards removed)', ['if (nextTok && (FRAC_PREFIX.has(nextTok.k) || FRAC_WORD.has(nextTok.k))) {', 'if (false) {'], ['if (nx.comma || !nx.whole || nx.v.cmp(ONE) < 0) {', 'if (nx.comma || nx.v.cmp(ONE) < 0) {']],
  ['C3-12 पौने/साढ़े before zero accepted', ['if (nx.comma || !nx.whole || nx.v.cmp(ONE) < 0) {', 'if (nx.comma) {']],
  ['C3-13 "or" across units not ambiguous', ['if (allKs.some((k) => OR.has(k)) && allKs.every(', 'if (compatible(qa, qb) && allKs.some((k) => OR.has(k)) && allKs.every(']],
  ['C3-14 spans on NFC text', ['  const text = input\n', "  const text = input.normalize('NFC')\n"]],
  ['C3-L02 any "k" is karat', ['if (u.letter && !KARAT_VALUES.has(core.value.toString()))', 'if (false)']],
  ['C3-L03 "…10 ग्राम का हार" is a basis', ['if (w && end !== null && endsAsBasis(end)) return zero(a, end)', 'if (w && end !== null) return zero(a, end)']],
  ['C3-L04 unit not shared across a group', ['for (let changed = true; changed; ) {', 'for (let changed = false; changed; ) {']],
  ['earlier: सवा लाख dropped', ["if (nx && (nx.t === 'hundred' || nx.t === 'big')) {", 'if (false) {']],
  ['unsupported unit (माशा, kg, kilograms) accepted', ['if (nextTok && unsupportedUnitWord(nextTok.k)) return', 'if (false) return']],
  ['पौने adds instead of subtracting', [': nx.v.sub(QUARTER)', ': nx.v.add(QUARTER)']],
  // review 06
  // R06-01 is guarded twice: the qualifier window spans both halves, and the halves share their final status; remove both
  ['R06-01 hallmark halves treated as separate numbers', ['if (rank[o.status] > rank[q.status]) {', 'if (false) {'], ['const first = q.hallmark !== undefined && q.hallmark < x ? pend[q.hallmark]! : q', 'const first = q'], ['const last = q.hallmark !== undefined && q.hallmark > x ? pend[q.hallmark]! : q', 'const last = q']],
  ['R06-02 "per" without a weight leaves money usable', ["return new Invalid('invalid_basis', 'The rate basis needs one positive weight in grams or tola (\"per 10 gram\")'", "return null; void ('invalid_basis', 'The rate basis needs one positive weight in grams or tola (\"per 10 gram\")'"]],
  ['R06-02 negative basis after "per" leaves money usable', ["return new Invalid('invalid_basis', 'A rate basis cannot be negative or signed'", "return null; void ('invalid_basis', 'A rate basis cannot be negative or signed'"]],
  ['R06-03 "not included / mentioned" treated as given', ['const notGiven = has(rest, NOT_GIVEN_WORDS) || has(rest, INFO_WORDS)', 'const notGiven = false']],
  ['R06-03 bare negation of a charge becomes zero', ['    addUnknown(subj, i, negIdx)\n', '    addZero(subj, i, negIdx)\n']],
  ['R06-04 zero/unknown vs number conflicts ignored', ['if (SUBJECT_UNITS[m.subject](q) || subjectNear(q, m.subject)) { setAmbiguous(q, kind); m.conflict = true }', '']],
  ['R06-05 bounds become exact values', ['    if (bb || ba) {', '    if (false) {']],
  ['R06-06 approximate values stay stated', ["      setAmbiguous(q, 'approximate')\n", '']],
  ['R06-06 hedges ignored ("maybe", "not exactly")', ["if (hedged) { setAmbiguous(q, 'hedged'); continue }", '']],
  ['R06-06 "or maybe" not ambiguous', ['allKs.some((k) => OR.has(k)) && allKs.every(', 'allKs.length === 1 && OR.has(allKs[0]!) && allKs.every(']],
  ['R06-06 "between X and Y" not a range', ['if (ks.length === 1 && AND.has(ks[0]!) && (BETWEEN_WORD', 'if (false && (BETWEEN_WORD']],
  ['R06-07 "and" after lakh/thousand not joined', [' || (current === null && lastBig !== Infinity)', '']],
  ['R06-08 "1e3", "12abc" read as numbers', ["if (nextTok?.kind === 'word' && nextTok.attached && !UNIT_AFTER.has(nextTok.k)) {", 'if (false) {']],
  ['R06-08 "1/2" read as two numbers', ["if (t.kind === 'num' && toks[i + 1]?.text === '/'", "if (false && toks[i + 1]?.text === '/'"]],
  ['R06-09 "+" sign dropped', ["if (t.text === '+' && startsNumber(i + 1) && lastEnd !== i - 1) {", 'if (false) {']],
  ['R06-fuzz unit word ("कैरेट") taken as a subject', ['if (!subj || used.has(i) || qTokens.has(i)) continue', 'if (!subj || used.has(i)) continue']],
  ['R06-fuzz zero/unknown deduplicated across sentences', ['u.subject === subject && u.span.start === sp.start', 'u.subject === subject'], ['z.subject === subject && z.span.start === sp.start', 'z.subject === subject']],
  // review 07
  ['R07-01 hedged/conditional/partial zero claims accepted', ['if (blocked) addUnknown(subject, a, b)', 'if (false) addUnknown(subject, a, b)']],
  ['R07-02 qualifier cannot reach across subject words before the number', ['for (let x = s0 - 1, skipped = 0; x >= 0 && skipped < 4; x--) {', 'for (let x = s0 - 1, skipped = 0; x >= 0 && skipped < 0; x--) {']],
  ['R07-02 qualifier cannot reach across linking verbs after the number', ['for (let x = e0 + 1, skipped = 0; x < toks.length && skipped < 4; x++) {', 'for (let x = e0 + 1, skipped = 0; x < toks.length && skipped < 0; x++) {']],
  ['R07-02 a hedge leaks across a sentence end', ['const hedged = HEDGE_BEFORE.some((ph) => beforeHas(ph))', 'const hedged = HEDGE_BEFORE.some((ph) => beforeHas(ph) || phraseEndingAt(s0 - 2, ph))']],
  ['R07-03 filler words break range/correction detection', ['const ks = allKs.filter((k) => !BETWEEN_FILLER.has(k))', 'const ks = allKs']],
  ['R07-03 "to"/"से"/"up to" ranges not recognised', ["if (ks.length >= 1 && ks.length <= 2 && ks.every((k) => RANGE_WORDS.has(k) || RANGE.has(k))) {", 'if (false) {']],
  ['R07-04 a correcting value skips its own negation', ["if (q.status === 'stated') {\n      const negAfter", "if (q.status === 'stated' && q.corrects === undefined) {\n      const negAfter"]],
  ['R07-04 corrections across incompatible units', ["if (!compatible(qa, qb)) { markAmbiguous(a, bIdx, 'unclear_correction'); continue }", '']],
  ['R07-05 parts of a refused basis escape as numbers', ['  let n = 0\n  while (i < toks.length && n < 8) {', '  let n = 0\n  while (false) {']],
  ['R07-05 compound basis "per 10 grams per day" accepted', ["if (toks[end] && PER.has(toks[end]!.k)) return new Invalid('invalid_basis', 'A compound", "if (false) return new Invalid('invalid_basis', 'A compound"]],
  ['R07-05 money next to an unclear-basis weight stays usable', ["      setAmbiguous(q, 'basis_unclear')\n      setAmbiguous(w, 'basis_unclear')\n", '']],
  ['R07-06 a sign before a word number is dropped', ['const signed = (MINUS_SIGNS.has(t.text) && startsNumber(i + 1)', "const signed = (MINUS_SIGNS.has(t.text) && toks[i + 1]?.kind === 'num' && toks[i + 1]!.attached"]],
  ['R07-06 contradictory units ("₹500 grams") accepted', ["if (u && unit !== null && u.unit !== unit) return new Invalid('unclear_unit'", "if (false) return new Invalid('unclear_unit'"]],
  ['R07-06 spaced written fraction "1 / 2" read as numbers', ["if (t.kind === 'num' && toks[i + 1]?.text === '/' && toks[i + 2]?.kind === 'num') {", "if (t.kind === 'num' && toks[i + 1]?.text === '/' && toks[i + 1]!.attached && toks[i + 2]?.kind === 'num' && toks[i + 2]!.attached) {"]],
  ['R07-06 spaced "+" dropped', ["if (t.text === '+' && startsNumber(i + 1) && lastEnd !== i - 1) {", "if (t.text === '+' && toks[i + 1]?.kind === 'num' && toks[i + 1]!.attached) {"]],
  ['R07-fuzz subject-less "पक्का नहीं" not tied to its number', ['      u.subject = unitSubject(q)\n', '']],
  ['R07-adv "12 kg 500 g" leaves 500 g usable', ["if (q.code === 'unsupported_expression' && toks[q.next] && startsNumber(q.next)) {", 'if (false) {']],
  ['R07-adv "22ct diamond" read as gold karat', ["if (q.unit === 'karat' && afterStarts.concat([e0 + 2]).some((p) => toks[p] && STONE_WORDS.has(toks[p]!.k))) { setAmbiguous(q, 'stone_carat'); continue }", '']],
  ['R06-12 "एक दशमलव" returns 1', ["return new Invalid('invalid_number', 'Decimal point with no digits after it", "break; void ('invalid_number', 'Decimal point with no digits after it"]],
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
  const r = await run(process.execPath, [VITEST, 'run', 'src/numbers', '--reporter=dot'], { cwd: WORK })
  const clean = r.out.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g'), '')
  const failed = Number((clean.match(/Tests\s+(\d+) failed/) ?? [])[1] ?? 0)
  const passed = Number((clean.match(/Tests\s+(?:\d+ failed \| )?(\d+) passed/) ?? [])[1] ?? 0)
  const first = (clean.match(/FAIL\s+\S+\s+>\s+(.+)/) ?? [])[1]?.slice(0, 90) ?? ''
  return { code: r.status, failed, passed, first }
}

const base = await runTests()
if (base.code !== 0 || base.failed !== 0 || base.passed === 0) {
  console.log('Baseline test run is not green; fix the tests before running mutations.')
  cleanup()
  process.exit(2)
}
console.log(`Baseline: ${base.passed} tests passed.\n`)
let notCaught = 0
try {
  for (const [name, ...pairs] of MUTATIONS) {
    const missing = pairs.find(([from]) => !original.includes(from))
    if (missing) { console.log(`?  PATTERN NOT FOUND  ${name}`); notCaught++; continue }
    writeFileSync(FILE, pairs.reduce((src, [from, to]) => src.replace(from, to), original))
    const r = await runTests()
    restore()
    if (r.failed > 0) console.log(`✓ caught (${r.failed} failed)  ${name}  ← ${r.first}`)
    else if (r.code !== 0) { console.log(`✗ ERROR (no failed tests; run broke)  ${name}`); notCaught++ }
    else { console.log(`✗ SURVIVED  ${name}`); notCaught++ }
  }
} finally {
  restore()
}
try {
  for (const [name, ...pairs] of LEX_MUTATIONS) {
    const missing = pairs.find(([from]) => !lexOriginal.includes(from))
    if (missing) { console.log(`?  PATTERN NOT FOUND  ${name}`); notCaught++; continue }
    writeFileSync(LEX, pairs.reduce((src, [from, to]) => src.replace(from, to), lexOriginal))
    const r = await runTests()
    restore()
    if (r.failed > 0) console.log(`✓ caught (${r.failed} failed)  ${name}  ← ${r.first}`)
    else if (r.code !== 0) { console.log(`✗ ERROR (no failed tests; run broke)  ${name}`); notCaught++ }
    else { console.log(`✗ SURVIVED  ${name}`); notCaught++ }
  }
} finally {
  restore()
  cleanup()
}
const total = MUTATIONS.length + LEX_MUTATIONS.length
console.log(notCaught ? `\n${notCaught} of ${total} mutations NOT caught` : `\nAll ${total} mutations caught by failing tests.`)
process.exit(notCaught ? 1 : 0)
