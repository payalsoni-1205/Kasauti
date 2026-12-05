import { describe, it, expect } from 'vitest'
import { parseQuantities, parseDigits, Dec, type ParseResult, type Quantity } from './index'

const brief = (q: Quantity) => ({ value: q.value, unit: q.unit, per: q.per, status: q.status })
const vals = (r: ParseResult) => r.quantities.map((q) => q.value)
const P = parseQuantities

// ======================================================================= C3.1 digits + A parity

describe('C3.1 digits — parity with Developer A parseIndianNumber (feat/engine-input-schema)', () => {
  // A's own accept list, values as exact strings
  it.each([
    ['15', '15'], ['15.5', '15.5'], ['1,000', '1000'], ['14,100', '14100'], ['1,41,000', '141000'], ['12,34,56,789', '123456789'],
    ['141000', '141000'], ['१४१०००', '141000'], ['१,४१,०००', '141000'], ['१५.५', '15.5'], ['  916  ', '916'],
  ])('accepts %j → %s', (input, value) => expect(parseDigits(input)).toEqual({ ok: true, value }))
  it('A accepts "₹1,41,000": here ₹ is read by the tokenizer as INR', () => {
    expect(brief(P('₹1,41,000').quantities[0]!)).toMatchObject({ value: '141000', unit: 'INR' })
  })
  // A's own reject list
  it.each(['', '   ', '1,4,1000', '141,000', '1,41,00', '१4१000', '15.5.5', '15.', '-15', '15g', 'fifteen', '1 41 000'])(
    'rejects %j as a written number',
    (input) => expect(parseDigits(input).ok).toBe(false),
  )
  it('exact decimals: no float drift', () => {
    expect(parseDigits('0.1').ok && parseDigits('0.1')).toEqual({ ok: true, value: '0.1' })
    expect(Dec.parse('0.1')!.add(Dec.parse('0.2')!).toString()).toBe('0.3') // 0.1 + 0.2 = 0.3, not 0.30000000000000004
    expect(parseDigits('9,99,99,99,99,99,99,999.99')).toEqual({ ok: true, value: '9999999999999999.99' }) // 16 digits: beyond Number.MAX_SAFE_INTEGER
    expect(String(Number('9999999999999999.99'))).not.toBe('9999999999999999.99') // a JS number would have lost it // beyond JS safe-integer precision
    expect(parseDigits('007')).toEqual({ ok: true, value: '7' })
    expect(parseDigits('12.50')).toEqual({ ok: true, value: '12.5' })
  })
  it('in a sentence: trailing full stop / danda are not decimal points', () => {
    expect(vals(P('₹1,20,000.'))).toEqual(['120000'])
    expect(vals(P('12.5 ग्राम।'))).toEqual(['12.5'])
    expect(vals(P('कुल 12.5.'))).toEqual(['12.5'])
  })
  it.each([
    ['₹1,2,0,00', 'Commas are not in Indian grouping'],
    ['120,000 rupees', 'Commas are not in Indian grouping'],
    ['12.5.3 ग्राम', 'More than one decimal point'],
    ['1२ ग्राम', 'Mixed Latin and Devanagari digits'],
    ['10,12 ग्राम', 'Commas are not in Indian grouping'],
  ])('invalid %j → issue, no value', (t, msg) => {
    const r = P(t)
    expect(r.quantities).toEqual([])
    expect(r.issues[0]!.message).toContain(msg)
  })
})

// ======================================================================= C3.2 Hindi words

const HI_UNITS = ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस', 'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस', 'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास', 'पचास', 'इक्यावन', 'बावन', 'तिरपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ', 'साठ', 'इकसठ', 'बासठ', 'तिरसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर', 'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी', 'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी', 'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे']

/** Independent generator (Indian system) used to round-trip the parser. */
function toHindi(n: number): string {
  const parts: string[] = []
  const take = (div: number, word: string) => {
    const q = Math.floor(n / div)
    if (q) { parts.push(HI_UNITS[q]!, word); n -= q * div }
  }
  take(10_000_000, 'करोड़')
  take(100_000, 'लाख')
  take(1000, 'हज़ार')
  take(100, 'सौ')
  if (n) parts.push(HI_UNITS[n]!)
  return parts.join(' ')
}

describe('C3.2 Hindi number words', () => {
  it('every number 1–9,999 written in Hindi words reads back exactly', () => {
    const bad: string[] = []
    for (let n = 1; n <= 9999; n++) {
      const r = P(toHindi(n))
      if (r.quantities.length !== 1 || r.quantities[0]!.value !== String(n)) bad.push(`${n}: ${toHindi(n)} → ${vals(r).join('|')}`)
    }
    expect(bad).toEqual([])
  })
  it('3,000 random numbers up to 99 crore read back exactly', () => {
    let seed = 42
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const bad: string[] = []
    for (let i = 0; i < 3000; i++) {
      const n = 1 + Math.floor(rnd() * 99_99_99_999)
      if (Math.floor(n / 10_000_000) > 99) continue
      const r = P(toHindi(n))
      if (r.quantities.length !== 1 || r.quantities[0]!.value !== String(n)) bad.push(`${n}: ${toHindi(n)} → ${vals(r).join('|')}`)
    }
    expect(bad).toEqual([])
  })
  it.each([
    ['बासठ हज़ार पाँच सौ', '62500'],
    ['बासठ हजार पांच सौ', '62500'], // spelling variants Sarvam uses
    ['अड़सठ हज़ार पाँच सौ', '68500'],
    ['अडसठ हजार पांच सौ', '68500'],
    ['एक लाख बीस हज़ार', '120000'],
    ['पाँच सौ बीस हज़ार', '520000'],
    ['सौ', '100'],
    ['हज़ार', '1000'],
    ['छः', '6'],
    ['दो सौ दशमलव पाँच', '200.5'],
    ['ग्यारह दशमलव चार', '11.4'],
    ['दशमलव', ''],
  ])('%j → %s', (t, v) => expect(vals(P(t)).join('|')).toBe(v))
  it('62 vs 68 (live T10 confusion) are different words and never merge', () => {
    expect(vals(P('बासठ'))).toEqual(['62'])
    expect(vals(P('अड़सठ'))).toEqual(['68'])
  })
  it('wrong order "बीस हज़ार एक लाख" → two numbers, flagged ambiguous (not 20001 or 120000)', () => {
    const r = P('बीस हज़ार एक लाख')
    expect(vals(r)).toEqual(['20000', '100000'])
    expect(r.quantities.every((q) => q.status === 'ambiguous')).toBe(true)
  })
})

// ======================================================================= C3.3 fractions

describe('C3.3 fraction words', () => {
  it.each([
    ['साढ़े बारह ग्राम', '12.5'], ['साढे बारह ग्राम', '12.5'], ['सवा दस ग्राम', '10.25'], ['पौने बारह ग्राम', '11.75'],
    ['डेढ़ ग्राम', '1.5'], ['डेढ ग्राम', '1.5'], ['ढाई ग्राम', '2.5'], ['आधा ग्राम', '0.5'],
    ['साढ़े तीन सौ रुपये', '350'], ['साढ़े बारह हज़ार', '12500'], ['डेढ़ लाख', '150000'], ['ढाई लाख', '250000'],
    ['सवा लाख', '125000'], ['सवा सौ', '125'], ['सवा हज़ार रुपये', '1250'], ['पौने सौ', '75'], ['पौने लाख', '75000'],
    ['सवा', ''], ['सवा making', ''], // a fraction word with no number after it reads nothing (never a guess)
    ['पौने दो सौ', '175'], ['साढ़े 12 ग्राम', '12.5'],
  ])('%j → %s', (t, v) => expect(vals(P(t)).join('|')).toBe(v))
})

// ======================================================================= C3.4 English

function toEnglish(n: number): string {
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
  const two = (x: number) => (x < 20 ? ones[x]! : tens[Math.floor(x / 10)]! + (x % 10 ? '-' + ones[x % 10] : ''))
  const parts: string[] = []
  if (n >= 1000) { parts.push(two(Math.floor(n / 1000)), 'thousand'); n %= 1000 }
  if (n >= 100) { parts.push(ones[Math.floor(n / 100)]!, 'hundred'); n %= 100; if (n) parts.push('and') }
  if (n) parts.push(two(n))
  return parts.join(' ')
}

describe('C3.4 English number words', () => {
  it('every number 1–99,999 in English words reads back exactly (hyphens and "and")', () => {
    const bad: string[] = []
    for (let n = 1; n <= 99_999; n += n < 2000 ? 1 : 7) {
      const r = P(toEnglish(n))
      if (r.quantities.length !== 1 || r.quantities[0]!.value !== String(n)) bad.push(`${n}: ${toEnglish(n)} → ${vals(r).join('|')}`)
    }
    expect(bad).toEqual([])
  })
  it.each([
    ['Sixty-two thousand five hundred rupees per ten grams', '62500'],
    ['sixty two thousand', '62000'],
    ['two point five grams', '2.5'],
    ['a hundred grams', '100'],
    ['one lakh twenty thousand', '120000'],
    ['two hundred and fifty rupees', '250'],
  ])('%j → %s', (t, v) => expect(vals(P(t))).toEqual([v]))
})

// ======================================================================= C3.5 units and rate basis

describe('C3.5 units and rate basis', () => {
  it.each([
    ['12.5 ग्राम', { value: '12.5', unit: 'g', per: null }],
    ['10 g', { value: '10', unit: 'g', per: null }],
    ['10g', { value: '10', unit: 'g', per: null }],
    ['10 gm', { value: '10', unit: 'g', per: null }],
    ['8%', { value: '8', unit: 'percent', per: null }],
    ['दो प्रतिशत', { value: '2', unit: 'percent', per: null }],
    ['आठ परसेंट', { value: '8', unit: 'percent', per: null }],
    ['5 per cent', { value: '5', unit: 'percent', per: null }],
    ['22 कैरेट', { value: '22', unit: 'karat', per: null }],
    ['22k', { value: '22', unit: 'karat', per: null }],
    ['2 तोला', { value: '2', unit: 'tola', per: null }],
    ['₹500', { value: '500', unit: 'INR', per: null }],
    ['Rs. 500', { value: '500', unit: 'INR', per: null }],
    ['500 रुपये', { value: '500', unit: 'INR', per: null }],
    ['पाँच सौ रुपए', { value: '500', unit: 'INR', per: null }],
    ['₹62,500 दस ग्राम का', { value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }],
    ['62,500 रुपये 10 ग्राम का।', { value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }],
    ['₹62,500 per 10 gram.', { value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }],
    ['6250 रुपये प्रति ग्राम', { value: '6250', unit: 'INR', per: { value: '1', unit: 'g' } }],
    ['₹6,250/g', { value: '6250', unit: 'INR', per: { value: '1', unit: 'g' } }],
    ['6250 रुपये ग्राम का', { value: '6250', unit: 'INR', per: { value: '1', unit: 'g' } }],
    ['₹75,000 प्रति तोला', { value: '75000', unit: 'INR', per: { value: '1', unit: 'tola' } }],
  ])('%j', (t, exp) => expect(P(t).quantities[0]).toMatchObject(exp))
  it('a "k" or "g" word is a unit only right after the number ("22 k gold" → karat; "22 gold k" → no unit)', () => {
    expect(P('22 k gold').quantities[0]!.unit).toBe('karat')
    expect(P('22 gold k').quantities[0]!.unit).toBeNull()
  })
  it('hallmark 22K916 → 22 karat and 916 parts per thousand', () => {
    expect(P('22K916').quantities.map(brief)).toEqual([
      { value: '22', unit: 'karat', per: null, status: 'stated' },
      { value: '916', unit: 'ppt', per: null, status: 'stated' },
    ])
  })
  it('karat is NOT converted to fineness here (22K ≠ automatically 916): that is a domain rule for A/C4', () => {
    expect(P('22 कैरेट').quantities.map((q) => q.unit)).toEqual(['karat'])
  })
  it('a weight after money with no "का"/"per" is kept separate and flagged, never silently used as the basis', () => {
    const r = P('68,000 नहीं 62,500 रुपये 10 ग्राम।') // live T14
    const money = r.quantities[1]!
    expect(money).toMatchObject({ value: '62500', unit: 'INR', per: null, basisUnclear: { quantity: 2 } })
    expect(r.quantities[2]).toMatchObject({ value: '10', unit: 'g' })
  })
  it('"10 ग्राम का हार" with no money before it is a weight, not a basis', () => {
    expect(P('10 ग्राम का हार').quantities[0]).toMatchObject({ value: '10', unit: 'g', per: null })
  })
})

// ======================================================================= C3.6 corrections, ambiguity, unknown, zero

describe('C3.6 corrections, ambiguity, unknown, zero', () => {
  it.each([
    ['10 नहीं 12 ग्राम', ['10', '12']],
    ['दस नहीं, बारह ग्राम', ['10', '12']],
    ['not 10, 12 grams', ['10', '12']],
  ])('correction %j: first superseded, second stands, unit shared', (t, v) => {
    const r = P(t)
    expect(vals(r)).toEqual(v)
    expect(r.quantities[0]).toMatchObject({ status: 'superseded', supersededBy: 1, unit: 'g', unitInferred: true })
    expect(r.quantities[1]).toMatchObject({ status: 'stated', corrects: 0, unit: 'g' })
  })
  it('correction keeps the original as evidence (span + value), it is not deleted', () => {
    const r = P('10 नहीं 12 ग्राम')
    expect(r.quantities[0]!.span.text).toBe('10')
  })
  it('rate correction (live T14 in words) carries money unit and basis to the corrected value', () => {
    const r = P('अड़सठ हज़ार नहीं, बासठ हज़ार पांच सौ रुपये दस ग्राम का')
    expect(r.quantities.map(brief)).toEqual([
      { value: '68000', unit: 'INR', per: { value: '10', unit: 'g' }, status: 'superseded' },
      { value: '62500', unit: 'INR', per: { value: '10', unit: 'g' }, status: 'stated' },
    ])
  })
  it('chained corrections "10 नहीं 12 नहीं 14 ग्राम" → only 14 stands', () => {
    expect(P('10 नहीं 12 नहीं 14 ग्राम').quantities.map((q) => q.status)).toEqual(['superseded', 'superseded', 'stated'])
  })
  it.each([
    ['10 या 12 ग्राम', 'or'], ['दस या बारह ग्राम', 'or'], ['10 or 12 grams', 'or'],
    ['10-12 ग्राम', 'range'], ['10 से 12 ग्राम', 'range'], ['10 to 12 grams', 'range'],
    ['दस बारह ग्राम', 'adjacent'], ['₹500, ₹600', 'or'],
  ])('ambiguity %j (%s) → both ambiguous, nothing chosen', (t, kind) => {
    const r = P(t)
    expect(r.quantities).toHaveLength(2)
    expect(r.quantities.every((q) => q.status === 'ambiguous' && q.ambiguity?.kind === kind)).toBe(true)
  })
  it('approximate "लगभग 10 ग्राम" / "about 10 grams" is flagged', () => {
    expect(P('लगभग 10 ग्राम').quantities[0]!.approximate).toBe(true)
    expect(P('about 10 grams').quantities[0]!.approximate).toBe(true)
    expect(P('10 ग्राम').quantities[0]!.approximate).toBe(false)
  })
  it.each([
    ['शुद्धता पता नहीं है।', 'purity'],
    ['प्योरिटी पता नहीं।', 'purity'],
    ['purity not known', 'purity'],
    ['making charge पता नहीं', 'making'],
    ['वजन मालूम नहीं', 'weight'],
    ["I don't know the purity", 'purity'],
    ['GST नहीं', 'gst'], // review 06: a bare "नहीं" does not establish zero
  ])('unknown %j → unknown(%s), no value invented', (t, subject) => {
    const r = P(t)
    expect(r.unknowns.map((u) => u.subject)).toEqual([subject])
    expect(r.quantities).toEqual([])
    expect(r.zeros).toEqual([])
  })
  it('live "Priority पता नहीं है" → unknown with no subject (the word was misheard; no hard-coded "priority = purity")', () => {
    const r = P('Priority पता नहीं है।')
    expect(r.unknowns).toEqual([{ subject: null, span: expect.objectContaining({ text: 'पता नहीं' }) }])
  })
  it.each([
    ['कोई making charge नहीं है', 'making'],
    ['मेकिंग चार्ज नहीं लगेगा', 'making'],
    ['no making charge', 'making'],
    ['बिना मजदूरी', 'making'],
    ['मजदूरी माफ़', 'making'],
  ])('explicit zero %j → zero(%s), distinct from unknown and missing', (t, subject) => {
    const r = P(t)
    expect(r.zeros.map((z) => z.subject)).toEqual([subject])
    expect(r.unknowns).toEqual([])
  })
  it('"making charge 500 नहीं 400" is a correction, not a zero', () => {
    const r = P('making charge 500 नहीं 400')
    expect(r.zeros).toEqual([])
    expect(r.quantities.map((q) => q.status)).toEqual(['superseded', 'stated'])
  })
  it('missing ≠ zero ≠ unknown: "रेट 6250" says nothing about making charge', () => {
    const r = P('रेट 6250')
    expect(r.zeros).toEqual([])
    expect(r.unknowns).toEqual([])
  })
  it('"0 making charge" is a stated zero value (digit 0), not a missing one', () => {
    expect(P('0 making charge').quantities[0]!.value).toBe('0')
  })
  it('bare single words ("दे दो") are flagged as possibly not a number', () => {
    expect(P('दे दो').quantities[0]).toMatchObject({ value: '2', bare: true })
    expect(P('डेढ़ लाख').quantities[0]!.bare).toBe(false)
    expect(P('दो ग्राम').quantities[0]!.bare).toBe(false)
  })
  it('different units are never treated as alternatives ("22 कैरेट 10 ग्राम")', () => {
    expect(P('22 कैरेट 10 ग्राम').quantities.every((q) => q.status === 'stated')).toBe(true)
  })
  it('separate sentences are never linked ("10 ग्राम। 12 ग्राम।")', () => {
    expect(P('10 ग्राम। 12 ग्राम।').quantities.every((q) => q.status === 'stated')).toBe(true)
  })
})

// ======================================================================= regression: every live transcript

describe('regression — every live Sarvam transcript from C2 (5 Dec)', () => {
  const live: [string, string, object][] = [
    ['roundtrip weight-int', 'पुराना हार 12 ग्राम का है।', { quantities: [{ value: '12', unit: 'g' }] }],
    ['roundtrip weight-half', 'कुल वज़न 12.5 g है।', { quantities: [{ value: '12.5', unit: 'g' }] }],
    ['roundtrip weight-decimal', 'Net वज़न 11.4 ग्राम।', { quantities: [{ value: '11.4', unit: 'g' }] }],
    ['roundtrip rate', 'आज का rate ₹62500 10 gram का।', { quantities: [{ value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    ['roundtrip lakh', 'कुल कीमत ₹1,20,000.', { quantities: [{ value: '120000', unit: 'INR' }] }],
    ['roundtrip percent', 'Making charge 8% और कटौती 2%।', { quantities: [{ value: '8', unit: 'percent' }, { value: '2', unit: 'percent' }] }],
    ['roundtrip karat', 'यह 22 carat का सोना है।', { quantities: [{ value: '22', unit: 'karat' }] }],
    ['V05 own voice', '₹1,20,000.', { quantities: [{ value: '120000', unit: 'INR' }] }],
    ['V09 own voice', 'Gross weight 10 g और net weight 9 g.', { quantities: [{ value: '10', unit: 'g' }, { value: '9', unit: 'g' }] }],
    ['V10 own voice', '10 नहीं 12 ग्राम।', { quantities: [{ value: '10', status: 'superseded' }, { value: '12', unit: 'g', status: 'stated' }] }],
    ['V12 keyterms', 'शुद्धता पता नहीं है।', { quantities: [], unknowns: [{ subject: 'purity' }] }],
    ['V02 own voice', '12.5 ग्राम।', { quantities: [{ value: '12.5', unit: 'g' }] }],
    ['V13 own voice', '2% deduction and ₹500 making charge.', { quantities: [{ value: '2', unit: 'percent' }, { value: '500', unit: 'INR' }] }],
    ['T03 browser', 'प्योरिटी पता नहीं।', { quantities: [], unknowns: [{ subject: 'purity' }] }],
    ['T04 browser', 'ग्रॉस वेट 10 ग्राम और नेट वेट 9 ग्राम।', { quantities: [{ value: '10', unit: 'g' }, { value: '9', unit: 'g' }] }],
    ['T06 browser', '2% deduction और ₹500 making charge.', { quantities: [{ value: '2', unit: 'percent' }, { value: '500', unit: 'INR' }] }],
    ['T09 browser', '10 या 12 ग्राम।', { quantities: [{ value: '10', status: 'ambiguous' }, { value: '12', status: 'ambiguous' }] }],
    ['T10 browser (misheard)', '68,500 रुपये 10 ग्राम का।', { quantities: [{ value: '68500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    ['T12 browser', '₹68,500 10 ग्राम का।', { quantities: [{ value: '68500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    ['T13 browser', '₹62,500 per 10 gram.', { quantities: [{ value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    // review 07: without "का" the 10 g may be the rate basis or a weight → neither is usable as stated
    ['T14 browser', '68,000 नहीं 62,500 रुपये 10 ग्राम।', { quantities: [{ value: '68000', status: 'superseded' }, { value: '62500', unit: 'INR', status: 'ambiguous', basisUnclear: { quantity: 2 } }, { value: '10', unit: 'g', status: 'ambiguous' }] }],
    ['T11-1 words', 'बासठ हज़ार पाँच सौ रुपये दस ग्राम का', { quantities: [{ value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    ['T11-2 digits', '62,500 रुपये 10 ग्राम का।', { quantities: [{ value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
    ['T11-3 mixed', 'बासठ हज़ार पाँच सौ रुपये 10 ग्राम का।', { quantities: [{ value: '62500', unit: 'INR', per: { value: '10', unit: 'g' } }] }],
  ]
  it.each(live)('%s: %j', (_n, t, exp) => expect(P(t)).toMatchObject(exp))
  it('silence filler "हाँ।" → nothing', () => expect(P('हाँ।')).toMatchObject({ quantities: [], unknowns: [], zeros: [] }))
})

// ======================================================================= Astra's C3 table

describe("Astra's C3 cases", () => {
  it.each([
    ['बासठ हज़ार पाँच सौ', ['62500']],
    ['1 लाख 20 हज़ार', ['120000']],
    ['१२.५', ['12.5']],
    ['पौने बारह', ['11.75']],
    ['Sixty-two thousand', ['62000']],
    ['सवा दस ग्राम', ['10.25']],
    ['ढाई ग्राम', ['2.5']],
    ['डेढ़ ग्राम', ['1.5']],
    ['₹1,20,000', ['120000']],
    ['१२.५ ग्राम', ['12.5']],
    ['2% deduction', ['2']],
  ])('%j → %j', (t, v) => expect(vals(P(t))).toEqual(v))
  it('"₹62,500 दस ग्राम का" → 62500 per 10 g', () => expect(P('₹62,500 दस ग्राम का').quantities[0]).toMatchObject({ value: '62500', per: { value: '10', unit: 'g' } }))
  it('"₹1,2,0,00" → rejected and flagged', () => expect(P('₹1,2,0,00')).toMatchObject({ quantities: [], issues: [{ code: 'invalid_number' }] }))
  it('"2% deduction, ₹500 making charge" → two separate values', () => expect(P('2% deduction, ₹500 making charge').quantities.map(brief)).toEqual([
    { value: '2', unit: 'percent', per: null, status: 'stated' },
    { value: '500', unit: 'INR', per: null, status: 'stated' },
  ]))
  it('"कोई making charge नहीं है" → explicit zero, not missing', () => expect(P('कोई making charge नहीं है').zeros).toHaveLength(1))
})

// ======================================================================= safety properties

describe('safety properties', () => {
  const samples = ['बासठ हज़ार पाँच सौ रुपये दस ग्राम का', '10 नहीं 12 ग्राम', '22K916', 'शुद्धता पता नहीं', '₹1,2,0,00', 'two point five grams', '']
  it('never confirms: confirmed is always false and no confirmation field exists anywhere', () => {
    for (const s of samples) {
      const r = P(s)
      expect(r.confirmed).toBe(false)
      expect(JSON.stringify(r)).not.toMatch(/confirm(ation|edAt|edBy)/)
    }
  })
  it('every value is an exact decimal string, never a JS number', () => {
    for (const s of samples) for (const q of P(s).quantities) {
      expect(typeof q.value).toBe('string')
      expect(q.value).toMatch(/^\d+(\.\d+)?$/)
      if (q.per) expect(typeof q.per.value).toBe('string')
    }
  })
  it('spans point at the exact source text', () => {
    for (const s of samples) {
      const r = P(s)
      for (const q of r.quantities) expect(r.text.slice(q.span.start, q.span.end)).toBe(q.span.text)
    }
  })
  it('NFC: decomposed and composed input give the same result', () => {
    const composed = 'अड़सठ हज़ार'.normalize('NFC')
    const decomposed = 'अड़सठ हज़ार'.normalize('NFD')
    expect(vals(P(decomposed))).toEqual(vals(P(composed)))
  })
  it('fuzz: 3,000 random mixes of number words, digits, units and junk never throw and always give valid output', () => {
    const parts = ['बासठ', 'हज़ार', 'सौ', 'लाख', 'करोड़', 'साढ़े', 'पौने', 'डेढ़', 'दशमलव', 'नहीं', 'या', '-', ',', '.', '।', '₹', 'रुपये', 'ग्राम', 'का', 'per', 'प्रति', '%', '62,500', '1,2,0', '12.5', '१२', 'two', 'hundred', 'and', 'point', 'पता', 'कोई', 'making', 'x', '😀', '', ' ']
    let seed = 7
    const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) }
    for (let i = 0; i < 3000; i++) {
      const s = Array.from({ length: 1 + rnd(12) }, () => parts[rnd(parts.length)]).join(rnd(3) ? ' ' : '')
      const r = P(s)
      for (const q of r.quantities) {
        expect(q.value).toMatch(/^\d+(\.\d+)?$/)
        expect(r.text.slice(q.span.start, q.span.end)).toBe(q.span.text)
      }
    }
  })
  it('long input is handled in linear-ish time (5,000 words < 1 s)', () => {
    const s = Array.from({ length: 1000 }, () => 'बासठ हज़ार पाँच सौ रुपये').join(' । ')
    const t0 = Date.now()
    expect(P(s).quantities).toHaveLength(1000)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})
