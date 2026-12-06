import { describe, expect, it } from 'vitest'
import { Dec, parseQuantities } from '../numbers'
import { MAX_WHOLE, speakNumber, speakValue, type Lang, type SpeakUnit } from './speak'

/** Read the phrase back with C3: exactly one stated quantity, same exact value, unit and basis. */
function roundTrip(value: string, unit: SpeakUnit, lang: Lang, per?: string) {
  const s = speakValue(value, unit, lang, per)
  expect(s, `${value} ${unit} ${lang}`).not.toBeNull()
  const qs = parseQuantities(s!).quantities
  const want = { rupees: 'INR', grams: 'g', pct: 'percent', ppt: null }[unit]
  expect(qs.length, s!).toBe(1)
  const q = qs[0]!
  expect([s, q.status, q.unit, Dec.parse(q.value)!.cmp(Dec.parse(value)!)]).toEqual([s, 'stated', want, 0])
  if (per) expect([s, q.per?.unit, Dec.parse(q.per!.value)!.cmp(Dec.parse(per)!)]).toEqual([s, 'g', 0])
  else expect(q.per, s!).toBeNull()
}

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('C6.1 numbers to words', () => {
  it('examples', () => {
    expect(speakValue('62500', 'rupees', 'hi', '10')).toBe('बासठ हज़ार पाँच सौ रुपये प्रति दस ग्राम')
    expect(speakValue('62500', 'rupees', 'en', '10')).toBe('sixty-two thousand five hundred rupees per ten grams')
    expect(speakValue('12.05', 'grams', 'hi')).toBe('बारह दशमलव शून्य पाँच ग्राम')
    expect(speakValue('1', 'rupees', 'hi')).toBe('एक रुपया')
    expect(speakValue('916', 'ppt', 'hi')).toBe('शुद्धता नौ सौ सोलह')
    expect(speakNumber('120000', 'hi')).toBe('एक लाख बीस हज़ार')
    expect(speakNumber('0', 'hi')).toBe('शून्य')
    expect(speakNumber('12.50', 'hi')).toBe('बारह दशमलव पाँच') // trailing zeros are not read
  })
  it('refuses what it cannot say safely', () => {
    for (const v of ['', '-5', '1e3', '1,000', '१२', '12.5.3', ' 12', '1000000000', '99999999999']) expect([v, speakNumber(v, 'hi')]).toEqual([v, null])
    expect(speakValue('5', 'pct', 'hi', '10')).toBeNull() // a basis only makes sense for rupees
    expect(speakValue('500', 'rupees', 'hi', '0')).toBeNull()
    // a point right after हज़ार / लाख / करोड़: C3 refuses it when heard, so we never say it
    for (const v of ['31000.5', '200000.25', '10000000.1']) expect([v, speakNumber(v, 'hi'), speakNumber(v, 'en')]).toEqual([v, null, null])
    expect(speakNumber('31001.5', 'hi')).toBe('इकतीस हज़ार एक दशमलव पाँच')
    expect(speakNumber('31000.0', 'hi')).toBe('इकतीस हज़ार')
  })
  it('every number 0–99 in both languages reads back exactly through C3', () => {
    for (let n = 1; n < 100; n++) for (const l of ['hi', 'en'] as const) roundTrip(String(n), 'grams', l)
  })
  it('every number 100–9,999 in Hindi reads back exactly', () => {
    for (let n = 100; n < 10000; n++) roundTrip(String(n), 'rupees', 'hi')
  })
  it('3,000 random values (up to 99 crore, up to 3 decimals, every unit, both languages) read back exactly', () => {
    const rnd = mulberry32(6)
    const units: SpeakUnit[] = ['rupees', 'grams', 'pct']
    for (let i = 0; i < 3000; i++) {
      const w = BigInt(Math.floor(rnd() * Number(MAX_WHOLE)))
      const dec = rnd() < 0.4 ? '.' + String(Math.floor(rnd() * 1000)).padStart(3, '0').replace(/0+$/, '') : ''
      const v = (w.toString() + (dec === '.' ? '' : dec))
      const unit = units[i % 3]!
      if (dec.length > 1 && w >= 1000n && w % 1000n === 0n) { expect(speakNumber(v, 'hi')).toBeNull(); continue }
      const lang = i % 2 ? 'hi' : 'en'
      roundTrip(v, unit, lang, unit === 'rupees' && i % 5 === 0 ? ['1', '10', '8'][i % 3]! : undefined)
    }
  })
  it('typical quote values', () => {
    for (const [v, u, p] of [['62500', 'rupees', '10'], ['6250', 'rupees', '1'], ['9.5', 'grams'], ['12.345', 'grams'], ['3', 'pct'], ['12.5', 'pct'], ['140000', 'rupees'], ['0.5', 'grams']] as const)
      for (const l of ['hi', 'en'] as const) roundTrip(v, u, l, p)
  })
})
