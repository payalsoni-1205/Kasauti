/**
 * C3.1 — Written numbers ("62,500", "१२.५", "₹1,20,000").
 * Rules mirror Developer A's parseIndianNumber (packages/engine/src/number.ts, branch feat/engine-input-schema)
 * so a typed and a spoken "1,20,000" always give the same value. Differences: the value is an exact decimal
 * string (not a JS number), and the "₹" prefix is handled by the tokenizer.
 */
export type DigitResult = { ok: true; value: string } | { ok: false; error: string }

const INDIAN_GROUPED = /^\d{1,2}(,\d{2})*,\d{3}$/
const PLAIN = /^\d+$/
const DEVA = '०१२३४५६७८९'

export function parseDigits(input: string): DigitResult {
  let text = input.trim()
  if (text === '') return { ok: false, error: 'Empty number' }
  const hasLatin = /[0-9]/.test(text)
  const hasDeva = /[०-९]/.test(text)
  if (hasLatin && hasDeva) return { ok: false, error: 'Mixed Latin and Devanagari digits' }
  text = text.replace(/[०-९]/g, (d) => String(DEVA.indexOf(d)))
  const parts = text.split('.')
  if (parts.length > 2) return { ok: false, error: 'More than one decimal point' }
  const [whole, frac] = parts as [string, string | undefined]
  if (frac !== undefined && !/^\d+$/.test(frac)) return { ok: false, error: 'Invalid digits after decimal point' }
  if (whole.includes(',')) {
    if (!INDIAN_GROUPED.test(whole)) return { ok: false, error: 'Commas are not in Indian grouping (e.g. 1,41,000)' }
  } else if (!PLAIN.test(whole)) {
    return { ok: false, error: 'Not a valid number' }
  }
  const w = whole.replace(/,/g, '').replace(/^0+(?=\d)/, '')
  const f = frac?.replace(/0+$/, '') ?? ''
  return { ok: true, value: f ? `${w}.${f}` : w }
}
