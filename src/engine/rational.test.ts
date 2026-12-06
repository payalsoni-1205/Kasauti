import { describe, expect, it } from 'vitest'
import { add, div, fromDec, int, mul, q, sub, toExactDec, toFixed, eq, cmp } from './rational'

describe('exact fractions', () => {
  it('reads decimal strings exactly', () => {
    expect(eq(fromDec('0.833'), q(833n, 1000n))).toBe(true)
    expect(eq(fromDec('-12.50'), q(-25n, 2n))).toBe(true)
    expect(eq(fromDec('30.000'), int(30))).toBe(true)
  })

  it.each(['', '1e3', '+5', '010', '1,000', '१०', ' 5', '5.', '.5', 'NaN', '--1'])('refuses %j', (s) => {
    expect(() => fromDec(s)).toThrow()
  })

  it('never loses precision (0.1 + 0.2 = 0.3 exactly)', () => {
    expect(eq(add(fromDec('0.1'), fromDec('0.2')), fromDec('0.3'))).toBe(true)
  })

  it('keeps repeating values exact: 141000 ÷ (10 × 0.999)', () => {
    const r = div(int(141000), mul(int(10), fromDec('0.999')))
    expect(toExactDec(r)).toBeNull()
    expect(toFixed(r, 4)).toBe('14114.1141')
    expect(eq(mul(r, mul(int(10), fromDec('0.999'))), int(141000))).toBe(true)
  })

  it('refuses division by zero', () => {
    expect(() => div(int(1), int(0))).toThrow()
    expect(() => q(1n, 0n)).toThrow()
  })

  it('compares exactly', () => {
    expect(cmp(fromDec('0.30'), fromDec('0.3'))).toBe(0)
    expect(cmp(fromDec('-1'), fromDec('0'))).toBe(-1)
  })
})

describe('rounding for display: half-up from the exact value', () => {
  it.each([
    ['595977.4464', 0, '595977'],
    ['124092.7464', 0, '124093'],
    ['0.5', 0, '1'],
    ['-0.5', 0, '-1'],
    ['2.345', 2, '2.35'],
    ['-2.345', 2, '-2.35'],
    ['0.004', 2, '0.00'],
    ['-0.004', 2, '0.00'],
    ['9.995', 2, '10.00'],
    ['1116734.4384', 0, '1116734'],
  ])('%s to %i places → %s', (v, p, want) => {
    expect(toFixed(fromDec(v), p)).toBe(want)
  })

  it('a third rounds the same way every time', () => {
    const third = q(1n, 3n)
    expect(toFixed(third, 2)).toBe('0.33')
    expect(toFixed(sub(int(1), third), 2)).toBe('0.67')
  })

  it('exact text only when it terminates', () => {
    expect(toExactDec(fromDec('471884.70'))).toBe('471884.7')
    expect(toExactDec(int(100))).toBe('100')
    expect(toExactDec(q(1n, 8n))).toBe('0.125')
    expect(toExactDec(q(1n, 3n))).toBeNull()
  })
})
