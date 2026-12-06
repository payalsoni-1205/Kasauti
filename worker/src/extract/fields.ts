/**
 * The draft fields C4 may fill, and what each one accepts.
 *
 * Keys follow B's README "Field keys". Voice never knows which piece a value belongs to, so piece keys use the
 * placeholder "?" (`piece.?.grossWeight`) and the confirm screen asks which piece (C9).
 *
 * Deliberately NOT fillable from voice:
 * - `piece.?.nonGold` (not a number), `quote.old.lump.<i>` / `quote.other.<i>` (need a description and piece list),
 * - `quote.new.?.goldRate` (would compete with `rate.price`; the screen copies it if the family wants).
 */
import { Dec } from '../numbers'
import type { Quantity } from '../numbers'

/** Same names as B's FieldUnit (src/store/fields.ts). */
export type FieldUnit = 'grams' | 'rupees' | 'ppt' | 'pct'

export type FieldKey =
  | 'rate.price'
  | 'piece.?.grossWeight'
  | 'piece.?.netWeight'
  | 'piece.?.evidence.?.fineness'
  | 'quote.old.?.deductionPct'
  | 'quote.old.?.rupeesPerGram'
  | 'quote.new.?.making'
  | 'quote.new.?.wastagePct'
  | 'quote.gst'
  | 'quote.shop.billTotal'
  | 'quote.shop.credit'
  | 'quote.shop.cash'

export const FIELD_KEYS: readonly FieldKey[] = [
  'rate.price',
  'piece.?.grossWeight',
  'piece.?.netWeight',
  'piece.?.evidence.?.fineness',
  'quote.old.?.deductionPct',
  'quote.old.?.rupeesPerGram',
  'quote.new.?.making',
  'quote.new.?.wastagePct',
  'quote.gst',
  'quote.shop.billTotal',
  'quote.shop.credit',
  'quote.shop.cash',
]

export const isFieldKey = (k: unknown): k is FieldKey => typeof k === 'string' && (FIELD_KEYS as readonly string[]).includes(k)

/** Which form a value takes inside its field (B's making / GST kinds). */
export type ValueKind = 'pct_of_gold' | 'per_gram' | 'lump' | 'pct' | 'billed_amount'

export interface Accepted {
  unit: FieldUnit
  kind?: ValueKind
  /** Rate basis exactly as spoken. Purity basis and tax are never guessed: always null here. */
  basis?: { perGrams: string; finenessPpt: null; taxIncluded: null }
  /** Value is outside the normal range for this field: shown, never prefilled. */
  outOfRange: boolean
}
export type Refusal = { refused: RefuseReason }
export type RefuseReason = 'wrong_unit' | 'needs_rate_basis' | 'basis_not_per_gram' | 'tola_not_supported' | 'karat_not_fineness'

const D = (s: string) => Dec.parse(s)!
const between = (v: Dec, lo: string, hi: string, loInclusive = false) => {
  const a = v.cmp(D(lo))
  return (loInclusive ? a >= 0 : a > 0) && v.cmp(D(hi)) <= 0
}

/**
 * Normal ranges (INT-03). Wide on purpose: they catch STT slips (₹6,25,000 per gram, 1200 g ring), not prices.
 * Rates are checked per gram without dividing: lo·per ≤ value ≤ hi·per.
 */
export const RANGES = {
  ratePerGram: ['1000', '50000'],
  weightG: ['0', '5000'],
  finenessPpt: ['300', '1000'],
  deductionPct: ['0', '50'],
  makingPct: ['0', '40'],
  makingPerGram: ['1', '10000'],
  makingLump: ['1', '1000000'],
  wastagePct: ['0', '30'],
  gstPct: ['0', '28'],
  gstRupees: ['1', '10000000'],
  shopRupees: ['1', '100000000'],
} as const

function rateInRange(q: Quantity): boolean {
  const v = D(q.value)
  const per = D(q.per!.value)
  return v.cmp(D(RANGES.ratePerGram[0]).mul(per)) >= 0 && v.cmp(D(RANGES.ratePerGram[1]).mul(per)) <= 0
}

const isOneGram = (q: Quantity) => q.per !== null && q.per.unit === 'g' && D(q.per.value).cmp(D('1')) === 0

/** Does this quantity fit this field? Never changes the value; only says how it fits or why not. */
export function accept(key: FieldKey, q: Quantity): Accepted | Refusal {
  const v = D(q.value)
  const r = (range: readonly [string, string], lowIncl = false) => !between(v, range[0], range[1], lowIncl)
  switch (key) {
    case 'rate.price':
      if (q.unit !== 'INR') return { refused: 'wrong_unit' }
      if (!q.per) return { refused: 'needs_rate_basis' }
      if (q.per.unit !== 'g') return { refused: 'tola_not_supported' }
      return { unit: 'rupees', basis: { perGrams: q.per.value, finenessPpt: null, taxIncluded: null }, outOfRange: !rateInRange(q) }
    case 'quote.old.?.rupeesPerGram':
      if (q.unit !== 'INR') return { refused: 'wrong_unit' }
      if (!q.per) return { refused: 'needs_rate_basis' }
      if (!isOneGram(q)) return { refused: 'basis_not_per_gram' }
      return { unit: 'rupees', outOfRange: r(RANGES.ratePerGram, true) }
    case 'piece.?.grossWeight':
    case 'piece.?.netWeight':
      if (q.unit === 'tola') return { refused: 'tola_not_supported' }
      if (q.unit !== 'g' || q.per) return { refused: 'wrong_unit' }
      return { unit: 'grams', outOfRange: r(RANGES.weightG) }
    case 'piece.?.evidence.?.fineness':
      if (q.unit === 'karat') return { refused: 'karat_not_fineness' }
      if (q.unit !== 'ppt') return { refused: 'wrong_unit' }
      return { unit: 'ppt', outOfRange: r(RANGES.finenessPpt, true) }
    case 'quote.old.?.deductionPct':
      if (q.unit !== 'percent') return { refused: 'wrong_unit' }
      return { unit: 'pct', outOfRange: r(RANGES.deductionPct) }
    case 'quote.new.?.wastagePct':
      if (q.unit !== 'percent') return { refused: 'wrong_unit' }
      return { unit: 'pct', outOfRange: r(RANGES.wastagePct) }
    case 'quote.new.?.making':
      if (q.unit === 'percent') return { unit: 'pct', kind: 'pct_of_gold', outOfRange: r(RANGES.makingPct) }
      if (q.unit !== 'INR') return { refused: 'wrong_unit' }
      if (q.per) {
        if (!isOneGram(q)) return { refused: 'basis_not_per_gram' }
        return { unit: 'rupees', kind: 'per_gram', outOfRange: r(RANGES.makingPerGram, true) }
      }
      return { unit: 'rupees', kind: 'lump', outOfRange: r(RANGES.makingLump, true) }
    case 'quote.gst':
      if (q.unit === 'percent') return { unit: 'pct', kind: 'pct', outOfRange: r(RANGES.gstPct) }
      if (q.unit !== 'INR' || q.per) return { refused: 'wrong_unit' }
      return { unit: 'rupees', kind: 'billed_amount', outOfRange: r(RANGES.gstRupees, true) }
    case 'quote.shop.billTotal':
    case 'quote.shop.credit':
    case 'quote.shop.cash':
      if (q.unit !== 'INR' || q.per) return { refused: 'wrong_unit' }
      return { unit: 'rupees', outOfRange: r(RANGES.shopRupees, true) }
  }
}

/** Fields each C3 subject talks about: used to apply "not known" / "none" to the right drafts. */
export const SUBJECT_KEYS: Record<string, FieldKey[]> = {
  purity: ['piece.?.evidence.?.fineness'],
  making: ['quote.new.?.making'],
  deduction: ['quote.old.?.deductionPct'],
  gst: ['quote.gst'],
  weight: ['piece.?.grossWeight', 'piece.?.netWeight'],
  rate: ['rate.price', 'quote.old.?.rupeesPerGram'],
  wastage: ['quote.new.?.wastagePct'],
}

/** A spoken "none" fills these fields with 0, in this form. Only charges can be zero (same rule as C3). */
export const ZERO_FIELD: Partial<Record<string, { key: FieldKey; unit: FieldUnit; kind?: ValueKind }>> = {
  making: { key: 'quote.new.?.making', unit: 'rupees', kind: 'lump' },
  gst: { key: 'quote.gst', unit: 'pct', kind: 'pct' },
  deduction: { key: 'quote.old.?.deductionPct', unit: 'pct' },
  wastage: { key: 'quote.new.?.wastagePct', unit: 'pct' },
}
