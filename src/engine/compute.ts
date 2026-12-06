/**
 * The calculation engine (tasks 1-A1, 1-A2 compute side, A6 blocking rules).
 *
 * Pure: (ExchangeDoc) → BreakdownResult. No clock, no storage, no network.
 *
 * Gate (INV): the engine calculates only when the document is valid, complete and
 * every material value is confirmed by a person. It never reads AI drafts.
 *
 * Formulas (checked against the plan's golden case, CHK-01):
 *   R (₹ per gram of pure gold) = price ÷ (per-grams × basis purity ÷ 1000)
 *   fine value                  = weight × purity ÷ 1000 × R
 *   old, % deduction            = credit fine value × (1 − d%)  (same result on value or weight base)
 *   old, per-gram offer         = credit weight × ₹/g;   implied deduction = fine value − credit
 *   old, lump offer             = credit amount;         implied deduction = Σ fine value − credit
 *   new gold value              = weight × purity ÷ 1000 × R, or weight × the shop's own ₹/g
 *   wastage                     = gold value × wastage%
 *   making                      = gold value × %, weight × ₹/g, or a lump amount
 *   GST                         = (gold + making) × GST% as confirmed ("on gold + making"), or the billed amount
 *   bill                        = gold + wastage + making + GST + other charges
 *   cash                        = bill − credit   (negative: the shop pays the family)
 *   cost                        = deductions + premium + wastage + making + GST + other charges
 *                                 (= R·G_old + Cash − R·G_new, spec P2.6, with F_external = 0: not in B's model)
 *   display adjustment          = rounded total − Σ rounded lines, per identity (REQ-12)
 */
import { confirmationState, missingForBreakdown } from '../store/fields'
import { checkReferences } from '../store/reducer'
import { ExchangeDoc, type ExchangeDoc as Doc, type Piece, type QuoteVersion } from '../store/types'
import { cmp, div, eq, fromDec, int, mul, pct, sub, sum, toExactDec, toFixed, type Q } from './rational'
import type { Adjustment, Availability, Basis, Breakdown, BreakdownResult, DisplayAdjustments, Grams, Money, NewLine, Notice, OldLine, PieceProblem, Purity, Reason } from './types'

// ---------- Money helpers ----------

export const ok = (v: Q): Money => ({ status: 'ok', q: v, rupees: toFixed(v, 0), paise: toFixed(v, 2) })
/** Reasons are de-duplicated and sorted, so the output never depends on the order pieces were entered. */
export const na = (...reasons: Reason[]): Money => ({ status: 'unavailable', reasons: [...new Set(reasons)].sort() })

/** Combine amounts: available only if every input is available; otherwise all reasons together. */
function lift(fn: (...v: Q[]) => Q, ...ms: Money[]): Money {
  const missing = ms.flatMap((m) => (m.status === 'unavailable' ? m.reasons : []))
  if (ms.some((m) => m.status === 'unavailable')) return na(...missing)
  return ok(fn(...ms.map((m) => (m as Extract<Money, { status: 'ok' }>).q)))
}
const total = (ms: Money[]) => lift((...v) => sum(v), ...ms)

// ---------- Inputs ----------

function rateOf(doc: Doc): Money {
  const r = doc.rate
  if (!r) return na('rate_missing')
  if (r.taxIncluded) return na('rate_includes_gst')
  return ok(div(fromDec(r.price), div(mul(fromDec(r.weightBasisGrams), fromDec(r.finenessBasisPpt)), int(1000))))
}

function purityOf(p: Piece): Purity {
  if (p.nonGold !== 'none') return { status: 'unsupported' }
  const recs = p.evidence.filter((e) => e.finenessPpt !== null)
  if (recs.length === 0) return { status: 'missing' }
  const first = fromDec(recs[0]!.finenessPpt!)
  if (recs.some((e) => !eq(fromDec(e.finenessPpt!), first))) {
    return { status: 'conflict', values: recs.map((e) => ({ ppt: e.finenessPpt!, kind: e.kind })) }
  }
  return { status: 'ok', ppt: recs[0]!.finenessPpt!, sources: [...new Set(recs.map((e) => e.kind))], simulated: recs.some((e) => e.simulated) }
}

const purityReason = (pu: Purity): Reason | null =>
  pu.status === 'unsupported' ? 'unsupported_piece' : pu.status === 'missing' ? 'no_purity_evidence' : pu.status === 'conflict' ? 'conflicting_purity' : null

/** Weight of the gold itself: the shop-stated net weight when given, else gross (plain gold only). */
const goldWeight = (p: Piece) => p.netWeight?.value ?? p.grossWeight.value

function fineValue(p: Piece, R: Money): Money {
  const pu = purityOf(p)
  const why = purityReason(pu)
  if (why) return R.status === 'unavailable' ? na(why, ...R.reasons) : na(why)
  return lift((r) => div(mul(mul(fromDec(goldWeight(p)), fromDec((pu as { ppt: string }).ppt)), r), int(1000)), R)
}

// ---------- Old gold ----------

function oldLines(doc: Doc, v: QuoteVersion, R: Money): OldLine[] {
  const piece = new Map(doc.pieces.map((p) => [p.id, p]))
  return v.oldGold.map((qt): OldLine => {
    if (qt.kind === 'fineness_deduction') {
      const p = piece.get(qt.pieceId)!
      const fv = fineValue(p, R)
      const ded = lift((x) => pct(x, fromDec(qt.deductionPct)), fv)
      return {
        pieceIds: [p.id], form: qt.kind, weightGrams: goldWeight(p), weightBasis: p.netWeight ? 'net' : 'gross',
        purity: [purityOf(p)], fineValue: fv, credit: lift(sub, fv, ded), deduction: ded, deductionKind: 'stated', deductionPct: qt.deductionPct, offerPerGram: null,
      }
    }
    if (qt.kind === 'rate_per_gram') {
      const p = piece.get(qt.pieceId)!
      const w = qt.appliesTo === 'gross' ? p.grossWeight.value : (p.netWeight?.value ?? null)
      const credit = w === null ? na('net_weight_missing') : ok(mul(fromDec(w), fromDec(qt.rupeesPerGram)))
      const fv = fineValue(p, R)
      return {
        pieceIds: [p.id], form: qt.kind, weightGrams: w, weightBasis: qt.appliesTo,
        purity: [purityOf(p)], fineValue: fv, credit, deduction: lift(sub, fv, credit), deductionKind: 'implied', deductionPct: null, offerPerGram: qt.rupeesPerGram,
      }
    }
    const ps = qt.pieceIds.map((id) => piece.get(id)!)
    const fv = total(ps.map((p) => fineValue(p, R)))
    const credit = ok(fromDec(qt.rupees))
    return {
      pieceIds: [...qt.pieceIds], form: qt.kind, weightGrams: null, weightBasis: null,
      purity: ps.map(purityOf), fineValue: fv, credit, deduction: lift(sub, fv, credit), deductionKind: 'implied', deductionPct: null, offerPerGram: null,
    }
  })
}

// ---------- New pieces ----------

function newLines(doc: Doc, v: QuoteVersion, R: Money): NewLine[] {
  const piece = new Map(doc.pieces.map((p) => [p.id, p]))
  return v.newPieces.map((qt): NewLine => {
    const p = piece.get(qt.pieceId)!
    const w = goldWeight(p)
    const pu = purityOf(p)
    const ref = fineValue(p, R)
    let gold: Money
    if (qt.goldRupeesPerGram !== null) {
      gold = p.nonGold !== 'none' ? na('unsupported_piece') : ok(mul(fromDec(w), fromDec(qt.goldRupeesPerGram)))
    } else {
      gold = ref
    }
    const wastage = qt.wastagePctOfWeight === null ? ok(int(0)) : lift((g) => pct(g, fromDec(qt.wastagePctOfWeight!)), gold)
    const m = qt.making
    const making =
      m.kind === 'pct_of_gold' ? lift((g) => pct(g, fromDec(m.pct)), gold)
        : m.kind === 'per_gram' ? ok(mul(fromDec(w), fromDec(m.rupees)))
          : ok(fromDec(m.rupees))
    return {
      pieceId: p.id, weightGrams: w, purity: pu,
      goldBasis: qt.goldRupeesPerGram !== null ? 'shop_rate' : 'reference_rate',
      goldValue: gold, referenceValue: ref,
      premium: qt.goldRupeesPerGram !== null ? lift(sub, gold, ref) : ok(int(0)),
      wastage, wastagePct: qt.wastagePctOfWeight,
      making, makingKind: m.kind, makingInput: m.kind === 'pct_of_gold' ? m.pct : m.rupees,
    }
  })
}

// ---------- Shop's own figures ----------

function adjust(identity: Adjustment['identity'], shop: string | undefined, engine: Money): Adjustment | null {
  if (shop === undefined) return null
  if (engine.status === 'unavailable') return { identity, shop, engine, diff: na(...engine.reasons), verdict: 'cannot_check' }
  const d = sub(fromDec(shop), engine.q)
  const absD = cmp(d, int(0)) < 0 ? sub(int(0), d) : d
  const verdict = eq(d, int(0)) ? 'match' : cmp(absD, int(1)) < 0 ? 'rounding' : 'differs'
  return { identity, shop, engine, diff: ok(d), verdict }
}

// ---------- Structure ----------

function structureProblem(doc: Doc): string | null {
  const ids = new Set<string>()
  for (const p of doc.pieces) {
    if (ids.has(p.id)) return `piece id ${p.id} is used twice`
    ids.add(p.id)
  }
  for (const v of doc.versions) {
    const bad = checkReferences(doc, v.oldGold, v.newPieces)
    if (bad) return `version ${v.n}: ${bad.message}`
  }
  return null
}

// ---------- Availability, basis, fine grams, display adjustments ----------

function basisOf(pu: Purity): Basis {
  if (pu.status === 'conflict') return 'conflicting'
  if (pu.status !== 'ok') return 'unknown'
  const k = new Set(pu.sources)
  if (k.has('lab_report')) return 'external_measurement'
  if (k.has('huid_record') || k.has('old_hallmark') || k.has('invoice')) return 'historical_record'
  if (k.has('shop_declared')) return 'shop_declared'
  return 'family_statement'
}

function problemOf(p: Piece): PieceProblem | null {
  const pu = purityOf(p)
  return pu.status === 'unsupported' ? 'unsupported' : pu.status === 'missing' ? 'no_basis' : pu.status === 'conflict' ? 'conflicting' : null
}

function fineGrams(ps: Piece[]): Grams {
  const reasons: Reason[] = []
  let g = int(0)
  for (const p of ps) {
    const pu = purityOf(p)
    const why = purityReason(pu)
    if (why) reasons.push(why)
    else g = sum([g, div(mul(fromDec(goldWeight(p)), fromDec((pu as { ppt: string }).ppt)), int(1000))])
  }
  if (reasons.length) return { status: 'unavailable', reasons: [...new Set(reasons)].sort() }
  return { status: 'ok', exact: toExactDec(g) ?? toFixed(g, 6), display: toFixed(g, 3) }
}

const whole = (m: Money): bigint | null => (m.status === 'ok' ? BigInt(toFixed(m.q, 0)) : null)
function adjustment(totalM: Money, parts: (bigint | null)[]): string | null {
  const t = whole(totalM)
  if (t === null || parts.some((x) => x === null)) return null
  return (t - parts.reduce<bigint>((a, b) => a + b!, 0n)).toString()
}

// ---------- Entry point ----------

export function computeBreakdown(input: unknown): BreakdownResult {
  const parsed = ExchangeDoc.safeParse(input)
  if (!parsed.success) return { status: 'invalid', code: 'schema', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  const doc = parsed.data

  // Structure (A-26): a document that did not come through B's reducer (import, edited local data)
  // can name missing pieces, price a piece twice or reuse a piece id. Refuse it: never guess.
  const broken = structureProblem(doc)
  if (broken) return { status: 'invalid', code: 'structure', message: broken }

  const missing = missingForBreakdown(doc)
  if (missing.length) return { status: 'not_ready', missing }

  const s = confirmationState(doc)
  if (!s.all) return { status: 'unconfirmed', keys: s.fields.filter((f) => f.state !== 'confirmed').map((f) => f.key) }

  return { status: 'ok', breakdown: build(doc) }
}

/** Calculates without the confirmation gate. Internal: used after the gate, and by what-if. */
export function build(doc: Doc): Breakdown {
  const v = doc.versions[doc.versions.length - 1]!
  const R = rateOf(doc)
  const old = oldLines(doc, v, R)
  const neu = newLines(doc, v, R)

  const beforeTax = total(neu.flatMap((l) => [l.goldValue, l.wastage, l.making]))
  const g = v.gst
  // GST base as confirmed by the person: "on gold + making" (B's field note). Wastage is not added in.
  const gstBase = total(neu.flatMap((l) => [l.goldValue, l.making]))
  const gst = g.kind === 'pct' ? lift((b) => pct(b, fromDec(g.pct)), gstBase) : g.kind === 'billed_amount' ? ok(fromDec(g.rupees)) : na('gst_amount_unknown')
  const otherCharges = v.otherCharges.map((c) => ({ label: c.label, amount: ok(fromDec(c.rupees)) }))
  const other = total(otherCharges.map((c) => c.amount))
  const bill = total([beforeTax, gst, other])
  const credit = total(old.map((l) => l.credit))
  const cash = lift(sub, bill, credit)

  const deductions = total(old.map((l) => l.deduction))
  const premium = total(neu.map((l) => l.premium))
  const wastage = total(neu.map((l) => l.wastage))
  const making = total(neu.map((l) => l.making))
  const costTotal = total([deductions, premium, wastage, making, gst, other])

  const sq = v.shopQuoted
  const adjustments = [adjust('billTotal', sq.billTotal, bill), adjust('credit', sq.credit, credit), adjust('cash', sq.cash, cash)].filter((a): a is Adjustment => a !== null)

  const allPurity = [...old.flatMap((l) => l.purity), ...neu.map((l) => l.purity)]
  const notices: Notice[] = []
  if (doc.rate?.synthetic) notices.push('synthetic_rate')
  if (allPurity.some((p) => p.status === 'ok' && p.simulated)) notices.push('simulated_evidence')
  if (allPurity.some((p) => p.status === 'unsupported')) notices.push('unsupported_pieces')
  if (allPurity.some((p) => p.status === 'conflict')) notices.push('conflicting_purity')
  if (allPurity.some((p) => p.status === 'ok' && p.sources.every((k) => k === 'shop_declared'))) notices.push('purity_from_shop_only')
  if (g.kind === 'pct' && neu.some((l) => l.wastagePct !== null && l.wastage.status === 'ok' && l.wastage.q.n !== 0n)) notices.push('gst_base_excludes_wastage')

  // Availability (spec P2.6, REQ-02/04): which pieces stop a whole-deal result.
  const pieceById = new Map(doc.pieces.map((p) => [p.id, p]))
  const problems = doc.pieces.flatMap((p) => {
    const pr = problemOf(p)
    return pr ? [{ pieceId: p.id, problem: pr }] : []
  })
  const ownQuote = new Set(v.oldGold.flatMap((q) => (q.kind === 'lump_credit' ? [] : [q.pieceId])))
  const unsupportedOnlyAndSeparate =
    problems.length > 0 && problems.every((x) => x.problem === 'unsupported' && pieceById.get(x.pieceId)!.side === 'old' && ownQuote.has(x.pieceId))
  const otherReasons = [cash, costTotal].flatMap((m) => (m.status === 'unavailable' ? m.reasons : []))
    .filter((r) => r !== 'unsupported_piece' && r !== 'no_purity_evidence' && r !== 'conflicting_purity')
  const nonPieceReasons = [...new Set(otherReasons)].sort()
  const state: Availability['state'] =
    problems.length === 0 ? (nonPieceReasons.length === 0 && cash.status === 'ok' && costTotal.status === 'ok' ? 'AVAILABLE' : 'UNAVAILABLE')
      : unsupportedOnlyAndSeparate && nonPieceReasons.length === 0 ? 'PARTIAL' : 'UNAVAILABLE'
  const availability: Availability = { state, problems, reasons: nonPieceReasons }
  const excluded = new Set(problems.map((x) => x.pieceId))
  const partial = state === 'PARTIAL'
    ? { creditSubtotal: total(old.filter((l) => !l.pieceIds.some((id) => excluded.has(id))).map((l) => l.credit)), excludes: [...excluded] }
    : null

  // Basis describes the purity records only; a non-gold piece keeps its record's basis (its
  // problem is shown separately in availability).
  const basisByPiece = doc.pieces.map((p) => ({ pieceId: p.id, side: p.side, basis: basisOf(purityOf({ ...p, nonGold: 'none' })) }))
  const fine = { old: fineGrams(doc.pieces.filter((p) => p.side === 'old')), new: fineGrams(doc.pieces.filter((p) => p.side === 'new')) }

  // Display adjustments (REQ-12): the lines the breakdown shows, each rounded, against the rounded total.
  const billParts = [...neu.flatMap((l) => [l.goldValue, l.wastage, l.making]), gst, ...otherCharges.map((c) => c.amount)].map(whole)
  const displayAdjustments: DisplayAdjustments = {
    bill: adjustment(bill, billParts),
    credit: adjustment(credit, old.map((l) => whole(l.credit))),
    cash: adjustment(cash, [whole(bill), credit.status === 'ok' ? -whole(credit)! : null]),
    cost: adjustment(costTotal, [deductions, premium, wastage, making, gst, other].map(whole)),
  }

  const r = doc.rate!
  return {
    rate: R,
    rateText: { price: r.price, perGrams: r.weightBasisGrams, purity: r.finenessBasisPpt, source: r.source, synthetic: r.synthetic, taxIncluded: r.taxIncluded },
    old, new: neu,
    gst, gstKind: g.kind, gstPct: g.kind === 'pct' ? g.pct : null,
    otherCharges,
    totals: { credit, newBeforeTax: beforeTax, other, bill, cash },
    cost: { total: costTotal, deductions, premium, wastage, making, gst, other },
    adjustments, displayAdjustments, availability, basisByPiece, fine, partial, notices, versionN: v.n,
  }
}
