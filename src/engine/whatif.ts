/**
 * Purity scenario (REQ-13, task 3-A1), as the spec defines it (P2.6 "Two kinds of scenario output"):
 *
 *   reference exposure = gold weight × R × (scenario purity − current purity) ÷ 1000
 *   quote sensitivity  = change in cash if the shop applied ITS OWN stated credit rule to that purity
 *                        (% deduction: −exposure × (1 − d%); per-gram or lump offer: 0)
 *
 * A scenario must carry its provenance ("hypothetical" = chosen by the person, or
 * "conflicting_record" = the other value of a disagreeing record); an unlabelled scenario cannot
 * be shown. It runs only on a confirmed exchange, never changes the document it is given, and is
 * never a quote. (Replaces the earlier deduction-% what-if, which the spec does not define.)
 */
import { ExchangeDoc } from '../store/types'
import { computeBreakdown, ok } from './compute'
import { cmp, div, fromDec, int, mul, neg, pct, sub } from './rational'
import type { Money } from './types'

export type Provenance = 'hypothetical' | 'conflicting_record'

export type ScenarioResult =
  | {
      status: 'ok'
      provenance: Provenance
      pieceId: string
      fromPpt: string
      toPpt: string
      /** The shop's credit rule for this piece. */
      creditRule: 'fineness_deduction' | 'rate_per_gram' | 'lump_credit'
      /** What the purity change is worth at the reference rate. */
      referenceExposure: Money
      /** Change in cash under the shop's own rule. Negative: the family would pay less. */
      quoteSensitivity: Money
    }
  | {
      status: 'not_applicable'
      reason: 'not_ready' | 'unconfirmed' | 'invalid' | 'bad_purity' | 'not_an_old_piece' | 'unsupported_piece' | 'no_current_purity' | 'not_a_recorded_value' | 'rate_unavailable' | 'same_purity'
    }

const PPT_RE = /^(0|[1-9]\d{0,3})(\.\d)?$/

export function purityScenario(input: unknown, pieceId: string, toPpt: string, provenance: Provenance): ScenarioResult {
  const gate = computeBreakdown(input)
  if (gate.status !== 'ok') return { status: 'not_applicable', reason: gate.status }
  if (!PPT_RE.test(toPpt) || cmp(fromDec(toPpt), int(0)) <= 0 || cmp(fromDec(toPpt), int(1000)) > 0) return { status: 'not_applicable', reason: 'bad_purity' }

  const doc = ExchangeDoc.parse(input)
  const piece = doc.pieces.find((p) => p.id === pieceId)
  if (!piece || piece.side !== 'old') return { status: 'not_applicable', reason: 'not_an_old_piece' }
  if (piece.nonGold !== 'none') return { status: 'not_applicable', reason: 'unsupported_piece' }

  const recs = piece.evidence.filter((e) => e.finenessPpt !== null).map((e) => e.finenessPpt!)
  if (recs.length === 0) return { status: 'not_applicable', reason: 'no_current_purity' }
  const distinct = [...new Set(recs.map((r) => fromDec(r)).map((q) => `${q.n}/${q.d}`))]
  const fromPpt = recs[0]!
  if (distinct.length > 1 && provenance !== 'conflicting_record') return { status: 'not_applicable', reason: 'no_current_purity' }
  if (provenance === 'conflicting_record' && !recs.some((r) => cmp(fromDec(r), fromDec(toPpt)) === 0)) return { status: 'not_applicable', reason: 'not_a_recorded_value' }
  if (cmp(fromDec(fromPpt), fromDec(toPpt)) === 0) return { status: 'not_applicable', reason: 'same_purity' }

  const b = gate.breakdown
  if (b.rate.status !== 'ok') return { status: 'not_applicable', reason: 'rate_unavailable' }
  const R = b.rate.q
  const weight = fromDec(piece.netWeight?.value ?? piece.grossWeight.value)
  const exposure = div(mul(mul(weight, R), sub(fromDec(toPpt), fromDec(fromPpt))), int(1000))

  const v = doc.versions[doc.versions.length - 1]!
  const quote = v.oldGold.find((q) => (q.kind === 'lump_credit' ? q.pieceIds.includes(pieceId) : q.pieceId === pieceId))!
  const sensitivity = quote.kind === 'fineness_deduction' ? neg(sub(exposure, pct(exposure, fromDec(quote.deductionPct)))) : int(0)

  return {
    status: 'ok',
    provenance,
    pieceId,
    fromPpt,
    toPpt,
    creditRule: quote.kind,
    referenceExposure: ok(exposure),
    quoteSensitivity: ok(sensitivity),
  }
}
