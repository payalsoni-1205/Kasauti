/**
 * TEMPORARY — copy of the ExchangeDoc shape from RFC-001.
 *
 * Developer A owns the real schemas in `src/contracts`. When A's contracts
 * merge, delete the schemas in this file and re-export A's instead:
 *
 *   export * from '../contracts'
 *
 * Everything in `src/store` imports types only from this file, so that swap
 * is a one-file change.
 *
 * Rule: every money, weight and fineness value is a decimal STRING. Never a JS number.
 */
import { z } from 'zod'

/**
 * Decimal string, e.g. "30.000", "916", "-1250.50".
 * No leading zeros ("010"), no "+", no exponent, no spaces, no commas, Latin digits only,
 * so the same value is always written the same way (needed for hashing tomorrow).
 * Trailing zeros ARE allowed: "30.000" records that the scale showed three decimals.
 */
const DEC_RE = /^-?(0|[1-9]\d*)(\.\d+)?$/
export const isDecString = (v: string) => DEC_RE.test(v)
export const Dec = z.string().regex(DEC_RE, 'not a decimal string')
export type Dec = z.infer<typeof Dec>

const isNegative = (v: string) => v.startsWith('-') && /[1-9]/.test(v)
const isZero = (v: string) => !/[1-9]/.test(v)
const decimals = (v: string) => (v.includes('.') ? v.split('.')[1]!.length : 0)

/**
 * Exact comparison of two Dec strings without floating point. Returns -1, 0 or 1.
 * Throws on a string that is not a decimal: callers inside schemas go through `ok()` first.
 */
export function compareDec(a: string, b: string): -1 | 0 | 1 {
  if (!isDecString(a) || !isDecString(b)) throw new TypeError(`compareDec: not a decimal string (${a}, ${b})`)
  const scale = Math.max(decimals(a), decimals(b))
  const toInt = (v: string) => {
    const neg = v.startsWith('-')
    const [i, f = ''] = (neg ? v.slice(1) : v).split('.')
    const n = BigInt(i + f.padEnd(scale, '0'))
    return neg ? -n : n
  }
  const x = toInt(a)
  const y = toInt(b)
  return x < y ? -1 : x > y ? 1 : 0
}

/**
 * Every refinement below runs only on a well-formed decimal. A malformed string
 * ("22K", "abc") is already reported by Dec's regex, so these checks pass it through
 * instead of throwing. That way the store returns invalid_doc, never an exception.
 */
const ok = (check: (v: string) => boolean) => (v: string) => !isDecString(v) || check(v)

/** Greater than zero, at most `dp` decimal places. */
const positive = (dp: number) =>
  Dec.refine(ok((v) => !isNegative(v) && !isZero(v)), 'must be greater than 0').refine(
    ok((v) => decimals(v) <= dp),
    `at most ${dp} decimal places`,
  )

/** Zero or more, at most `dp` decimal places. */
const nonNegative = (dp: number) =>
  Dec.refine(ok((v) => !isNegative(v)), 'must not be negative').refine(ok((v) => decimals(v) <= dp), `at most ${dp} decimal places`)

/** Grams: > 0, up to 3 decimals (milligram). */
export const Grams = positive(3)
/** Fineness in parts per thousand: > 0 and ≤ 1000, up to 1 decimal ("999.9"). */
export const FinenessPpt = positive(1).refine(ok((v) => compareDec(v, '1000') <= 0), 'fineness cannot exceed 1000')
/** Percentage: 0 to 100, up to 2 decimals. */
export const Pct = nonNegative(2).refine(ok((v) => compareDec(v, '100') <= 0), 'percentage cannot exceed 100')
/** Rupees that must be > 0 (rates, prices): up to 2 decimals. */
export const PositiveRupees = positive(2)
/** Signed rupees (cash can be negative = family receives): up to 2 decimals. */
export const Rupees = Dec.refine(ok((v) => decimals(v) <= 2), 'at most 2 decimal places')

/** Kept for compatibility: > 0, any precision. Prefer the specific types above. */
export const PositiveDec = positive(6)

export const Ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'not a ULID')
export type Ulid = z.infer<typeof Ulid>

export const Role = z.enum(['owner', 'operator'])
export type Role = z.infer<typeof Role>

export const Evidence = z.object({
  id: Ulid,
  kind: z.enum(['shop_declared', 'huid_record', 'old_hallmark', 'invoice', 'lab_report', 'family_statement']),
  finenessPpt: FinenessPpt.nullable(),
  date: z.string().nullable(),
  method: z.string().nullable(),
  source: z.string(),
  simulated: z.boolean(),
  enteredBy: z.enum(['owner', 'operator', 'jeweller']),
})
export type Evidence = z.infer<typeof Evidence>

export const Piece = z.object({
  id: Ulid,
  side: z.enum(['old', 'new']),
  description: z.string(),
  grossWeight: z.object({ value: Grams, unit: z.literal('g') }),
  netWeight: z
    .object({ value: Grams, unit: z.literal('g'), basis: z.enum(['same_as_gross', 'shop_stated']) })
    .nullable(),
  nonGold: z.enum(['none', 'stones', 'lac', 'filled', 'other']),
  evidence: z.array(Evidence),
}).refine((p) => p.netWeight === null || !isDecString(p.netWeight.value) || !isDecString(p.grossWeight.value) || compareDec(p.netWeight.value, p.grossWeight.value) <= 0, {
  message: 'net weight cannot be more than gross weight',
  path: ['netWeight'],
})
export type Piece = z.infer<typeof Piece>

export const RateSnapshot = z.object({
  price: PositiveRupees,
  weightBasisGrams: Grams,
  finenessBasisPpt: FinenessPpt,
  taxIncluded: z.boolean(),
  source: z.string(),
  observedAt: z.string(),
  synthetic: z.boolean(),
})
export type RateSnapshot = z.infer<typeof RateSnapshot>

export const OldGoldQuote = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fineness_deduction'), pieceId: Ulid, deductionPct: Pct, deductionBase: z.enum(['value', 'weight']) }),
  z.object({ kind: z.literal('rate_per_gram'), pieceId: Ulid, rupeesPerGram: PositiveRupees, appliesTo: z.enum(['gross', 'net']) }),
  z.object({ kind: z.literal('lump_credit'), pieceIds: z.array(Ulid).min(1), rupees: PositiveRupees }),
])
export type OldGoldQuote = z.infer<typeof OldGoldQuote>

export const NewPieceQuote = z.object({
  pieceId: Ulid,
  goldRupeesPerGram: PositiveRupees.nullable(),
  making: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pct_of_gold'), pct: Pct }),
    z.object({ kind: z.literal('per_gram'), rupees: nonNegative(2) }),
    z.object({ kind: z.literal('lump'), rupees: nonNegative(2) }),
  ]),
  wastagePctOfWeight: Pct.nullable(),
})
export type NewPieceQuote = z.infer<typeof NewPieceQuote>

export const QuoteVersion = z.object({
  n: z.number().int().min(1),
  parentN: z.number().int().min(1).nullable(),
  createdAt: z.string(),
  oldGold: z.array(OldGoldQuote),
  newPieces: z.array(NewPieceQuote),
  gst: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pct'), pct: Pct, base: z.literal('gold_plus_making') }),
    z.object({ kind: z.literal('billed_amount'), rupees: nonNegative(2) }),
    z.object({ kind: z.literal('included_unknown') }),
  ]),
  otherCharges: z.array(z.object({ label: z.string(), rupees: Rupees })),
  shopQuoted: z.object({
    billTotal: Rupees.optional(),
    credit: Rupees.optional(),
    cash: Rupees.optional(),
    roundingNote: z.string().optional(),
  }),
  termsHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  /** NEW (B, 6 Dec): the exact canonical text that termsHash seals. Set once, on acceptance. */
  sealed: z.object({ terms: z.string().min(1) }).nullable().default(null),
})
export type QuoteVersion = z.infer<typeof QuoteVersion>

export const ExchangeEvent = z.discriminatedUnion('type', [
  z.object({ id: Ulid, at: z.string(), type: z.literal('accepted'), n: z.number().int(), termsHash: z.string(), by: Role }),
  z.object({ id: Ulid, at: z.string(), type: z.literal('jeweller_ack'), n: z.number().int(), termsHash: z.string() }),
  z.object({ id: Ulid, at: z.string(), type: z.enum(['inspected', 'test_consented', 'surrendered']), pieceIds: z.array(Ulid), by: Role }),
  z.object({ id: Ulid, at: z.string(), type: z.literal('payment'), kind: z.enum(['deposit', 'refund', 'final']), rupees: nonNegative(2), n: z.number().int().nullable() }),
  z.object({ id: Ulid, at: z.string(), type: z.literal('walked_away') }),
])
export type ExchangeEvent = z.infer<typeof ExchangeEvent>

/** AI drafts are stored but the engine must never read them (INV-1). Shape is owned by C. */
export const DraftSet = z.object({
  id: Ulid,
  docRev: z.number().int(),
  createdAt: z.string(),
  drafts: z.array(z.unknown()),
})
export type DraftSet = z.infer<typeof DraftSet>

/**
 * NEW (B, 5 Dec) — needs A's approval in contracts.
 * A person confirmed that `key` has exactly `value`. If the value changes later, the
 * confirmation no longer matches and is removed: "edit clears confirmation".
 */
export const Confirmation = z.object({
  key: z.string().min(1),
  value: z.string(),
  /** When it was confirmed. Required: a current confirmation without a time is not evidence. */
  at: z.string().min(1),
  /** Who confirmed. Required. */
  by: Role,
})
export type Confirmation = z.infer<typeof Confirmation>

/**
 * A confirmation as recorded inside a seal. Seals made before kasauti-terms/2 did not record who or when:
 * those stay null ("not recorded") and are never filled in. Used ONLY for historical snapshots
 * (records/seal.ts snapshotAt), never inside an ExchangeDoc.
 */
export const HistoricalConfirmation = z.object({
  key: z.string().min(1),
  value: z.string(),
  at: z.string().min(1).nullable(),
  by: Role.nullable(),
})
export type HistoricalConfirmation = z.infer<typeof HistoricalConfirmation>

export const ExchangeDoc = z.object({
  schemaVersion: z.literal(1),
  id: Ulid,
  rev: z.number().int().min(0),
  createdAt: z.string(),
  lang: z.enum(['hi', 'en']),
  people: z.object({ ownerLabel: z.string(), operatorLabel: z.string().optional() }),
  pieces: z.array(Piece),
  rate: RateSnapshot.nullable(),
  versions: z.array(QuoteVersion),
  events: z.array(ExchangeEvent),
  drafts: z.array(DraftSet),
  /** Optional on read so docs saved before this field existed still load (expand-only migration). */
  confirmations: z.array(Confirmation).default([]),
})
export type ExchangeDoc = z.infer<typeof ExchangeDoc>
