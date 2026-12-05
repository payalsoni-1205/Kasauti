import { describe, expect, it } from 'vitest'
import { FINENESS, formatIndian, GRAMS, numberToWords, parseUserNumber, PCT, RUPEES, RUPEES_SIGNED } from './numbers'

const g = (s: string) => parseUserNumber(s, GRAMS)
const rs = (s: string) => parseUserNumber(s, RUPEES)

describe('parseUserNumber: accepted', () => {
  it.each([
    ['30', '30'],
    ['30.000', '30.000'], // trailing zeros kept: the scale showed three decimals
    ['030', '30'],
    ['.5', '0.5'],
    ['10.', '10'],
    ['३०', '30'], // Devanagari
    ['३०.५', '30.5'],
    ['  12.5  ', '12.5'],
    ['0', '0'],
  ])('grams %j -> %j', (input, out) => {
    expect(g(input)).toEqual({ ok: true, value: out })
  })

  it.each([
    ['1,24,093', '124093'], // Indian grouping
    ['१,२४,०९३', '124093'], // Devanagari + Indian grouping
    ['124,093', '124093'], // international grouping
    ['5,95,977', '595977'],
    ['₹ 1,24,093', '124093'],
    ['Rs. 14100', '14100'],
    ['1,00,00,000', '10000000'],
    ['14100.50', '14100.50'],
  ])('rupees %j -> %j', (input, out) => {
    expect(rs(input)).toEqual({ ok: true, value: out })
  })

  it('percent sign is dropped', () => {
    expect(parseUserNumber('12%', PCT)).toEqual({ ok: true, value: '12' })
  })

  it('negative only where allowed (cash)', () => {
    expect(parseUserNumber('-9,67,740', RUPEES_SIGNED)).toEqual({ ok: true, value: '-967740' })
    expect(parseUserNumber('−500', RUPEES_SIGNED)).toEqual({ ok: true, value: '-500' })
    expect(parseUserNumber('-0', RUPEES_SIGNED)).toEqual({ ok: true, value: '0' })
    expect(rs('-500').ok).toBe(false)
  })
})

describe('parseUserNumber: refused (never guessed)', () => {
  it.each([
    '',
    '   ',
    '10,5', // European decimal comma: ambiguous
    '1,2,3',
    '12,34', // bad grouping
    '1,24,09,3',
    '10.5.1',
    '1e3',
    'abc',
    '30 g',
    '10.1234', // too many decimals for grams: not rounded
    '1,234.5,6',
    '+5',
  ])('%j', (input) => {
    expect(g(input).ok).toBe(false)
  })

  it('rupees with 3 decimals refused, not rounded', () => {
    expect(rs('100.005').ok).toBe(false)
  })

  it('22K in a fineness field is refused with 916 suggested (TEST-03)', () => {
    const r = parseUserNumber('22K', FINENESS)
    expect(r).toMatchObject({ ok: false, suggestion: '916' })
    expect(parseUserNumber('18 carat', FINENESS)).toMatchObject({ ok: false, suggestion: '750' })
    expect(parseUserNumber('२२ कैरेट', FINENESS)).toMatchObject({ ok: false, suggestion: '916' })
  })
})

describe('unit symbols must match the field (review finding 2)', () => {
  it.each([
    // [input, field, accepted?]
    ['₹30', GRAMS, false],
    ['30%', GRAMS, false],
    ['Rs 30', GRAMS, false],
    ['₹30', RUPEES, true],
    ['Rs. 30', RUPEES, true],
    ['30%', RUPEES, false],
    ['30%', PCT, true],
    ['₹30', PCT, false],
    ['₹916', FINENESS, false],
    ['91.6%', FINENESS, false],
    ['-₹500', RUPEES_SIGNED, true],
    ['₹-500', RUPEES_SIGNED, true],
    ['-₹-500', RUPEES_SIGNED, false],
    ['-₹500', RUPEES, false], // minus not allowed in this field
  ] as const)('%j in a %s field accepted = %s', (input, opts, ok) => {
    expect(parseUserNumber(input, opts).ok).toBe(ok)
  })

  it('explains the mismatch in the reader’s language', () => {
    const r = parseUserNumber('₹30', GRAMS)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.en).toContain('grams')
      expect(r.error.hi).toContain('ग्राम')
    }
  })
})

describe('formatIndian', () => {
  it.each([
    ['0', '0'],
    ['999', '999'],
    ['1000', '1,000'],
    ['124093', '1,24,093'],
    ['595977', '5,95,977'],
    ['10000000', '1,00,00,000'],
    ['-967740', '-9,67,740'],
    ['471884.70', '4,71,884.70'],
    ['123456789012345678', '1,23,45,67,89,01,23,45,678'],
  ])('%s -> %s', (a, b) => {
    expect(formatIndian(a)).toBe(b)
  })
})

describe('numberToWords', () => {
  it.each([
    ['0', 'zero'],
    ['14', 'fourteen'],
    ['40', 'forty'],
    ['916', 'nine hundred sixteen'],
    ['14100', 'fourteen thousand one hundred'],
    ['124093', 'one lakh twenty-four thousand ninety-three'],
    ['595977', 'five lakh ninety-five thousand nine hundred seventy-seven'],
    ['10000000', 'one crore'],
    ['1234567890', 'one hundred twenty-three crore forty-five lakh sixty-seven thousand eight hundred ninety'],
    ['30.05', 'thirty point zero five'],
    ['-967740', 'minus nine lakh sixty-seven thousand seven hundred forty'],
  ])('en %s', (n, words) => {
    expect(numberToWords(n, 'en')).toBe(words)
  })

  it.each([
    ['40', 'चालीस'],
    ['14', 'चौदह'], // the classic mishearing case: 14 vs 40
    ['916', 'नौ सौ सोलह'],
    ['124093', 'एक लाख चौबीस हज़ार तिरानवे'],
    ['30.5', 'तीस दशमलव पाँच'],
  ])('hi %s', (n, words) => {
    expect(numberToWords(n, 'hi')).toBe(words)
  })

  it('adds the unit', () => {
    expect(numberToWords('40', 'en', 'grams')).toBe('forty grams')
    expect(numberToWords('40', 'hi', 'grams')).toBe('चालीस ग्राम')
    expect(numberToWords('2', 'hi', 'pct')).toBe('दो प्रतिशत')
  })

  it('has 100 distinct Hindi words for 0–99', () => {
    const ws = new Set(Array.from({ length: 100 }, (_, i) => numberToWords(String(i), 'hi')))
    expect(ws.size).toBe(100)
  })
})
