/**
 * Regression and verification tests for the Developer A review (A-01 … A-26).
 * Each block names the review item or plan test it covers. Expected figures for TEST-xx come from
 * the SDLC plan's independent Decimal oracle, not from this engine.
 */
import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { goldenCaseCommands } from '../screens/entry/golden'
import { parseUserNumber } from '../screens/entry/numbers'
import { confirmationState, materialFields, newExchangeDoc, type ExchangeDoc } from '../store'
import { explain } from '../explain/explain'
import cases from './oracle-cases.json'
import { computeBreakdown } from './compute'
import { buildCase, confirmAll, NOW, run, type Case } from './testkit'
import type { Breakdown, Money } from './types'
import { purityScenario } from './whatif'

const all = cases as unknown as Case[]
const named = (id: string) => all.find((c) => c.id === id)!
const golden = () => run(newExchangeDoc({ now: () => NOW }), goldenCaseCommands(NOW))
const confirmed = (id: string) => confirmAll(buildCase(named(id)).doc)
function ok(doc: unknown): Breakdown {
  const r = computeBreakdown(doc)
  if (r.status !== 'ok') throw new Error(JSON.stringify(r).slice(0, 300))
  return r.breakdown
}
const rs = (m: Money) => (m.status === 'ok' ? m.rupees : null)
/** A tampered copy whose confirmations are forged to match every field (what an edit of local data can do). */
const forge = (doc: ExchangeDoc): ExchangeDoc => ({ ...doc, confirmations: materialFields(doc).map((f) => ({ key: f.key, value: f.value, at: NOW, by: 'owner' as const })) })

// ---------------------------------------------------------------------------------------------
describe('A-01 stale confirmation (B mechanism verified through the engine)', () => {
  const base = () => confirmAll(golden())
  const unconfirmedAfter = (doc: ExchangeDoc) => {
    const r = computeBreakdown(doc)
    expect(r.status).toBe('unconfirmed')
    return r.status === 'unconfirmed' ? r.keys : []
  }

  it('numeric value edited outside the reducer: confirmation no longer matches', () => {
    const d = base()
    expect(unconfirmedAfter({ ...d, rate: { ...d.rate!, price: '14200' } })).toEqual(['rate.price'])
  })
  it('rate basis (per-grams, purity basis, GST flag) each need a fresh confirmation', () => {
    const d = base()
    expect(unconfirmedAfter({ ...d, rate: { ...d.rate!, weightBasisGrams: '10' } })).toEqual(['rate.price'])
    expect(unconfirmedAfter({ ...d, rate: { ...d.rate!, finenessBasisPpt: '916' } })).toEqual(['rate.price'])
    expect(unconfirmedAfter({ ...d, rate: { ...d.rate!, taxIncluded: true } })).toEqual(['rate.price'])
  })
  it('making-charge type change (12% → ₹12/g) is a new value', () => {
    const d = base()
    const v = d.versions[0]!
    const np = v.newPieces.map((q) => ({ ...q, making: { kind: 'per_gram' as const, rupees: '12' } }))
    expect(unconfirmedAfter({ ...d, versions: [{ ...v, newPieces: np }] })).toEqual([`quote.new.${np[0]!.pieceId}.making`])
  })
  it('deduction base change (value → weight) is a new value', () => {
    const d = base()
    const v = d.versions[0]!
    const og = v.oldGold.map((q, i) => (i === 0 && q.kind === 'fineness_deduction' ? { ...q, deductionBase: 'weight' as const } : q))
    expect(unconfirmedAfter({ ...d, versions: [{ ...v, oldGold: og }] }).length).toBe(1)
  })
  it('purity record kind change (shop says → HUID) is a new value', () => {
    const d = base()
    const pieces = d.pieces.map((p, i) => (i === 0 ? { ...p, evidence: p.evidence.map((e) => ({ ...e, kind: 'huid_record' as const })) } : p))
    expect(unconfirmedAfter({ ...d, pieces }).length).toBe(1)
  })
  it('a confirmation copied from another field does not confirm this one', () => {
    const d = golden()
    const gst = materialFields(d).find((f) => f.key === 'quote.gst')!
    const r = computeBreakdown({ ...d, confirmations: [{ key: 'rate.price', value: gst.value, at: NOW, by: 'owner' }] })
    expect(r.status).toBe('unconfirmed')
    if (r.status === 'unconfirmed') expect(r.keys).toContain('rate.price')
  })
  it('AI drafts never confirm anything', () => {
    const d = run(golden(), [{ type: 'addDraftSet', draftSet: { id: ulid(), docRev: 0, createdAt: NOW, drafts: materialFields(golden()).map((f) => ({ key: f.key, value: f.value, status: 'ready' })) } }])
    expect(computeBreakdown(d).status).toBe('unconfirmed')
  })
  it('legitimate reconfirmation after an edit works', () => {
    const d = run(base(), [{ type: 'editQuote', n: 1, patch: { gst: { kind: 'pct', pct: '5', base: 'gold_plus_making' } } }])
    expect(computeBreakdown(d).status).toBe('unconfirmed')
    expect(computeBreakdown(confirmAll(d)).status).toBe('ok')
  })
  it('reopening unchanged confirmed data (save → load as JSON) stays confirmed', () => {
    const d = base()
    expect(computeBreakdown(JSON.parse(JSON.stringify(d))).status).toBe('ok')
  })
  it('stale saved data from before confirmations existed loads, and is unconfirmed', () => {
    const { confirmations: _c, ...old } = base()
    void _c
    expect(computeBreakdown(old).status).toBe('unconfirmed')
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-26 hostile documents through the public entry point (regressions)', () => {
  const d = confirmAll(golden())
  const v = d.versions[0]!
  const structure = (doc: ExchangeDoc) => {
    const r = computeBreakdown(forge(doc))
    expect(r.status).toBe('invalid')
    if (r.status === 'invalid') expect(r.code).toBe('structure')
  }
  it('quote naming a missing piece: refused, no crash (was: TypeError)', () => {
    structure({ ...d, versions: [{ ...v, oldGold: [...v.oldGold, { kind: 'fineness_deduction', pieceId: ulid(), deductionPct: '2', deductionBase: 'value' }] }] })
    structure({ ...d, versions: [{ ...v, newPieces: [...v.newPieces, { ...v.newPieces[0]!, pieceId: ulid() }] }] })
  })
  it('old-gold quote on a new piece: refused (was: credited as old gold, ₹9,78,176)', () => {
    structure({ ...d, versions: [{ ...v, oldGold: [...v.oldGold, { kind: 'fineness_deduction', pieceId: v.newPieces[0]!.pieceId, deductionPct: '2', deductionBase: 'value' }] }] })
  })
  it('a piece priced twice: refused (was: credited twice, ₹8,17,197)', () => {
    structure({ ...d, versions: [{ ...v, oldGold: [v.oldGold[0]!, ...v.oldGold] }] })
  })
  it('two pieces with the same id: refused', () => {
    structure({ ...d, pieces: [...d.pieces, { ...d.pieces[0]!, description: 'copy' }] })
  })
  it('a lump naming a missing piece: refused', () => {
    const l = confirmed('lump-credit')
    const lv = l.versions[0]!
    const q = lv.oldGold[0]!
    if (q.kind !== 'lump_credit') throw new Error()
    structure({ ...l, versions: [{ ...lv, oldGold: [{ ...q, pieceIds: [...q.pieceIds, ulid()] }] }] })
  })
  it.each([
    ['unknown unit', (x: ExchangeDoc) => ({ ...x, pieces: x.pieces.map((p, i) => (i ? p : { ...p, grossWeight: { value: '30', unit: 'kg' } })) })],
    ['unknown enum', (x: ExchangeDoc) => ({ ...x, pieces: x.pieces.map((p, i) => (i ? p : { ...p, nonGold: 'plastic' })) })],
    ['net weight above gross', (x: ExchangeDoc) => ({ ...x, pieces: x.pieces.map((p, i) => (i ? p : { ...p, netWeight: { value: '31', unit: 'g', basis: 'shop_stated' } })) })],
    ['number as JS number', (x: ExchangeDoc) => ({ ...x, rate: { ...x.rate, price: 14100 } })],
    ['scientific notation', (x: ExchangeDoc) => ({ ...x, rate: { ...x.rate, price: '1.41e4' } })],
    ['Infinity', (x: ExchangeDoc) => ({ ...x, rate: { ...x.rate, price: 'Infinity' } })],
    ['negative weight', (x: ExchangeDoc) => ({ ...x, pieces: x.pieces.map((p, i) => (i ? p : { ...p, grossWeight: { value: '-30', unit: 'g' } })) })],
    ['purity above 1000', (x: ExchangeDoc) => ({ ...x, pieces: x.pieces.map((p, i) => (i ? p : { ...p, evidence: p.evidence.map((e) => ({ ...e, finenessPpt: '1001' })) })) })],
    ['missing field', (x: ExchangeDoc) => { const { rate: _r, ...rest } = x; void _r; return rest }],
    ['wrong shape', () => ({ pieces: 'all of them' })],
  ])('%s: refused as invalid (schema)', (_n, mutate) => {
    const r = computeBreakdown(mutate(d) as unknown)
    expect(r.status).toBe('invalid')
  })
  it('extreme but valid values stay exact (400-digit price)', () => {
    const big = forge({ ...d, rate: { ...d.rate!, price: '9'.repeat(400) } })
    const b = ok(big)
    expect(b.rate.status === 'ok' && b.rate.rupees).toBe('9'.repeat(400))
  })
  it('junk in drafts and odd timestamps never reach the result', () => {
    const j = { ...d, drafts: [{ id: ulid(), docRev: 1, createdAt: 'x', drafts: [null, 42, { key: 'rate.price', value: '1' }] }] }
    expect(rs(ok(j).totals.cash)).toBe('124093')
  })
})

// ---------------------------------------------------------------------------------------------
describe('Plan tests with figures from the SDLC Decimal oracle', () => {
  it('TEST-01 golden: bill ₹5,95,977 (adjustment −₹1), cash ₹1,24,093 (adjustment +₹1), C ₹88,984 (adjustment 0)', () => {
    const b = ok(confirmAll(golden()))
    expect([rs(b.totals.bill), rs(b.totals.cash), rs(b.cost.total)]).toEqual(['595977', '124093', '88984'])
    expect(b.displayAdjustments).toEqual({ bill: '-1', credit: '0', cash: '1', cost: '0' })
  })
  it('TEST-04 negative cash: −₹9,67,740, C ₹65,508 (+₹1), bill ₹2,97,989 (+₹1)', () => {
    const b = ok(confirmed('spec-test-04'))
    expect([rs(b.totals.cash), rs(b.cost.total), rs(b.totals.bill)]).toEqual(['-967740', '65508', '297989'])
    expect(b.displayAdjustments.cost).toBe('1')
    expect(b.displayAdjustments.bill).toBe('1')
  })
  it('TEST-06 making per gram: making ₹60,000, GST ₹17,299, cash ₹1,22,038, C ₹86,929', () => {
    const b = ok(confirmed('per-gram-making'))
    expect([rs(b.cost.making), rs(b.gst), rs(b.totals.cash), rs(b.cost.total)]).toEqual(['60000', '17299', '122038', '86929'])
  })
  it('TEST-07 fixed credit ₹4,70,000, bangles 833 → 916: reference exposure ₹35,109, quote sensitivity ₹0', () => {
    const c = { ...named('lump-credit'), old: [{ kind: 'lump_credit' as const, pieces: ['bangles', 'chain'], rupees: '470000' }] }
    const { doc, ids } = buildCase(c)
    const r = purityScenario(confirmAll(doc), ids.get('bangles')!, '916', 'hypothetical')
    if (r.status !== 'ok') throw new Error(r.reason)
    expect(rs(r.referenceExposure)).toBe('35109')
    expect(rs(r.quoteSensitivity)).toBe('0')
  })
  it('TEST-10a no purity at all: UNAVAILABLE, basis unknown, method question first', () => {
    const b = ok(confirmed('no-purity'))
    expect(b.availability.state).toBe('UNAVAILABLE')
    expect(b.basisByPiece.find((x) => x.side === 'new')!.basis).toBe('unknown')
  })
  it('TEST-12 unsupported piece quoted separately: PARTIAL, whole-deal C withheld, subtotal of the rest', () => {
    const b = ok(confirmed('unsupported-piece'))
    expect(b.availability.state).toBe('PARTIAL')
    expect(b.cost.total.status).toBe('unavailable')
    expect(b.partial && rs(b.partial.creditSubtotal)).toBe('126573')
  })
  it('TEST-27 unsupported piece inside one combined credit: UNAVAILABLE, no partial', () => {
    const b = ok(confirmed('unsupported-in-lump'))
    expect(b.availability.state).toBe('UNAVAILABLE')
    expect(b.partial).toBeNull()
  })
  it('TEST-26 no purity source with a fixed credit: credit shown as quoted, G_old and C withheld', () => {
    const c = { ...named('lump-credit'), pieces: named('lump-credit').pieces.map((p) => (p.key === 'bangles' ? { ...p, fineness: [] } : p)) }
    const b = ok(confirmAll(buildCase(c).doc))
    expect(b.availability.state).toBe('UNAVAILABLE')
    expect(rs(b.totals.credit)).toBe('450000')
    expect(b.fine.old.status).toBe('unavailable')
    expect(b.cost.total.status).toBe('unavailable')
  })
  it('TEST-28 shop-declared basis: AVAILABLE and labelled shop-declared, never verified', () => {
    const b = ok(confirmAll(golden()))
    expect(b.availability.state).toBe('AVAILABLE')
    expect(new Set(b.basisByPiece.map((x) => x.basis))).toEqual(new Set(['shop_declared']))
  })
  it('TEST-14b GST included with no amount: never added on top; bill withheld', () => {
    const b = ok(confirmed('missing-gst'))
    expect(b.gst.status).toBe('unavailable')
    expect(b.totals.bill.status).toBe('unavailable')
  })
  it('TEST-44 engine refuses unconfirmed (draft-only) values at runtime', () => {
    expect(computeBreakdown(golden()).status).toBe('unconfirmed')
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-02/A-04 formulas and rate basis', () => {
  it('R = price ÷ (per-grams × purity basis ÷ 1000): ₹10,000 per g of 916 → ₹10,917.03 per g of pure gold', () => {
    const c = { ...named('golden'), rate: { price: '10000', per: '1', ppt: '916', taxIncluded: false } }
    const b = ok(confirmAll(buildCase(c).doc))
    expect(b.rate.status === 'ok' && b.rate.paise).toBe('10917.03')
  })
  it('IBJA form ₹1,41,000 per 10 g of 999 → ₹14,114.11 (not 14,100)', () => {
    const b = ok(confirmed('ibja-rate'))
    expect(b.rate.status === 'ok' && b.rate.paise).toBe('14114.11')
  })
  it('mixed purities: each piece uses its own purity against the same pure-gold rate', () => {
    const b = ok(confirmAll(golden()))
    expect(b.old.map((l) => (l.fineValue.status === 'ok' ? l.fineValue.rupees : null))).toEqual(['352359', '129156'])
  })
  it('cost C equals R·G_old + cash − R·G_new exactly (spec P2.6), so nothing is counted twice', () => {
    for (const c of all.filter((x) => x.id.startsWith('random-')).slice(0, 150)) {
      const b = ok(confirmAll(buildCase(c).doc))
      if (b.cost.total.status !== 'ok' || b.rate.status !== 'ok' || b.fine.old.status !== 'ok' || b.fine.new.status !== 'ok' || b.totals.cash.status !== 'ok') continue
      // only cases where new gold is valued at the reference rate and no charges sit outside the bill
      const R = Number(b.rate.paise)
      const lhs = Number(b.cost.total.paise)
      const rhs = R * Number(b.fine.old.exact) + Number(b.totals.cash.paise) - R * Number(b.fine.new.exact)
      expect(Math.abs(lhs - rhs), c.id).toBeLessThan(1)
    }
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-07 confirmed zero, missing, unknown, unconfirmed and invalid stay distinct', () => {
  it('confirmed zero deduction, zero GST: available and exactly zero', () => {
    const c = { ...named('golden'), old: named('golden').old.map((q) => ({ ...q, pct: '0' })), gst: { kind: 'pct' as const, pct: '0' } }
    const b = ok(confirmAll(buildCase(c).doc))
    expect([rs(b.cost.deductions), rs(b.gst)]).toEqual(['0', '0'])
    expect(b.availability.state).toBe('AVAILABLE')
  })
  it('unknown GST amount: unavailable with a reason, not 0', () => {
    expect(ok(confirmed('missing-gst')).gst).toEqual({ status: 'unavailable', reasons: ['gst_amount_unknown'] })
  })
  it('missing rate, missing quote: not_ready; unconfirmed: unconfirmed; malformed: invalid', () => {
    expect(computeBreakdown(newExchangeDoc({ now: () => NOW })).status).toBe('not_ready')
    expect(computeBreakdown(golden()).status).toBe('unconfirmed')
    expect(computeBreakdown({}).status).toBe('invalid')
  })
  it('independent values stay available when another part is missing', () => {
    const b = ok(confirmed('missing-gst'))
    expect(rs(b.totals.credit)).toBe('471885')
    expect(b.fine.old.status).toBe('ok')
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-12 scenario isolation', () => {
  const deepFreeze = <T,>(o: T): T => {
    Object.freeze(o)
    for (const v of Object.values(o as object)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v)
    return o
  }
  it('never modifies the exchange (frozen input), repeated many times', () => {
    const d = deepFreeze(confirmAll(golden()))
    const before = JSON.stringify(d)
    for (const ppt of ['875', '900', '916', '750', '833', '999.9']) purityScenario(d, d.pieces[0]!.id, ppt, 'hypothetical')
    expect(JSON.stringify(d)).toBe(before)
    expect(rs(ok(d).totals.cash)).toBe('124093')
  })
  it('result does not alias the document', () => {
    const d = confirmAll(golden())
    const r = purityScenario(d, d.pieces[0]!.id, '875', 'hypothetical')
    if (r.status !== 'ok') throw new Error()
    ;(r as { fromPpt: string }).fromPpt = '1'
    expect(d.pieces[0]!.evidence[0]!.finenessPpt).toBe('833')
  })
  it('only runs on a confirmed exchange; scenario values never become confirmed', () => {
    const d = golden()
    expect(purityScenario(d, d.pieces[0]!.id, '875', 'hypothetical')).toEqual({ status: 'not_applicable', reason: 'unconfirmed' })
    const c = confirmAll(d)
    purityScenario(c, c.pieces[0]!.id, '875', 'hypothetical')
    expect(confirmationState(c).fields.every((f) => f.value !== '875|shop_declared')).toBe(true)
  })
  it('per-gram offer: sensitivity 0; % deduction: sensitivity = −exposure × (1 − d%)', () => {
    const { doc, ids } = buildCase(named('as-is-rate'))
    const d = confirmAll(doc)
    const a = purityScenario(d, ids.get('bangles')!, '916', 'hypothetical')
    const b = purityScenario(d, ids.get('chain')!, '833', 'hypothetical')
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error()
    expect(rs(a.quoteSensitivity)).toBe('0')
    // chain 10 g × 14100 × (833 − 916)/1000 = −11,703; × 0.98 → cash +11,468.94
    expect(b.referenceExposure.status === 'ok' && b.referenceExposure.paise).toBe('-11703.00')
    expect(b.quoteSensitivity.status === 'ok' && b.quoteSensitivity.paise).toBe('11468.94')
  })
  it('refuses unlabelled or invalid scenarios', () => {
    const d = confirmAll(golden())
    const id = d.pieces[0]!.id
    for (const bad of ['0', '1001', '87.55', 'abc', '', '1e3']) expect(purityScenario(d, id, bad, 'hypothetical').status).toBe('not_applicable')
    expect(purityScenario(d, id, '833', 'hypothetical')).toEqual({ status: 'not_applicable', reason: 'same_purity' })
    expect(purityScenario(d, d.pieces[2]!.id, '875', 'hypothetical')).toEqual({ status: 'not_applicable', reason: 'not_an_old_piece' })
    expect(purityScenario(d, id, '875', 'conflicting_record')).toEqual({ status: 'not_applicable', reason: 'not_a_recorded_value' })
  })
  it('conflicting records: only the other recorded value can be tried, labelled as such', () => {
    const { doc, ids } = buildCase(named('conflicting-purity'))
    const d = confirmAll(doc)
    expect(purityScenario(d, ids.get('chain')!, '875', 'hypothetical')).toEqual({ status: 'not_applicable', reason: 'no_current_purity' })
    const r = purityScenario(d, ids.get('chain')!, '875', 'conflicting_record')
    expect(r.status === 'ok' && r.provenance).toBe('conflicting_record')
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-13 who pays whom agrees everywhere', () => {
  const cash = (id: string) => {
    const d = confirmed(id)
    const b = ok(d)
    const en = explain(b, d, 'en').lines.find((l) => l.id.startsWith('cash'))!
    const hi = explain(b, d, 'hi').lines.find((l) => l.id.startsWith('cash'))!
    return { rupees: rs(b.totals.cash), en: en.id, hi: hi.id, speech: en.speech }
  }
  it.each([
    ['golden', '124093', 'cash_pay'],
    ['refund', '-1116734', 'cash_receive'],
    ['settle-zero', '0', 'cash_zero'],
    ['settle-plus-40p', '0', 'cash_zero'],
    ['settle-minus-30p', '0', 'cash_zero'],
    ['settle-plus-50p', '1', 'cash_pay'],
    ['settle-minus-50p', '-1', 'cash_receive'],
  ])('%s: ₹%s → %s in Hindi and English (never "pay ₹0")', (id, rupees, tpl) => {
    const c = cash(id)
    expect(c.rupees).toBe(rupees)
    expect(c.en).toBe(tpl)
    expect(c.hi).toBe(tpl)
    expect(c.speech).not.toMatch(/₹|\d/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-17 language never changes the numbers', () => {
  const nums = (s: string) => (s.match(/₹[\d,]*\d/g) ?? []).join(' ')
  it('every rupee figure is the same in Hindi and English, line by line', () => {
    for (const c of all) {
      const d = confirmAll(buildCase(c).doc)
      const b = ok(d)
      const en = explain(b, d, 'en')
      const hi = explain(b, d, 'hi')
      expect(hi.lines.map((l) => l.id), c.id).toEqual(en.lines.map((l) => l.id))
      hi.lines.forEach((l, i) => expect(nums(l.text), `${c.id} ${l.id}`).toBe(nums(en.lines[i]!.text)))
      expect(hi.questions.map((q) => q.id)).toEqual(en.questions.map((q) => q.id))
    }
  })
})

// ---------------------------------------------------------------------------------------------
describe('A-10 B parser, checked against the engine’s needs (no change to B)', () => {
  const p = (raw: string, unit: 'rupees' | 'grams' | 'pct' | 'ppt' = 'rupees', maxDecimals = 2) => parseUserNumber(raw, { unit, maxDecimals })
  const val = (raw: string, unit?: 'rupees' | 'grams' | 'pct' | 'ppt', dp?: number) => {
    const r = p(raw, unit, dp)
    return r.ok ? r.value : 'REFUSED'
  }
  it('never loses precision: output is a decimal string, never a JS number', () => {
    expect(val('12345678901234567890.12')).toBe('12345678901234567890.12')
    expect(val('9007199254740993')).toBe('9007199254740993') // 2^53 + 1, not representable as a JS number
    expect(val('0.10', 'rupees')).toBe('0.10')
  })
  it('Indian and Western grouping give the same digits, so no ambiguity in value', () => {
    expect(val('1,41,000')).toBe('141000')
    expect(val('141,000')).toBe('141000')
    expect(val('1,4,1000')).toBe('REFUSED')
  })
  it('Devanagari and mixed digits are read as the same digits', () => {
    expect(val('१,४१,०००')).toBe('141000')
    expect(val('१4१000')).toBe('141000') // accepted by B; A's superseded parser refused mixed scripts
  })
  it.each(['1e5', 'NaN', 'Infinity', '1​5', '１５', '১৫', '1.2.3', '', '10,5'])('refuses %j', (raw) => {
    expect(val(raw)).toBe('REFUSED')
  })
  it('unit symbols only where they belong; too many decimals refused, never rounded', () => {
    expect(val('₹500', 'rupees')).toBe('500')
    expect(val('₹500', 'grams', 3)).toBe('REFUSED')
    expect(val('12%', 'pct')).toBe('12')
    expect(val('18.4505', 'grams', 3)).toBe('REFUSED')
  })
  it('karat is never silently converted (TEST-03)', () => {
    const r = parseUserNumber('22K', { unit: 'ppt', maxDecimals: 1, fineness: true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.suggestion).toBe('916')
  })
})

// ---------------------------------------------------------------------------------------------
describe('REQ-04 basis label for every kind of purity record (added after mutation M17 survived)', () => {
  it.each([
    [['shop_declared'], 'shop_declared'],
    [['huid_record'], 'historical_record'],
    [['old_hallmark'], 'historical_record'],
    [['invoice'], 'historical_record'],
    [['lab_report'], 'external_measurement'],
    [['family_statement'], 'family_statement'],
    [['shop_declared', 'lab_report'], 'external_measurement'],
  ] as const)('%j → %s', (kinds, basis) => {
    const d = golden()
    const p0 = d.pieces[0]!
    const e0 = p0.evidence[0]!
    const piece = { ...p0, evidence: kinds.map((k, i) => ({ ...e0, id: i ? ulid() : e0.id, kind: k })) }
    const doc = confirmAll(run(d, [{ type: 'updatePiece', piece }]))
    expect(ok(doc).basisByPiece[0]!.basis).toBe(basis)
  })
  it('conflicting and unknown', () => {
    expect(ok(confirmed('conflicting-purity')).basisByPiece.find((x) => x.basis === 'conflicting')).toBeTruthy()
    expect(ok(confirmed('no-purity')).basisByPiece.find((x) => x.basis === 'unknown')).toBeTruthy()
  })
})
