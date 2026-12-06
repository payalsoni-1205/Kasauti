/**
 * Exact decimal numbers as BigInt + scale. No floating point anywhere: money and weights stay exact.
 * value = int / 10^scale
 */
export class Dec {
  private constructor(
    readonly int: bigint,
    readonly scale: number,
  ) {}

  static of(n: number | bigint): Dec {
    if (typeof n === 'number' && !Number.isSafeInteger(n)) throw new Error('Dec.of takes safe integers only')
    return new Dec(BigInt(n), 0)
  }

  /** Parses plain ASCII "123", "12.5". Returns null for anything else. */
  static parse(s: string): Dec | null {
    const m = /^(\d+)(?:\.(\d+))?$/.exec(s)
    if (!m) return null
    const frac = m[2] ?? ''
    return new Dec(BigInt(m[1]! + frac), frac.length).norm()
  }

  private static align(a: Dec, b: Dec): [bigint, bigint, number] {
    const s = Math.max(a.scale, b.scale)
    return [a.int * 10n ** BigInt(s - a.scale), b.int * 10n ** BigInt(s - b.scale), s]
  }

  add(o: Dec): Dec {
    const [x, y, s] = Dec.align(this, o)
    return new Dec(x + y, s).norm()
  }

  sub(o: Dec): Dec {
    const [x, y, s] = Dec.align(this, o)
    return new Dec(x - y, s).norm()
  }

  mul(o: Dec): Dec {
    return new Dec(this.int * o.int, this.scale + o.scale).norm()
  }

  cmp(o: Dec): number {
    const [x, y] = Dec.align(this, o)
    return x === y ? 0 : x < y ? -1 : 1
  }

  isZero(): boolean {
    return this.int === 0n
  }

  /** Drops trailing zeros after the point: 12.50 → 12.5, 3.0 → 3. */
  private norm(): Dec {
    let { int, scale } = this
    while (scale > 0 && int % 10n === 0n) {
      int /= 10n
      scale--
    }
    return new Dec(int, scale)
  }

  toString(): string {
    const neg = this.int < 0n
    const digits = (neg ? -this.int : this.int).toString().padStart(this.scale + 1, '0')
    const whole = digits.slice(0, digits.length - this.scale)
    const frac = this.scale ? '.' + digits.slice(-this.scale) : ''
    return (neg ? '-' : '') + whole + frac
  }
}

export const HALF = Dec.parse('0.5')!
export const QUARTER = Dec.parse('0.25')!
