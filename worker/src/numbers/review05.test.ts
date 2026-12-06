/**
 * Astra review 05 — every reproduced issue as a semantic regression test (written before the fixes).
 * "Safe" = the parser never returns a misleading usable value: it returns the right value, or an issue, or a
 * non-'stated' status. It never silently drops a sign, decimal digit, negation or modifier.
 */
import { describe, it, expect } from 'vitest'
import { parseQuantities as P, type ParseResult } from './index'

const usable = (r: ParseResult) => r.quantities.filter((q) => q.status === 'stated').map((q) => `${q.value}${q.unit ? ' ' + q.unit : ''}${q.per ? '/' + q.per.value + q.per.unit : ''}`)

describe('Astra review 05 — numeric bugs', () => {
  it('C3-01 "one point 05 grams" → 1.05 g (leading zero after a spoken point kept)', () => {
    expect(usable(P('one point 05 grams'))).toEqual(['1.05 g'])
    expect(usable(P('एक दशमलव 05 ग्राम'))).toEqual(['1.05 g'])
    expect(usable(P('two point zero five grams'))).toEqual(['2.05 g'])
    expect(usable(P('दो दशमलव शून्य पाँच ग्राम'))).toEqual(['2.05 g'])
  })
  it('C3-02 "₹.5" → never ₹5: invalid number issue, no usable value', () => {
    const r = P('₹.5')
    expect(usable(r)).toEqual([])
    expect(r.issues.length).toBeGreaterThan(0)
    expect(usable(P('.5 ग्राम'))).toEqual([])
  })
  it('C3-03 "₹-500" → never +500: negative flagged, no usable value', () => {
    for (const t of ['₹-500', '-500 रुपये', '−500 ग्राम', 'minus 500 rupees', 'माइनस 500 रुपये']) {
      const r = P(t)
      expect(usable(r), t).toEqual([])
      expect(r.issues.length, t).toBeGreaterThan(0)
    }
  })
  it('C3-03b a range dash is still a range, not a minus ("10-12 ग्राम")', () => {
    expect(P('10-12 ग्राम').quantities.map((q) => q.status)).toEqual(['ambiguous', 'ambiguous'])
  })
  it('C3-04 "1,,000" → one invalid-number issue, no values', () => {
    for (const t of ['1,,000', '1..5 ग्राम', '1,.000', '62,500,']) {
      const r = P(t)
      if (t === '62,500,') { expect(usable(r)).toEqual(['62500']); continue } // trailing comma is punctuation
      expect(r.quantities, t).toEqual([])
      expect(r.issues, t).toHaveLength(1)
    }
  })
  it('C3-05 "12.3 point five grams" → malformed, no usable value (not 12.8)', () => {
    for (const t of ['12.3 point five grams', 'एक दशमलव दो दशमलव तीन ग्राम', 'point five grams', 'दशमलव पाँच ग्राम']) {
      const r = P(t)
      expect(usable(r), t).toEqual([])
      expect(r.issues.length, t).toBeGreaterThan(0)
    }
  })
  it('C3-06 "₹500 per 0 g" → zero basis invalid, no usable money value', () => {
    for (const t of ['₹500 per 0 g', '₹500 प्रति शून्य ग्राम', '500 रुपये 0 ग्राम का']) {
      const r = P(t)
      expect(usable(r).filter((u) => u.includes('INR')), t).toEqual([])
      expect(r.issues.length, t).toBeGreaterThan(0)
    }
  })
})

describe('Astra review 05 — negation, unknown, zero', () => {
  it('C3-07 "making charge not free" → NOT a zero charge', () => {
    expect(P('making charge not free').zeros).toEqual([])
    expect(P('मजदूरी माफ़ नहीं है').zeros).toEqual([])
  })
  it('C3-08 "no purity information" → unknown purity, never zero purity', () => {
    const r = P('no purity information')
    expect(r.zeros).toEqual([])
    expect(r.unknowns.map((u) => u.subject)).toEqual(['purity'])
  })
  it('purity, weight and rate can never be "zero"; their negation means unknown', () => {
    for (const [t, s] of [['weight not measured', 'weight'], ['कोई हॉलमार्क नहीं है', 'purity'], ['no rate', 'rate'], ['वजन नहीं', 'weight']] as const) {
      const r = P(t)
      expect(r.zeros, t).toEqual([])
      expect(r.unknowns.map((u) => u.subject), t).toEqual([s])
    }
  })
  it('C3-09 "not 22 karat" → negated, not stated', () => {
    for (const t of ['not 22 karat', 'यह 22 कैरेट नहीं है', '22 कैरेट नहीं']) {
      const r = P(t)
      expect(usable(r), t).toEqual([])
      expect(r.quantities.map((q) => q.status), t).toEqual(['negated'])
    }
  })
  it('C3-10 "not 10 grams but 12 grams" → 10 superseded, 12 stated', () => {
    for (const t of ['not 10 grams but 12 grams', '10 ग्राम नहीं बल्कि 12 ग्राम', 'not 10 grams, 12 grams', '10 नहीं 12 ग्राम']) {
      const r = P(t)
      expect(r.quantities.map((q) => q.status), t).toEqual(['superseded', 'stated'])
    }
  })
  it('English "10 grams not 12 grams" can mean "10, not 12" → neither is usable (ambiguous), never a guess', () => {
    const r = P('10 grams not 12 grams')
    expect(usable(r)).toEqual([])
  })
  it('"purity unknown 22 karat" → conflict: neither is usable as stated', () => {
    const r = P('purity unknown 22 karat')
    expect(r.unknowns.map((u) => u.subject)).toEqual(['purity'])
    expect(usable(r)).toEqual([])
  })
})

describe('Astra review 05 — fractions', () => {
  it('C3-11 nested fractions "सवा पौने दस ग्राम" → invalid, no value', () => {
    for (const t of ['सवा पौने दस ग्राम', 'साढ़े डेढ़ ग्राम', 'पौने ढाई ग्राम', 'सवा साढ़े दस']) {
      const r = P(t)
      expect(usable(r), t).toEqual([])
      expect(r.issues.length, t).toBeGreaterThan(0)
    }
  })
  it('C3-12 "पौने शून्य ग्राम" → invalid, never negative', () => {
    for (const t of ['पौने शून्य ग्राम', 'साढ़े शून्य', 'साढ़े 12.5 ग्राम']) {
      const r = P(t)
      expect(usable(r), t).toEqual([])
      expect(r.issues.length, t).toBeGreaterThan(0)
    }
    expect(usable(P('पौने एक ग्राम'))).toEqual(['0.75 g']) // valid Hindi: three quarters
  })
  it('C3-L01 "one and a half grams" → 1.5 g (or a flagged issue), never 1 and 0.5', () => {
    expect(usable(P('one and a half grams'))).toEqual(['1.5 g'])
    expect(usable(P('two and half grams'))).toEqual(['2.5 g'])
    const q = P('two and a quarter grams')
    expect(usable(q)).toEqual([])
    expect(q.issues.length).toBeGreaterThan(0)
  })
})

describe('Astra review 05 — units, basis, ambiguity', () => {
  it('C3-13 "10g or 2 tola" → both ambiguous (speaker said "or", even with different units)', () => {
    expect(P('10g or 2 tola').quantities.map((q) => q.status)).toEqual(['ambiguous', 'ambiguous'])
  })
  it('C3-L02 "22 K" → 22 karat; "5 k" (not a karat value) → flagged, never 5 karat or 5', () => {
    expect(usable(P('22 K'))).toEqual(['22 karat'])
    expect(usable(P('18 K gold'))).toEqual(['18 karat'])
    const r = P('5k rupees')
    expect(usable(r)).toEqual([])
    expect(r.issues.length).toBeGreaterThan(0)
  })
  it('C3-L03 "₹500 10 ग्राम का हार" → no per-10 g basis invented; flagged unclear', () => {
    const r = P('₹500 10 ग्राम का हार')
    expect(r.quantities[0]).toMatchObject({ value: '500', unit: 'INR', per: null, basisUnclear: { quantity: 1 } })
    expect(r.quantities[1]).toMatchObject({ value: '10', unit: 'g' })
    // still fine where "का" ends the phrase
    expect(P('₹62,500 दस ग्राम का').quantities[0]!.per).toEqual({ value: '10', unit: 'g' })
    expect(P('₹62,500 10 ग्राम का भाव है').quantities[0]!.per).toEqual({ value: '10', unit: 'g' })
  })
  it('C3-L04 "10 or 12 or 14 grams" → all three ambiguous with the unit', () => {
    const r = P('10 or 12 or 14 grams')
    expect(r.quantities.map((q) => [q.value, q.unit, q.status])).toEqual([
      ['10', 'g', 'ambiguous'], ['12', 'g', 'ambiguous'], ['14', 'g', 'ambiguous'],
    ])
  })
})

describe('Astra review 05 — original transcript offsets', () => {
  it('C3-14 spans index the ORIGINAL transcript, also when it is not NFC', () => {
    // "Cafe\u0301" and "\u0928\u093C" (ऩ) are shorter after NFC, so NFC offsets would point at the wrong text
    const original = 'Cafe\u0301 \u0928\u093C\u093E 1,20,000 रुपये और 12 ग्राम'
    expect(original.normalize('NFC').length).toBeLessThan(original.length)
    const r = P(original)
    expect(r.text).toBe(original)
    for (const q of r.quantities) expect(original.slice(q.span.start, q.span.end)).toBe(q.span.text)
    expect(r.quantities.map((q) => q.span.text)).toEqual(['1,20,000 रुपये', '12 ग्राम'])
  })
})

// ======================================================================= semantic differential fuzz (known answers)

const HI = ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस', 'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस', 'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास', 'पचास', 'इक्यावन', 'बावन', 'तिरपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ', 'साठ', 'इकसठ', 'बासठ', 'तिरसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर', 'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी', 'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी', 'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे']
const EN1 = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN10 = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const DIG = '०१२३४५६७८९'

function hindi(n: number): string {
  const p: string[] = []
  const take = (d: number, w: string) => { const q = Math.floor(n / d); if (q) { p.push(HI[q]!, w); n -= q * d } }
  take(10_000_000, 'करोड़'); take(100_000, 'लाख'); take(1000, 'हज़ार'); take(100, 'सौ')
  if (n) p.push(HI[n]!)
  return p.join(' ')
}
function english(n: number): string {
  const two = (x: number) => (x < 20 ? EN1[x]! : EN10[Math.floor(x / 10)]! + (x % 10 ? '-' + EN1[x % 10] : ''))
  const p: string[] = []
  if (n >= 100_000) { p.push(two(Math.floor(n / 100_000)), 'lakh'); n %= 100_000 }
  if (n >= 1000) { p.push(two(Math.floor(n / 1000)), 'thousand'); n %= 1000 }
  if (n >= 100) { p.push(EN1[Math.floor(n / 100)]!, 'hundred'); n %= 100 }
  if (n) p.push(two(n))
  return p.join(' ')
}
function indianDigits(n: number, deva: boolean): string {
  const s = String(n)
  let out = s
  if (s.length > 3 && deva === false) {
    const last = s.slice(-3)
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
    out = `${rest},${last}`
  }
  return deva ? out.replace(/\d/g, (d) => DIG[Number(d)]!) : out
}

/** mulberry32: a proper 32-bit PRNG (the earlier LCG with `% n` on low bits produced badly skewed choices). */
let seed = 20261205
const rnd = (n: number) => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
}
const kinds = new Map<string, number>()
const pick = <T,>(xs: T[]) => xs[rnd(xs.length)]!

/** A number with a known value in one of several spoken/written forms. */
function spokenInt(n: number): string {
  const forms = [() => String(n), () => indianDigits(n, false), () => indianDigits(n, true), () => hindi(n), () => english(n)]
  if (n >= 1000 && n % 1000 !== 0 && n < 100_000) forms.push(() => `${Math.floor(n / 1000)} हज़ार ${n % 1000}`)
  return pick(forms)()
}
function spokenWeight(): { text: string; value: string } {
  const whole = 1 + rnd(99)
  const kind = rnd(6)
  kinds.set('weight' + kind, (kinds.get('weight' + kind) ?? 0) + 1)
  if (kind === 0) return { text: spokenInt(whole), value: String(whole) }
  if (kind === 1) return { text: `साढ़े ${HI[whole]}`, value: `${whole}.5` }
  if (kind === 2) return { text: `सवा ${HI[whole]}`, value: `${whole}.25` }
  if (kind === 3) return { text: `पौने ${HI[whole]}`, value: String(whole - 0.25).replace(/^0\./, '0.') }
  const fr = String(rnd(100)).padStart(2, '0')
  const value = `${whole}.${fr}`.replace(/\.?0+$/, '') || '0'
  if (kind === 4) return { text: `${whole}.${fr}`, value }
  return { text: `${english(whole)} point ${fr}`, value } // leading zero must survive ("point 05")
}
const G = ['ग्राम', 'grams', 'g', 'gram']
const RUPEE = ['रुपये', 'rupees']
type Case = { text: string; usable: string[] }

function sentence(): Case {
  const kind = rnd(9)
  kinds.set('sentence' + kind, (kinds.get('sentence' + kind) ?? 0) + 1)
  const w = () => spokenWeight()
  if (kind === 0) { const a = w(); return { text: `वजन ${a.text} ${pick(G)}`, usable: [`${a.value} g`] } }
  if (kind === 1) { const n = 1000 + rnd(99000); return { text: `₹${indianDigits(n, false)} दस ग्राम का`, usable: [`${n} INR/10g`] } }
  if (kind === 2) { const n = 1000 + rnd(99000); return { text: `${spokenInt(n)} ${pick(RUPEE)} per 10 gram`, usable: [`${n} INR/10g`] } }
  if (kind === 3) { const p = 1 + rnd(30); return { text: `${pick([`${p}%`, `${spokenInt(p)} प्रतिशत`, `${p} percent`])} deduction`, usable: [`${p} percent`] } }
  if (kind === 4) { const a = w(); const b = w(); return { text: `${a.text} नहीं ${b.text} ${pick(G)}`, usable: [`${b.value} g`] } }
  if (kind === 5) { const a = w(); const b = w(); return { text: `not ${a.text} grams but ${b.text} grams`, usable: [`${b.value} g`] } }
  if (kind === 6) { const a = w(); const b = w(); return { text: `${a.text} ${pick(['या', 'or'])} ${b.text} ${pick(G)}`, usable: [] } }
  if (kind === 7) { const k = pick(['18', '22', '24']); return { text: `${pick(['यह', 'it is'])} ${k} कैरेट नहीं है`, usable: [] } }
  return { text: pick(['शुद्धता पता नहीं', 'purity not known', 'वजन मालूम नहीं']), usable: [] }
}

describe('semantic fuzz: 3,000 generated transcripts with KNOWN answers', () => {
  it('every usable value equals the known value exactly (no extra, none missing)', () => {
    const bad: string[] = []
    for (let i = 0; i < 3000; i++) {
      const parts = Array.from({ length: 1 + rnd(3) }, sentence)
      const text = parts.map((p) => p.text).join(pick(['। ', '. ']))
      const expected = parts.flatMap((p) => p.usable)
      const got = usable(P(text))
      if (JSON.stringify(got) !== JSON.stringify(expected)) bad.push(`${text}\n   expected ${JSON.stringify(expected)}\n   got      ${JSON.stringify(got)}`)
    }
    expect(bad.slice(0, 10).join('\n')).toBe('')
    // every sentence kind (0–8) and every weight form (0–5) must actually have been generated many times
    for (let k = 0; k < 9; k++) expect(kinds.get('sentence' + k) ?? 0, 'sentence' + k).toBeGreaterThan(300)
    for (let k = 0; k < 6; k++) expect(kinds.get('weight' + k) ?? 0, 'weight' + k).toBeGreaterThan(300)
  })
})

// ======================================================================= boundaries

describe('boundaries', () => {
  it.each([
    ['0.05 ग्राम', ['0.05 g']], ['10.005 ग्राम', ['10.005 g']], ['one point zero zero five grams', ['1.005 g']], ['०.०५ ग्राम', ['0.05 g']],
    ['1,000 रुपये', ['1000 INR']], ['99,99,999 रुपये', ['9999999 INR']], ['10,00,00,000 रुपये', ['100000000 INR']],
    ['पौने एक ग्राम', ['0.75 g']], ['सवा एक ग्राम', ['1.25 g']], ['डेढ़ सौ', ['150']], ['पौने दो सौ', ['175']],
    ['0 ग्राम', ['0 g']], ['शून्य प्रतिशत', ['0 percent']],
  ])('%j → %j', (t, exp) => expect(usable(P(t))).toEqual(exp))
  // review 06 (R06-12): every malformed input has an EXACT expected result — no partial values allowed
  it.each([
    ['1,000,000 रुपये', 'invalid_number'], ['1,00,0000 रुपये', 'invalid_number'], ['1,0 ग्राम', 'invalid_number'], ['1.2.3', 'invalid_number'],
    ['१,२३', 'invalid_number'], ['₹ .5', 'invalid_number'], ['- 0', 'negative_number'], ['- 500 रुपये', 'negative_number'], ['−0.5 ग्राम', 'negative_number'],
    ['साढ़े शून्य', 'invalid_fraction'], ['पौने शून्य', 'invalid_fraction'], ['सवा 1,000', 'invalid_fraction'], ['साढ़े 2.5', 'invalid_fraction'],
    ['एक दशमलव', 'invalid_number'], ['twelve point', 'invalid_number'], ['5 k', 'unclear_unit'], ['100k', 'unclear_unit'],
    ['two and a quarter grams', 'unsupported_expression'], ['one and three quarters', 'unsupported_expression'],
  ])('%j → no quantity at all, exactly one %s issue', (t, code) => {
    const r = P(t)
    expect(r.quantities).toEqual([])
    expect(r.issues.map((i) => i.code)).toEqual([code])
  })
  it('"12." (sentence full stop) → exactly 12, no issue', () => expect(P('12.')).toMatchObject({ quantities: [{ value: '12', status: 'stated' }], issues: [] }))
})

// ======================================================================= unsupported forms fail safely

describe('unsupported language forms never produce a misleading usable value', () => {
  it.each([
    ['2 माशा', 'traditional unit'], ['5 रत्ती', 'traditional unit'], ['1 किलो', 'kilogram'], ['आधा किलो', 'kilogram'],
    ['500 mg', 'milligram'], ['$500', 'dollar'], ['2 ounces', 'ounce'],
    ['two and a quarter grams', '"and a quarter"'], ['one and three quarters grams', '"and three quarters"'],
  ])('%j (%s) → issue, no usable value', (t) => {
    const r = P(t)
    expect(usable(r)).toEqual([])
    expect(r.issues.length).toBeGreaterThan(0)
  })
  it.each([
    ['साढ़े सात सौ पचास', 'fraction group followed by more'],
    ['डेढ़ हज़ार पाँच सौ', 'fraction group followed by more'],
    ['दस बारह ग्राम', 'colloquial range'],
    ['10 grams not 12 grams', 'English "X not Y"'],
  ])('%j (%s) → nothing usable (ambiguous)', (t) => expect(usable(P(t))).toEqual([]))
})
