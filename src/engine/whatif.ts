/**
 * One what-if (task 3-A1): "what if the shop deducted a different % on the old gold?"
 *
 * Runs only on a confirmed exchange (same gate as the engine), changes nothing that is
 * stored, and is always labelled as a scenario — never as the shop's quote.
 */
import { ExchangeDoc } from '../store/types'
import { computeBreakdown, build } from './compute'
import { fromDec, sub, cmp, int } from './rational'
import { ok, na } from './compute'
import type { Breakdown, Money } from './types'

export interface WhatIfDeduction {
  kind: 'old_deduction_pct'
  /** The deduction % to try, as a decimal string, 0–100. */
  pct: string
}

export type WhatIfResult =
  | {
      status: 'ok'
      scenario: WhatIfDeduction
      base: Breakdown
      what: Breakdown
      /** what − base. Negative cash change: the family would pay less. */
      change: { credit: Money; cash: Money; cost: Money }
      /** Old pieces whose terms are not a % deduction keep their terms in the scenario. */
      unchangedPieces: string[]
    }
  | { status: 'not_applicable'; reason: 'no_percent_deduction' | 'not_ready' | 'unconfirmed' | 'invalid' | 'bad_pct' }

const PCT_RE = /^(0|[1-9]\d?)(\.\d{1,2})?$|^100(\.0{1,2})?$/

function diff(a: Money, b: Money): Money {
  if (a.status === 'unavailable') return na(...a.reasons)
  if (b.status === 'unavailable') return na(...b.reasons)
  return ok(sub(a.q, b.q))
}

export function whatIfDeduction(input: unknown, pct: string): WhatIfResult {
  if (!PCT_RE.test(pct) || cmp(fromDec(pct), int(100)) > 0) return { status: 'not_applicable', reason: 'bad_pct' }
  const gate = computeBreakdown(input)
  if (gate.status !== 'ok') return { status: 'not_applicable', reason: gate.status }

  const doc = ExchangeDoc.parse(input)
  const v = doc.versions[doc.versions.length - 1]!
  if (!v.oldGold.some((q) => q.kind === 'fineness_deduction')) return { status: 'not_applicable', reason: 'no_percent_deduction' }

  const scenarioDoc = {
    ...doc,
    versions: [
      ...doc.versions.slice(0, -1),
      { ...v, oldGold: v.oldGold.map((q) => (q.kind === 'fineness_deduction' ? { ...q, deductionPct: pct } : q)) },
    ],
  }
  const what = build(scenarioDoc)
  const base = gate.breakdown
  return {
    status: 'ok',
    scenario: { kind: 'old_deduction_pct', pct },
    base,
    what,
    change: {
      credit: diff(what.totals.credit, base.totals.credit),
      cash: diff(what.totals.cash, base.totals.cash),
      cost: diff(what.cost.total, base.cost.total),
    },
    unchangedPieces: v.oldGold.filter((q) => q.kind !== 'fineness_deduction').flatMap((q) => (q.kind === 'lump_credit' ? q.pieceIds : [q.pieceId])),
  }
}
