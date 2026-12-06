/**
 * What the engine returns (tasks 1-A1, 1-A2).
 *
 * Every amount is either available (exact value + rounded text) or unavailable with
 * the reasons. An unavailable amount is never shown as 0.
 */
import type { Evidence, OldGoldQuote } from '../store/types'
import type { Q } from './rational'

export type Reason =
  /** Piece has stones, lac, filling or other non-gold parts: Kasauti checks plain gold only. */
  | 'unsupported_piece'
  /** No purity record for this piece. */
  | 'no_purity_evidence'
  /** Two purity records disagree. */
  | 'conflicting_purity'
  /** The terms are on net weight but no net weight was given. */
  | 'net_weight_missing'
  /** Gold rate not entered. */
  | 'rate_missing'
  /** The rate includes GST, so the gold value before tax is not known. */
  | 'rate_includes_gst'
  /** GST is included in prices but the amount is not known. */
  | 'gst_amount_unknown'

export type Money =
  | { status: 'ok'; q: Q; /** whole rupees, half-up */ rupees: string; /** two decimals, half-up */ paise: string }
  | { status: 'unavailable'; reasons: Reason[] }

export type Purity =
  | { status: 'ok'; ppt: string; sources: Evidence['kind'][]; simulated: boolean }
  | { status: 'missing' }
  | { status: 'conflict'; values: { ppt: string; kind: Evidence['kind'] }[] }
  | { status: 'unsupported' }

export interface OldLine {
  /** One piece, or several for a lump credit. */
  pieceIds: string[]
  form: OldGoldQuote['kind']
  /** Weight used for the shop's terms (grams), when known. */
  weightGrams: string | null
  weightBasis: 'gross' | 'net' | null
  purity: Purity[]
  /** What the pure gold in it is worth at the reference rate. */
  fineValue: Money
  /** What the shop gives for it. */
  credit: Money
  /** fineValue − credit. "stated" for a % deduction, "implied" for a per-gram or lump offer. */
  deduction: Money
  deductionKind: 'stated' | 'implied'
  /** The stated deduction %, if any. */
  deductionPct: string | null
  /** The shop's per-gram offer (rate_per_gram only). */
  offerPerGram: string | null
}

export interface NewLine {
  pieceId: string
  weightGrams: string
  purity: Purity
  /** reference: weight × purity × rate. shop_rate: weight × the shop's own per-gram price. */
  goldBasis: 'reference_rate' | 'shop_rate'
  goldValue: Money
  /** Value at the reference rate (same as goldValue when goldBasis is reference_rate). */
  referenceValue: Money
  /** goldValue − referenceValue: what the shop's own gold price adds. */
  premium: Money
  wastage: Money
  wastagePct: string | null
  making: Money
  makingKind: 'pct_of_gold' | 'per_gram' | 'lump'
  makingInput: string
}

export type Identity = 'billTotal' | 'credit' | 'cash'

export interface Adjustment {
  identity: Identity
  shop: string
  engine: Money
  /** shop − engine */
  diff: Money
  /** match: equal · rounding: under ₹1 apart · differs: ₹1 or more · cannot_check: engine value unavailable */
  verdict: 'match' | 'rounding' | 'differs' | 'cannot_check'
}

export type Notice =
  | 'synthetic_rate'
  | 'simulated_evidence'
  | 'unsupported_pieces'
  | 'purity_from_shop_only'
  | 'conflicting_purity'

export interface Breakdown {
  /** Rupees per gram of pure (1000) gold, derived from the entered rate. */
  rate: Money
  rateText: { price: string; perGrams: string; purity: string; source: string; synthetic: boolean; taxIncluded: boolean }
  old: OldLine[]
  new: NewLine[]
  gst: Money
  gstKind: 'pct' | 'billed_amount' | 'included_unknown'
  gstPct: string | null
  otherCharges: { label: string; amount: Money }[]
  totals: {
    credit: Money
    /** Gold + wastage + making for every new piece. */
    newBeforeTax: Money
    other: Money
    bill: Money
    /** bill − credit. Positive: family pays. Negative: shop pays the family. */
    cash: Money
  }
  /** What the exchange costs the family compared with reference-rate gold, by part. */
  cost: {
    total: Money
    deductions: Money
    premium: Money
    wastage: Money
    making: Money
    gst: Money
    other: Money
  }
  adjustments: Adjustment[]
  notices: Notice[]
  versionN: number
}

export type BreakdownResult =
  | { status: 'ok'; breakdown: Breakdown }
  /** Required parts not entered yet. */
  | { status: 'not_ready'; missing: { en: string; hi: string }[] }
  /** Values not confirmed by a person. The engine never calculates with them. */
  | { status: 'unconfirmed'; keys: string[] }
  /** The document itself is malformed. */
  | { status: 'invalid'; message: string }
