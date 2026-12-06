/**
 * The engine against the independent Python oracle (scripts/oracle/oracle.py):
 * 21 named cases (plan cases, blocking cases, settlement boundaries) and 400 seeded random cases. Every amount must match
 * exactly (as a fraction), and every unavailable amount must carry the same reasons.
 */
import { describe, expect, it } from 'vitest'
import cases from './oracle-cases.json'
import { computeBreakdown } from './compute'
import { q, eq, fromDec } from './rational'
import { buildCase, confirmAll, type Case } from './testkit'
import type { Breakdown, Money } from './types'

type Enc = string | { na: string[] }
interface Expected {
  rate: Enc
  old: { fine: Enc; credit: Enc; deduction: Enc }[]
  new: { gold: Enc; ref: Enc; premium: Enc; wastage: Enc; making: Enc }[]
  gst: Enc; before: Enc; other: Enc; bill: Enc; credit: Enc; cash: Enc
  cost: { deductions: Enc; premium: Enc; wastage: Enc; making: Enc; gst: Enc; other: Enc; total: Enc }
  fine: { old: Enc; new: Enc }
  adjust: { bill: string | null; credit: string | null; cash: string | null; cost: string | null }
  availability: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE'
}

function check(label: string, m: Money, e: Enc) {
  if (typeof e === 'string') {
    const [n, d] = e.split('/')
    expect(m.status, `${label} should be available`).toBe('ok')
    if (m.status === 'ok') expect(eq(m.q, q(BigInt(n!), BigInt(d!))), `${label}: got ${m.paise}, want ${e}`).toBe(true)
  } else {
    expect(m.status, `${label} should be unavailable`).toBe('unavailable')
    if (m.status === 'unavailable') expect([...m.reasons].sort(), `${label} reasons`).toEqual([...e.na].sort())
  }
}

function compare(b: Breakdown, e: Expected) {
  check('rate', b.rate, e.rate)
  expect(b.old.length).toBe(e.old.length)
  e.old.forEach((o, i) => {
    check(`old[${i}].fineValue`, b.old[i]!.fineValue, o.fine)
    check(`old[${i}].credit`, b.old[i]!.credit, o.credit)
    check(`old[${i}].deduction`, b.old[i]!.deduction, o.deduction)
  })
  expect(b.new.length).toBe(e.new.length)
  e.new.forEach((n, i) => {
    check(`new[${i}].gold`, b.new[i]!.goldValue, n.gold)
    check(`new[${i}].reference`, b.new[i]!.referenceValue, n.ref)
    check(`new[${i}].premium`, b.new[i]!.premium, n.premium)
    check(`new[${i}].wastage`, b.new[i]!.wastage, n.wastage)
    check(`new[${i}].making`, b.new[i]!.making, n.making)
  })
  check('gst', b.gst, e.gst)
  check('newBeforeTax', b.totals.newBeforeTax, e.before)
  check('other', b.totals.other, e.other)
  check('bill', b.totals.bill, e.bill)
  check('credit', b.totals.credit, e.credit)
  check('cash', b.totals.cash, e.cash)
  for (const k of ['deductions', 'premium', 'wastage', 'making', 'gst', 'other', 'total'] as const) check(`cost.${k}`, b.cost[k], e.cost[k])
  for (const side of ['old', 'new'] as const) {
    const g = b.fine[side]
    const want = e.fine[side]
    if (typeof want === 'string') {
      const [n, d] = want.split('/')
      expect(g.status, `fine.${side}`).toBe('ok')
      if (g.status === 'ok') expect(eq(fromDec(g.exact), q(BigInt(n!), BigInt(d!))), `fine.${side} ${g.exact} vs ${want}`).toBe(true)
    } else {
      expect(g.status, `fine.${side}`).toBe('unavailable')
      if (g.status === 'unavailable') expect([...g.reasons].sort()).toEqual([...want.na].sort())
    }
  }
  expect(b.displayAdjustments, 'display adjustments').toEqual(e.adjust)
  expect(b.availability.state, 'availability').toBe(e.availability)
}

const all = cases as unknown as (Case & { expected: Expected })[]

describe('engine = independent oracle', () => {
  it('has the plan cases and 400 random cases', () => {
    const ids = all.map((c) => c.id)
    for (const want of ['golden', 'refund', 'per-gram-making', 'as-is-rate', 'lump-credit', 'missing-gst']) expect(ids).toContain(want)
    for (const want of ['spec-test-04', 'unsupported-in-lump', 'settle-zero', 'settle-plus-50p', 'settle-minus-50p']) expect(ids).toContain(want)
    expect(ids.filter((i) => i.startsWith('random-')).length).toBe(400)
  })

  for (const c of all) {
    it(`${c.id}: ${c.note}`, () => {
      const { doc } = buildCase(c)
      const r = computeBreakdown(confirmAll(doc))
      if (r.status !== 'ok') throw new Error(`${c.id}: ${JSON.stringify(r)}`)
      compare(r.breakdown, c.expected)
    })
  }
})
