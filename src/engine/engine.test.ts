/**
 * Engine rules that are not just arithmetic: the confirmation gate, never-zero,
 * blocking, shop-figure adjustments, notices, and the what-if.
 */
import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { goldenCaseCommands } from '../screens/entry/golden'
import { confirmationState, newExchangeDoc, type ExchangeDoc } from '../store'
import cases from './oracle-cases.json'
import { computeBreakdown } from './compute'
import { toFixed } from './rational'
import { buildCase, confirmAll, NOW, run, type Case } from './testkit'
import type { Breakdown, Money } from './types'
import { whatIfDeduction } from './whatif'

const golden = () => run(newExchangeDoc({ now: () => NOW }), goldenCaseCommands(NOW))
const named = (id: string) => (cases as unknown as Case[]).find((c) => c.id === id)!
function ok(doc: ExchangeDoc): Breakdown {
  const r = computeBreakdown(doc)
  if (r.status !== 'ok') throw new Error(JSON.stringify(r))
  return r.breakdown
}
const rupees = (m: Money) => (m.status === 'ok' ? m.rupees : null)

/** Every Money in a breakdown, so "unavailable is never 0" can be checked everywhere. */
function allMoney(b: Breakdown): Money[] {
  return [
    b.rate, b.gst, ...Object.values(b.totals), ...Object.values(b.cost),
    ...b.old.flatMap((l) => [l.fineValue, l.credit, l.deduction]),
    ...b.new.flatMap((l) => [l.goldValue, l.referenceValue, l.premium, l.wastage, l.making]),
    ...b.otherCharges.map((c) => c.amount), ...b.adjustments.flatMap((a) => [a.engine, a.diff]),
  ]
}

describe('gate: the engine only calculates with confirmed values', () => {
  it('refuses an unconfirmed exchange and lists every unconfirmed key', () => {
    const doc = golden()
    const r = computeBreakdown(doc)
    expect(r.status).toBe('unconfirmed')
    if (r.status === 'unconfirmed') expect(r.keys.length).toBe(confirmationState(doc).fields.length)
  })

  it('refuses when even one value is unconfirmed', () => {
    const all = confirmAll(golden())
    const doc = run(all, [{ type: 'unconfirmField', key: 'quote.gst' }])
    const r = computeBreakdown(doc)
    expect(r).toEqual({ status: 'unconfirmed', keys: ['quote.gst'] })
  })

  it('editing a confirmed value makes the engine refuse again', () => {
    const doc = confirmAll(golden())
    expect(computeBreakdown(doc).status).toBe('ok')
    const edited = run(doc, [{ type: 'editQuote', n: 1, patch: { gst: { kind: 'pct', pct: '5', base: 'gold_plus_making' } } }])
    const r = computeBreakdown(edited)
    expect(r.status).toBe('unconfirmed')
    if (r.status === 'unconfirmed') expect(r.keys).toEqual(['quote.gst'])
  })

  it('reports missing parts before confirmation', () => {
    const r = computeBreakdown(newExchangeDoc({ now: () => NOW }))
    expect(r.status).toBe('not_ready')
    if (r.status === 'not_ready') expect(r.missing.map((m) => m.en)).toEqual(['gold rate', 'an old piece', 'a new piece'])
  })

  it('refuses a malformed document instead of throwing', () => {
    const doc = confirmAll(golden())
    for (const bad of [null, 'x', {}, { ...doc, rate: { ...doc.rate, price: '14,100' } }, { ...doc, pieces: 'none' }]) {
      expect(computeBreakdown(bad).status).toBe('invalid')
    }
  })

  it('never reads AI drafts (INV-1)', () => {
    const doc = confirmAll(golden())
    const withDrafts = run(doc, [{ type: 'addDraftSet', draftSet: { id: ulid(), docRev: doc.rev, createdAt: NOW, drafts: [{ key: 'rate.price', value: '1' }] } }])
    expect(ok(withDrafts)).toEqual(ok(doc))
  })

  it('does not change the document it is given', () => {
    const doc = confirmAll(golden())
    const before = JSON.stringify(doc)
    computeBreakdown(doc)
    whatIfDeduction(doc, '0')
    expect(JSON.stringify(doc)).toBe(before)
  })

  it('gives the same answer every time', () => {
    const doc = confirmAll(golden())
    expect(JSON.stringify(ok(doc), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(
      JSON.stringify(ok(doc), (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
    )
  })
})

describe('golden case (plan CHK-01) through the real entry commands', () => {
  const b = ok(confirmAll(golden()))
  it('matches every figure in the plan', () => {
    expect(rupees(b.totals.credit)).toBe('471885')
    expect(rupees(b.cost.deductions)).toBe('9630')
    expect(rupees(b.cost.making)).toBe('61995')
    expect(rupees(b.gst)).toBe('17359')
    expect(rupees(b.totals.bill)).toBe('595977') // not the deck's 595978
    expect(rupees(b.totals.cash)).toBe('124093')
    expect(rupees(b.cost.total)).toBe('88984')
    expect(rupees(b.cost.premium)).toBe('0')
  })
  it('shop totals differ only by rounding, and the adjustment says so', () => {
    expect(b.adjustments.map((a) => [a.identity, a.verdict, a.diff.status === 'ok' ? a.diff.paise : null])).toEqual([
      ['billTotal', 'rounding', '-0.45'],
      ['credit', 'rounding', '0.30'],
      ['cash', 'rounding', '0.25'],
    ])
  })
  it('lines add up exactly', () => {
    const g = b.new[0]!
    if (g.goldValue.status !== 'ok' || g.making.status !== 'ok' || b.gst.status !== 'ok' || b.totals.bill.status !== 'ok') throw new Error()
    expect(toFixed(g.goldValue.q, 4)).toBe('516624.0000')
    expect(b.totals.bill.paise).toBe('595977.45')
  })
  it('labels the sample rate and shop-only purity', () => {
    expect(b.notices).toEqual(['synthetic_rate', 'purity_from_shop_only'])
  })
  it('using the jewellery-gram basis by mistake would differ by ₹47,376', () => {
    if (b.new[0]!.goldValue.status !== 'ok') throw new Error()
    expect(40 * 14100 - Number(b.new[0]!.goldValue.rupees)).toBe(47376)
  })
})

describe('never zero: unavailable stays unavailable', () => {
  for (const id of ['missing-gst', 'rate-includes-gst', 'unsupported-piece', 'conflicting-purity', 'no-purity', 'net-weight-missing']) {
    it(id, () => {
      const b = ok(confirmAll(buildCase(named(id)).doc))
      const una = allMoney(b).filter((m) => m.status === 'unavailable')
      expect(una.length).toBeGreaterThan(0)
      for (const m of una) {
        expect(m).not.toHaveProperty('q')
        expect(m).not.toHaveProperty('rupees')
        expect(m.status === 'unavailable' && m.reasons.length).toBeGreaterThan(0)
      }
      expect(b.totals.cash.status).toBe('unavailable')
      expect(b.cost.total.status).toBe('unavailable')
    })
  }

  it('missing GST: the shop bill cannot be checked, and says so', () => {
    const b = ok(confirmAll(buildCase(named('missing-gst')).doc))
    expect(b.adjustments).toHaveLength(1)
    expect(b.adjustments[0]!.verdict).toBe('cannot_check')
    expect(b.totals.credit.status).toBe('ok') // what does not depend on GST is still shown
  })

  it('unsupported piece: only what depends on it is blocked', () => {
    const b = ok(confirmAll(buildCase(named('unsupported-piece')).doc))
    expect(b.notices).toContain('unsupported_pieces')
    expect(b.old[0]!.credit).toEqual({ status: 'unavailable', reasons: ['unsupported_piece'] })
    expect(b.old[1]!.credit.status).toBe('ok')
    expect(b.totals.bill.status).toBe('ok')
  })

  it('conflicting purity: both values are kept for the screen', () => {
    const b = ok(confirmAll(buildCase(named('conflicting-purity')).doc))
    expect(b.old[1]!.purity[0]).toEqual({ status: 'conflict', values: [{ ppt: '916', kind: 'shop_declared' }, { ppt: '875', kind: 'old_hallmark' }] })
    expect(b.notices).toContain('conflicting_purity')
  })

  it('rate including GST blocks everything that uses the rate', () => {
    const b = ok(confirmAll(buildCase(named('rate-includes-gst')).doc))
    expect(b.rate).toEqual({ status: 'unavailable', reasons: ['rate_includes_gst'] })
    expect(b.totals.credit.status).toBe('unavailable')
  })
})

describe('direction of money', () => {
  it('refund: cash is negative (the shop pays the family)', () => {
    const b = ok(confirmAll(buildCase(named('refund')).doc))
    expect(rupees(b.totals.cash)).toBe('-1116734')
  })

  it('a shop total ₹1 or more away is flagged as different', () => {
    const c = { ...named('golden'), shop: { billTotal: '596500' } }
    const b = ok(confirmAll(buildCase(c).doc))
    expect(b.adjustments[0]!.verdict).toBe('differs')
    expect(b.adjustments[0]!.diff.status === 'ok' && b.adjustments[0]!.diff.paise).toBe('522.55')
  })

  it('an exact shop total is a match', () => {
    const c = { ...named('golden'), shop: { credit: '471884.7' } }
    expect(ok(confirmAll(buildCase(c).doc)).adjustments[0]!.verdict).toBe('match')
  })

  it('implied deduction from a per-gram offer is labelled implied', () => {
    const b = ok(confirmAll(buildCase(named('as-is-rate')).doc))
    expect(b.old[0]!.deductionKind).toBe('implied')
    expect(rupees(b.old[0]!.deduction)).toBe('7359') // 30 × 0.833 × 14100 = 352359, minus 30 × 11500 = 345000
  })
})

describe('what-if: a different deduction %', () => {
  it('0% deduction on the golden case raises the credit by the deduction', () => {
    const r = whatIfDeduction(confirmAll(golden()), '0')
    if (r.status !== 'ok') throw new Error(r.status)
    expect(r.change.credit.status === 'ok' && r.change.credit.paise).toBe('9630.30')
    expect(r.change.cash.status === 'ok' && r.change.cash.paise).toBe('-9630.30')
    expect(r.change.cost.status === 'ok' && r.change.cost.paise).toBe('-9630.30')
  })

  it('the same % gives no change', () => {
    const r = whatIfDeduction(confirmAll(golden()), '2')
    if (r.status !== 'ok') throw new Error(r.status)
    expect(r.change.cash.status === 'ok' && r.change.cash.paise).toBe('0.00')
  })

  it('refuses unconfirmed exchanges and bad percentages', () => {
    expect(whatIfDeduction(golden(), '0')).toEqual({ status: 'not_applicable', reason: 'unconfirmed' })
    for (const bad of ['-1', '101', '2.345', 'abc', '', '1e1']) {
      expect(whatIfDeduction(confirmAll(golden()), bad)).toEqual({ status: 'not_applicable', reason: 'bad_pct' })
    }
  })

  it('not applicable when no old piece has a % deduction', () => {
    expect(whatIfDeduction(confirmAll(buildCase(named('lump-credit')).doc), '0')).toEqual({ status: 'not_applicable', reason: 'no_percent_deduction' })
  })

  it('leaves per-gram and lump pieces unchanged and lists them', () => {
    const { doc, ids } = buildCase(named('as-is-rate'))
    const r = whatIfDeduction(confirmAll(doc), '0')
    if (r.status !== 'ok') throw new Error(r.status)
    expect(r.unchangedPieces).toEqual([ids.get('bangles')])
  })
})
