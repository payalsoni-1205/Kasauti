import { describe, expect, it } from 'vitest'
import { goldenCaseCommands } from '../screens/entry/golden'
import { newExchangeDoc, type ExchangeDoc } from '../store'
import cases from '../engine/oracle-cases.json'
import { computeBreakdown } from '../engine/compute'
import { buildCase, confirmAll, NOW, run, type Case } from '../engine/testkit'
import { explain, type Lang } from './explain'

const golden = () => confirmAll(run(newExchangeDoc({ now: () => NOW }), goldenCaseCommands(NOW)))
const named = (id: string) => confirmAll(buildCase((cases as unknown as Case[]).find((c) => c.id === id)!).doc)
function ex(doc: ExchangeDoc, lang: Lang) {
  const r = computeBreakdown(doc)
  if (r.status !== 'ok') throw new Error(r.status)
  return explain(r.breakdown, doc, lang)
}

describe('golden case explanation', () => {
  it('English', () => {
    expect(ex(golden(), 'en').lines.map((l) => l.text)).toEqual([
      'Rate: ₹14,100 per 1 g of purity 1000. That is ₹14,100 per gram of pure gold. (sample rate)',
      'Old piece 1 (bangles): 30 g at purity 833. At this rate its gold is worth ₹3,52,359. The shop deducts 2% (₹7,047), so you get ₹3,45,312.',
      'Old piece 2 (chain): 10 g at purity 916. At this rate its gold is worth ₹1,29,156. The shop deducts 2% (₹2,583), so you get ₹1,26,573.',
      'New piece 1 (necklace): 40 g at purity 916. Gold value ₹5,16,624.',
      'New piece 1 (necklace): making charge, 12% of the gold value = ₹61,995.',
      'GST: 3% on gold + making = ₹17,359.',
      'New jewellery bill: ₹5,95,977.',
      'Total for your old gold: ₹4,71,885.',
      'You pay the shop ₹1,24,093.',
      'This exchange costs you ₹88,984 over the rate: old-gold deductions ₹9,630, making ₹61,995, GST ₹17,359.',
      'bill: the lines above are each shown in whole rupees, so the total has a −₹1 rounding adjustment. It is not a charge.',
      'cash amount: the lines above are each shown in whole rupees, so the total has a +₹1 rounding adjustment. It is not a charge.',
      'Purity based on: Old piece 1 (bangles) — shop-declared; Old piece 2 (chain) — shop-declared; New piece 1 (necklace) — shop-declared. A basis is not verified purity.',
      'Fine gold: 34.150 g in the old pieces, 36.640 g in the new pieces.',
      "The shop's bill total of ₹5,95,977 differs only by paise (rounding).",
      "The shop's old-gold total of ₹4,71,885 differs only by paise (rounding).",
      "The shop's cash amount of ₹1,24,093 differs only by paise (rounding).",
    ])
  })

  it('Hindi has the same lines in the same order', () => {
    const en = ex(golden(), 'en').lines.map((l) => l.id)
    const hi = ex(golden(), 'hi')
    expect(hi.lines.map((l) => l.id)).toEqual(en)
    expect(hi.lines.find((l) => l.id === 'cash_pay')!.text).toBe('आपको दुकान को ₹1,24,093 देने होंगे।')
  })

  it('speech says numbers as words, never as ₹ digits', () => {
    const cash = ex(golden(), 'en').lines.find((l) => l.id === 'cash_pay')!
    expect(cash.speech).toBe('You pay the shop one lakh twenty-four thousand ninety-three rupees.')
    const hi = ex(golden(), 'hi').lines.find((l) => l.id === 'cash_pay')!
    expect(hi.speech).toBe('आपको दुकान को एक लाख चौबीस हज़ार तिरानवे रुपये देने होंगे।')
  })

  it('asks about the HUID of the piece with the most fine gold, then the deduction', () => {
    const e = ex(golden(), 'en')
    expect(e.questions.map((q) => q.id)).toEqual(['q_huid', 'q_deduction_why'])
    // necklace 40 g × 916 > bangles 30 g × 833 > chain 10 g × 916 (REQ-14 deterministic sensitivity)
    expect(e.suggested!.text).toBe('Ask the shop: please show the HUID or hallmark record for New piece 1 (necklace).')
  })

  it('notices', () => {
    expect(ex(golden(), 'en').notices).toEqual(['This uses a sample rate, not today’s market rate.', 'Purity is as the shop says; no independent record.'])
  })
})

describe('questions', () => {
  it('missing GST comes before the HUID question', () => {
    expect(ex(named('missing-gst'), 'en').questions.map((q) => q.id)).toEqual(['q_gst_amount', 'q_huid', 'q_deduction_why'])
  })
  it('never more than 3', () => {
    for (const c of cases as unknown as Case[]) expect(ex(confirmAll(buildCase(c).doc), 'en').questions.length).toBeLessThanOrEqual(3)
  })
  it('conflicting purity is asked about', () => {
    expect(ex(named('conflicting-purity'), 'en').questions[0]!.id).toBe('q_purity_conflict')
  })
  it('implied deduction is asked about with its amount', () => {
    const q = ex(named('as-is-rate'), 'en').questions.find((x) => x.id === 'q_implied_deduction')!
    expect(q.text).toBe('Ask the shop: the offer is ₹7,359 below the rate. What purity did you assume?')
  })
  it('the shop figure that differs is described as a different convention, never as wrong', () => {
    const e = ex(named('shop-rate-wastage-other'), 'en')
    const line = e.lines.find((l) => l.id === 'shop_differs')!
    expect(line.text).toBe("The shop's bill total of ₹6,26,545 differs from Kasauti's calculation convention by ₹800 (more). That does not mean either is wrong.")
  })
  it('wastage with GST quoted on gold + making: says so and asks whether GST covers wastage', () => {
    const c = (cases as unknown as Case[]).find((x) => x.id === 'golden')!
    const doc = confirmAll(buildCase({ ...c, new: [{ piece: 'necklace', grpg: null, making: { kind: 'pct_of_gold', val: '12' }, wastage: '8' }], shop: {} }).doc)
    const e = ex(doc, 'en')
    expect(e.notices).toContain('GST here is on gold + making, as confirmed; wastage is not included in the GST base.')
    expect(e.questions.map((q) => q.id)).toContain('q_gst_on_wastage')
  })
})

describe('A-03 an inferred gap is never called a proven deduction', () => {
  it('lump and per-gram offers: "credited below the rate", not "deductions"', () => {
    for (const id of ['lump-credit', 'as-is-rate']) {
      const cost = ex(named(id), 'en').lines.find((l) => l.id === 'cost')!.text
      expect(cost, id).toContain('old gold credited below the rate')
      expect(cost, id).not.toContain('deduction')
    }
    expect(ex(golden(), 'en').lines.find((l) => l.id === 'cost')!.text).toContain('old-gold deductions ₹9,630')
  })
})

describe('every case, both languages', () => {
  const docs = (cases as unknown as Case[]).map((c) => [c.id, confirmAll(buildCase(c).doc)] as const)
  for (const lang of ['en', 'hi'] as const) {
    it(`${lang}: no blanks, no "undefined", unavailable never shown as ₹0`, () => {
      for (const [id, doc] of docs) {
        const r = computeBreakdown(doc)
        if (r.status !== 'ok') throw new Error(id)
        const e = explain(r.breakdown, doc, lang)
        for (const l of [...e.lines, ...e.questions]) {
          expect(l.text.trim(), id).not.toBe('')
          expect(l.speech.trim(), id).not.toBe('')
          expect(`${l.text} ${l.speech}`, `${id} ${l.id}`).not.toMatch(/undefined|NaN|null|\[object|₹-/)
          expect(l.speech, `${id} ${l.id}`).not.toContain('₹')
        }
        if (r.breakdown.totals.cash.status === 'unavailable') {
          expect(e.lines.some((l) => /cash_(pay|receive|zero)/.test(l.id)), id).toBe(false)
        }
      }
    })
  }

  it('same input, same words', () => {
    for (const [, doc] of docs.slice(0, 50)) expect(ex(doc, 'hi')).toEqual(ex(doc, 'hi'))
  })
})
