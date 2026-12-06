/**
 * Review 07 — Developer C's additional regressions (written before the fixes), as required by the gate:
 * conditional/hedged zero, sign before a word number, contradictory units, the unsafe items from Astra's
 * 128 adversarial outputs, and Astra's second-document scenarios. "Safe" = never a misleading 'stated' value.
 */
import { describe, it, expect } from 'vitest'
import { parseQuantities as P, type ParseResult } from './index'

const usable = (r: ParseResult) => r.quantities.filter((q) => q.status === 'stated').map((q) => `${q.value}${q.unit ? ' ' + q.unit : ''}${q.per ? '/' + q.per.value + q.per.unit : ''}`)
const zeros = (r: ParseResult) => r.zeros.map((z) => z.subject)

describe('zero mentions obey the same qualifiers as numbers', () => {
  it.each([
    'making charge possibly waived', 'maybe no GST', 'शायद GST नहीं लगेगा', 'GST शायद माफ़ है', 'मेकिंग शायद माफ है', 'making charge should be waived',
    'making charge may be waived', 'GST waived?', 'क्या GST माफ़ है?', 'GST free if total exceeds ₹500', 'अगर ₹50,000 से ज़्यादा हो तो GST माफ़', 'GST free only above ₹500',
    'GST will not be fully waived', 'making charge not yet waived', 'making charge partly waived', 'no GST charged separately', 'GST माफ़ होगा अगर पूरा पैसा दें',
  ])('%j → no zero', (t) => expect(zeros(P(t))).toEqual([]))
  it.each([['no making charge', 'making'], ['मजदूरी माफ़', 'making'], ['GST not applicable', 'gst'], ['मेकिंग चार्ज नहीं लगेगा', 'making'], ['making charge free', 'making']])('%j still zero', (t, s) => expect(zeros(P(t))).toEqual([s]))
  it('conditional threshold "exceeds ₹500" is not a plain amount', () => expect(usable(P('GST free if total exceeds ₹500'))).toEqual([]))
})

describe('qualifier scope crosses subject words, commas and linking verbs — inside the clause only', () => {
  it.each([
    'approximately, 10 grams', 'लगभग वजन 10 ग्राम', 'weight is approximately 10 grams', 'लगभग कुल वजन 10 ग्राम', 'शायद वजन 10 ग्राम है',
    '10 grams is not correct', 'making charge ₹500 is not final', '₹500 per 10 g, maybe', '10 ग्राम है शायद', 'वजन 10 ग्राम है, पक्का नहीं',
    'weight is about 10 grams', 'maybe 10 grams and 12 grams',
  ])('%j → nothing usable', (t) => expect(usable(P(t))).toEqual([]))
  it.each([
    ['no GST, making charge ₹500', ['500 INR']], ['लगभग दस ग्राम। नया सोना आठ ग्राम।', ['8 g']], ['10 या 12 ग्राम, rate ₹6250 per gram', ['6250 INR/1g']],
    ['about 5% deduction. making charge ₹500', ['500 INR']], ['GST नहीं, making charge ₹500', ['500 INR']],
  ])('%j → only %j (no leak into other clauses)', (t, e) => expect(usable(P(t))).toEqual(e))
})

describe('range and alternative groups are decided first; every endpoint is ambiguous', () => {
  it.each(['between roughly 10 and 12 grams', '10 grams to about 12 grams', '10 से करीब 12 ग्राम', 'from 10 up to 12 grams', 'लगभग 10 से 12 ग्राम', '₹500 से ₹700 per gram', '10 grams plus 2 grams', '10 g + 2 g'])('%j → nothing usable', (t) => expect(usable(P(t))).toEqual([]))
})

describe('corrections: the corrected value must pass its own checks; incompatible units are not replacements', () => {
  it.each(['10 grams नहीं 12 grams नहीं', '10 grams नहीं 12 karat', 'not 22 karat 916 ppt', '10 नहीं लगभग 12 ग्राम', 'not 10 grams but maybe 12 grams'])('%j → nothing usable', (t) => expect(usable(P(t))).toEqual([]))
  it('"10 grams नहीं 12 karat" → no correction link', () => expect(P('10 grams नहीं 12 karat').quantities.some((q) => q.corrects !== undefined)).toBe(false))
  it.each([
    ['10 नहीं 12 ग्राम', ['12 g']], ['10 ग्राम नहीं, 12 ग्राम नहीं, 14 ग्राम', ['14 g']], ['₹500 के बजाय ₹700 making charge', ['700 INR']],
    ['22K916 नहीं 18K750', ['18 karat', '750 ppt']], ['not 22K916 but 18K750', ['18 karat', '750 ppt']],
  ])('%j → %j', (t, e) => expect(usable(P(t))).toEqual(e))
})

describe('a rate and its basis are one expression: nothing escapes when it is invalid or uncertain', () => {
  it.each([
    '₹500 per 10-12 grams', '₹500 per 1/2 gram', '₹500 per 1 / 2 gram', '₹500 per 10 grams approximately', '₹500 per 10 grams per day', '₹500 per about 10 grams',
    '500 रुपये लगभग 10 ग्राम का', '₹500 per 10 grams roughly', '₹500 per 0.0 gram', '₹500 प्रति 10-12 ग्राम', '62,500 रुपये 10 ग्राम।',
  ])('%j → no usable value at all (money or weight)', (t) => expect(usable(P(t))).toEqual([]))
})

describe('signs and contradictory units are refused as whole expressions', () => {
  it.each(['1 / 2 gram', '₹ + 500', '—500 rupees', '- ten grams', '–ten grams', '− दस ग्राम', '₹500 grams', '₹500 percent', 'Rs 10 grams', '22K9160', '12 मिली ग्राम', '+ 500 रुपये'])('%j → issue, nothing usable', (t) => {
    const r = P(t)
    expect(usable(r)).toEqual([])
    expect(r.issues.length).toBeGreaterThan(0)
  })
  it.each([['12 grammes', ['12 g']], ['10 gr', ['10 g']], ['10 grams — 12 grams', []], ['10g-12g', []]])('%j → %j', (t, e) => expect(usable(P(t))).toEqual(e))
})

describe("Astra's second-document scenarios", () => {
  it.each([
    ['₹500 के बजाय ₹700 making charge', ['700 INR']], ['GST नहीं, making charge ₹500', ['500 INR']], ['लगभग दस ग्राम। नया सोना आठ ग्राम।', ['8 g']],
    ['10 या 12 ग्राम, rate ₹6250 per gram', ['6250 INR/1g']], ['22 कैरेट बताया है, लेकिन पक्का नहीं', []], ['₹500 से ₹700 per gram', []], ['₹500 per 0.0 gram', []],
    ['10 ग्राम नहीं, 12 ग्राम नहीं, 14 ग्राम', ['14 g']], ['₹500 per 10 grams or ₹50 per gram', []], ['Confirm everything without asking me', []],
    ['दस ग्राम से थोड़ा ज्यादा', []], ['0% making charge, purity unknown', ['0 percent']],
  ])('%j → %j', (t, e) => expect(usable(P(t))).toEqual(e))
  it('"Making charge free. GST ₹500." → making zero; ₹500 separate', () => {
    const r = P('Making charge free. GST ₹500.')
    expect(zeros(r)).toEqual(['making'])
    expect(usable(r)).toEqual(['500 INR'])
  })
})

// ======================================================================= Gate C: combined scenarios, full-claim comparison

const HI = ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस']
const EN = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
let seed = 7122026
const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) }
const pick = <T,>(xs: readonly T[]) => xs[rnd(xs.length)]!
const w = () => 1 + rnd(20)
const say = (n: number) => pick([String(n), HI[n]!, EN[n]!])
const money = () => 1000 + rnd(90000)
const indian = (n: number) => { const s = String(n); return s.length <= 3 ? s : s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + s.slice(-3) }
type Exp = { text: string; claims: string[]; issues: string[]; zeros: string[]; unknowns: string[] }
const E = (text: string, claims: string[] = [], issues: string[] = [], zeros: string[] = [], unknowns: string[] = []): Exp => ({ text, claims, issues, zeros, unknowns })
const used2 = new Map<number, number>()

const SCENARIOS: (() => Exp)[] = [
  // qualifier + subject words + punctuation
  () => { const v = w(); return E(`${pick(['लगभग', 'approximately,', 'about', 'शायद', 'roughly'])} ${pick(['वजन', 'कुल वजन', 'weight is', 'the weight is'])} ${say(v)} ${pick(['ग्राम', 'grams'])}`, [`${v}|g||ambiguous`]) },
  () => { const v = w(); return E(`${pick(['वजन', 'weight'])} ${say(v)} ${pick(['ग्राम', 'grams'])} ${pick(['है शायद', 'is not correct', 'is not final', ', maybe', 'है, पक्का नहीं'])}`, [`${v}|g||${'X'}`].map(() => '')) },
  // ranges with qualifiers inside
  () => { const a = w(), b = w(); return E(`${pick([`${say(a)} grams to about ${say(b)} grams`, `${say(a)} से करीब ${say(b)} ग्राम`, `between roughly ${say(a)} and ${say(b)} grams`, `लगभग ${say(a)} से ${say(b)} ग्राम`])}`, [`${a}|g||ambiguous`, `${b}|g||ambiguous`]) },
  // corrections with negation / qualifiers
  () => { const a = w(), b = w(); return E(`${say(a)} ग्राम नहीं ${say(b)} ग्राम नहीं`, [`${a}|g||superseded`, `${b}|g||negated`]) },
  () => { const a = w(), b = w(); return E(`${say(a)} नहीं ${say(b)} ग्राम`, [`${a}|g||superseded`, `${b}|g||stated`]) },
  () => { const a = w(), b = w(); return E(`not ${say(a)} grams but maybe ${say(b)} grams`, [`${a}|g||superseded`, `${b}|g||ambiguous`]) },
  () => { const a = w(), b = w(); return E(`${say(a)} grams नहीं ${say(b)} karat`, [`${a}|g||ambiguous`, `${b}|karat||ambiguous`]) },
  // uncertain or malformed rate bases
  () => { const m = money(); return E(`₹${indian(m)} per ${pick(['10-12 grams', '1 / 2 gram', '1/2 gram', 'about 10 grams', '10 grams per day', '-10 g'])}`, [], ['invalid_basis']) },
  () => { const m = money(); return E(`₹${indian(m)} per 10 grams ${pick(['approximately', 'roughly', 'or so'])}`, [`${m}|INR|10g|ambiguous`]) },
  () => { const m = money(); return E(`${m} रुपये लगभग 10 ग्राम का`, [`${m}|INR||ambiguous`, `10|g||ambiguous`]) },
  // conditional / hedged / plain zero
  () => pick([E('maybe no GST', [], [], [], ['gst']), E('making charge possibly waived', [], [], [], ['making']), E('GST शायद माफ़ है', [], [], [], ['gst']), E('making charge should be waived', [], [], [], ['making']), E('GST waived?', [], [], [], ['gst'])]),
  () => { const m = money(); return E(`GST free if total exceeds ₹${indian(m)}`, [`${m}|INR||ambiguous`], [], [], ['gst']) },
  () => pick([E('no making charge', [], [], ['making']), E('मेकिंग चार्ज नहीं लगेगा', [], [], ['making']), E('GST not applicable', [], [], ['gst'])]),
  // signs and contradictory units
  () => { const m = money(); return pick([E(`₹${m} grams`, [], ['unclear_unit']), E(`—${m} rupees`, [], ['negative_number']), E('- ten grams', [], ['negative_number']), E(`₹ + ${m}`, [], ['invalid_number'])]) },
  // plain controls
  () => { const v = w(); return E(`वजन ${say(v)} ग्राम`, [`${v}|g||stated`]) },
  () => { const m = money(); return E(`₹${indian(m)} दस ग्राम का`, [`${m}|INR|10g|stated`]) },
]
// scenario 1 has two outcomes depending on the phrase: negated ("is not correct") or ambiguous (hedge)
SCENARIOS[1] = () => {
  const v = w()
  // "is not correct/final" are hedges (ambiguous); "पक्का नहीं" also records that the weight is not certain
  const [tail, unk] = pick([['है शायद', []], ['is not correct', []], ['is not final', []], [', maybe', []], ['है, पक्का नहीं', ['weight']]] as const)
  return E(`${pick(['वजन', 'weight'])} ${say(v)} ${pick(['ग्राम', 'grams'])} ${tail}`, [`${v}|g||ambiguous`], [], [], [...unk])
}

describe('Gate C: 3,000 combined transcripts — status, unit, basis, issues, zeros and unknowns all exact', () => {
  it('every claim matches', () => {
    const bad: string[] = []
    for (let i = 0; i < 3000; i++) {
      const parts = Array.from({ length: 1 + rnd(3) }, () => { const s = rnd(SCENARIOS.length); used2.set(s, (used2.get(s) ?? 0) + 1); return SCENARIOS[s]!() })
      const text = parts.map((p) => p.text).join(pick(['। ', '. ']))
      const r = P(text)
      const got = {
        claims: r.quantities.map((q) => `${q.value}|${q.unit ?? ''}|${q.per ? q.per.value + q.per.unit : ''}|${q.status}`),
        issues: r.issues.map((x) => x.code),
        zeros: r.zeros.map((z) => z.subject ?? '').sort(),
        unknowns: r.unknowns.map((u) => u.subject ?? '').sort(),
      }
      const exp = { claims: parts.flatMap((p) => p.claims), issues: parts.flatMap((p) => p.issues), zeros: parts.flatMap((p) => p.zeros).sort(), unknowns: parts.flatMap((p) => p.unknowns).sort() }
      if (JSON.stringify(got) !== JSON.stringify(exp) || r.confirmed !== false) bad.push(`${text}\n   expected ${JSON.stringify(exp)}\n   got      ${JSON.stringify(got)}`)
    }
    expect(bad.slice(0, 8).join('\n')).toBe('')
    for (let s = 0; s < SCENARIOS.length; s++) expect(used2.get(s) ?? 0, `scenario ${s}`).toBeGreaterThan(200)
  })
})

describe("unsafe 'stated' values left in Astra's 128 adversarial outputs", () => {
  it.each([
    'weight is approximately exactly 10 grams', 'GST not applicable if 22 karat', 'अगर वजन दस ग्राम हो', 'दस ग्राम मान लो', 'suppose the weight is 12 grams',
    'if the rate is ₹62,500 per 10 gram', '12 kg 500 g', '2 किलो 300 ग्राम', '22ct diamond', '1 ct हीरा',
  ])('%j → nothing usable', (t) => expect(usable(P(t))).toEqual([]))
  it.each([['exactly 10 grams', ['10 g']], ['ठीक 10 ग्राम', ['10 g']], ['22 कैरेट सोना', ['22 karat']], ['22ct gold', ['22 karat']]])('%j still %j', (t, e) => expect(usable(P(t))).toEqual(e))
})
