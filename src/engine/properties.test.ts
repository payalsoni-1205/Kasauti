/**
 * Property tests (A-24). Inputs: the oracle's 400 seeded random cases (seed 20261206, ranges in
 * scripts/oracle/oracle.py `random_cases`) plus seeded changes made here (seed 1301). Every run uses
 * the same numbers, so any failure can be reproduced exactly.
 *
 * Excluded on purpose: invariants that the financial model does not promise (for example, a
 * higher purity record raising a lump credit: a lump does not depend on purity).
 */
import { describe, expect, it } from 'vitest'
import cases from './oracle-cases.json'
import { computeBreakdown } from './compute'
import { cmp } from './rational'
import { buildCase, confirmAll, type Case } from './testkit'
import type { Breakdown, Money } from './types'
import { purityScenario } from './whatif'

const randoms = (cases as unknown as Case[]).filter((c) => c.id.startsWith('random-'))

/** mulberry32: small, fixed, seeded PRNG. */
function prng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = prng(1301)
const bump = (dec: string, by: number, max?: number) => {
  const v = Math.min(Number(dec) + by, max ?? Infinity)
  return (Math.round(v * 100) / 100).toString()
}

function result(c: Case): Breakdown {
  const r = computeBreakdown(confirmAll(buildCase(c).doc))
  if (r.status !== 'ok') throw new Error(`${c.id}: ${r.status}`)
  return r.breakdown
}
/** a ≤ b when both available; true when either is unavailable (nothing to compare). */
const le = (a: Money, b: Money) => a.status !== 'ok' || b.status !== 'ok' || cmp(a.q, b.q) <= 0

describe('properties over the seeded random cases', () => {
  it('raising an explicit % deduction never raises the old-gold credit', () => {
    let checked = 0
    for (const c of randoms) {
      if (!c.old.some((q) => q.kind === 'fineness_deduction')) continue
      const step = 0.01 + Math.floor(rnd() * 500) / 100
      const more = { ...c, old: c.old.map((q) => (q.kind === 'fineness_deduction' ? { ...q, pct: bump(q.pct, step, 100) } : q)) }
      expect(le(result(more).totals.credit, result(c).totals.credit), c.id).toBe(true)
      checked++
    }
    expect(checked).toBeGreaterThan(150)
  })

  it('raising a making charge never lowers the bill', () => {
    let checked = 0
    for (const c of randoms) {
      const step = 0.01 + Math.floor(rnd() * 1000) / 100
      const more = { ...c, new: c.new.map((n) => ({ ...n, making: { ...n.making, val: bump(n.making.val, step, n.making.kind === 'pct_of_gold' ? 100 : undefined) } })) }
      expect(le(result(c).totals.bill, result(more).totals.bill), c.id).toBe(true)
      checked++
    }
    expect(checked).toBe(400)
  })

  it('a bigger old-gold credit never raises what the family pays', () => {
    let checked = 0
    for (const c of randoms) {
      const q = c.old.find((x) => x.kind === 'lump_credit')
      if (!q || q.kind !== 'lump_credit') continue
      const more = { ...c, old: c.old.map((x) => (x.kind === 'lump_credit' ? { ...x, rupees: bump(x.rupees, 1 + Math.floor(rnd() * 100000)) } : x)) }
      expect(le(result(more).totals.cash, result(c).totals.cash), c.id).toBe(true)
      checked++
    }
    expect(checked).toBeGreaterThan(10)
  })

  it('identical confirmed inputs give identical results', () => {
    const ser = (b: Breakdown) => JSON.stringify(b, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    for (const c of randoms.slice(0, 100)) {
      const d = confirmAll(buildCase(c).doc)
      const once = computeBreakdown(d)
      const twice = computeBreakdown(JSON.parse(JSON.stringify(d)))
      if (once.status !== 'ok' || twice.status !== 'ok') throw new Error(c.id)
      expect(ser(twice.breakdown), c.id).toBe(ser(once.breakdown))
    }
  })

  it('reordering independent pieces and quotes does not change any total', () => {
    const totals = (b: Breakdown) => [b.totals.credit, b.totals.bill, b.totals.cash, b.cost.total, b.gst].map((m) => (m.status === 'ok' ? m.paise : m.reasons.join(',')))
    for (const c of randoms.slice(0, 150)) {
      const shuffled = { ...c, pieces: [...c.pieces].reverse(), old: [...c.old].reverse(), new: [...c.new].reverse() }
      expect(totals(result(shuffled)), c.id).toEqual(totals(result(c)))
    }
  })

  it('a scenario never changes the actual result', () => {
    for (const c of randoms.slice(0, 60)) {
      const { doc, ids } = buildCase(c)
      const d = confirmAll(doc)
      const before = JSON.stringify(d)
      const oldKey = c.pieces.find((p) => p.side === 'old')!.key
      purityScenario(d, ids.get(oldKey)!, ['750', '875', '916'][Math.floor(rnd() * 3)]!, 'hypothetical')
      expect(JSON.stringify(d), c.id).toBe(before)
    }
  })
})
