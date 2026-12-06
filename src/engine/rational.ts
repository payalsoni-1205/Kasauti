/**
 * Exact arithmetic for money (task 1-A1).
 *
 * Every value is a fraction of two whole numbers (BigInt), so nothing is ever
 * rounded inside the engine. 14100 ÷ 0.999 stays exact. Rounding happens only
 * when a value is shown (`toFixed`), and always half-up from the exact value.
 *
 * Inputs are the store's decimal strings (`Dec`); JS numbers are never used for money.
 */

export interface Q {
  readonly n: bigint
  readonly d: bigint // always > 0
}

const abs = (x: bigint) => (x < 0n ? -x : x)
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a)
  b = abs(b)
  while (b) [a, b] = [b, a % b]
  return a
}

export function q(n: bigint, d: bigint = 1n): Q {
  if (d === 0n) throw new RangeError('division by zero')
  if (d < 0n) {
    n = -n
    d = -d
  }
  const g = gcd(n, d) || 1n
  return { n: n / g, d: d / g }
}

const DEC_RE = /^-?(0|[1-9]\d*)(\.\d+)?$/

/** "14100", "0.833", "-12.50" → exact fraction. Throws on anything else. */
export function fromDec(s: string): Q {
  if (!DEC_RE.test(s)) throw new TypeError(`not a decimal string: ${JSON.stringify(s)}`)
  const neg = s.startsWith('-')
  const [w, f = ''] = (neg ? s.slice(1) : s).split('.')
  const v = q(BigInt(w! + f), 10n ** BigInt(f.length))
  return neg ? q(-v.n, v.d) : v
}

export const ZERO = q(0n)
export const int = (k: number | bigint) => q(BigInt(k))
export const add = (a: Q, b: Q) => q(a.n * b.d + b.n * a.d, a.d * b.d)
export const sub = (a: Q, b: Q) => q(a.n * b.d - b.n * a.d, a.d * b.d)
export const mul = (a: Q, b: Q) => q(a.n * b.n, a.d * b.d)
export const div = (a: Q, b: Q) => {
  if (b.n === 0n) throw new RangeError('division by zero')
  return q(a.n * b.d, a.d * b.n)
}
export const neg = (a: Q) => q(-a.n, a.d)
export const sum = (xs: Q[]) => xs.reduce(add, ZERO)
export const pct = (base: Q, percent: Q) => div(mul(base, percent), int(100))
export const cmp = (a: Q, b: Q): -1 | 0 | 1 => {
  const x = a.n * b.d
  const y = b.n * a.d
  return x < y ? -1 : x > y ? 1 : 0
}
export const eq = (a: Q, b: Q) => a.n === b.n && a.d === b.d
export const isZero = (a: Q) => a.n === 0n
export const isNeg = (a: Q) => a.n < 0n

/**
 * Rounded decimal string with `places` decimals, half-up (away from zero on an exact half,
 * the same as Python's ROUND_HALF_UP). Always the same text for the same value.
 */
export function toFixed(a: Q, places: number): string {
  const scale = 10n ** BigInt(places)
  const negative = a.n < 0n
  const num = abs(a.n) * scale
  const r = (2n * num + a.d) / (2n * a.d) // round half up on magnitude
  if (r === 0n) return places ? '0.' + '0'.repeat(places) : '0'
  const s = r.toString().padStart(places + 1, '0')
  const body = places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s
  return (negative ? '-' : '') + body
}

/** Exact decimal text if the fraction terminates (denominator only 2s and 5s), else null. */
export function toExactDec(a: Q): string | null {
  let d = a.d
  let twos = 0
  let fives = 0
  while (d % 2n === 0n) {
    d /= 2n
    twos++
  }
  while (d % 5n === 0n) {
    d /= 5n
    fives++
  }
  if (d !== 1n) return null
  const places = Math.max(twos, fives)
  const s = toFixed(a, places)
  return places ? s.replace(/\.?0+$/, '') : s
}
