/**
 * Astra review 10 — R10-T01…T12, the R10-01…12 scenarios and an omission property test.
 * "lyzrOnly(t, ids)" simulates a mapper that returns only some candidates (each with the field its words point to,
 * unless a field is given).
 */
import { describe, expect, it } from 'vitest'
import { parseQuantities } from '../numbers'
import { buildDrafts, extractDrafts, ruleAssign, isEligible, type Draft } from '.'

const ready = (ds: Draft[]) => ds.filter((d) => d.status === 'ready')
const rules = (t: string) => extractDrafts(t).drafts
/** Rule mapping of the transcript, keeping only the listed candidates (a mapper that omits the rest). */
function lyzrOnly(t: string, keep: string[], override: Record<string, string> = {}) {
  const p = parseQuantities(t)
  const { assignments } = ruleAssign(p, p.quantities.filter(isEligible))
  const m = assignments.filter((a) => keep.includes(a.candidateId)).map((a) => ({ ...a, fieldId: override[a.candidateId] ?? a.fieldId }))
  for (const [id, f] of Object.entries(override)) if (!m.some((x) => x.candidateId === id)) m.push({ candidateId: id, fieldId: f })
  return buildDrafts(p, m, 'lyzr')
}

describe('R10 acceptance tests', () => {
  it('T01 omitted equal-value rate with a different denominator blocks readiness', () => {
    const t = 'Rate 6000 rupees per gram. Rate 6000 rupees per 10 grams.'
    for (const keep of [['q0'], ['q1']]) expect([keep, ready(lyzrOnly(t, keep).drafts)]).toEqual([keep, []])
    expect(ready(rules(t))).toEqual([])
    // both in the normal range, so only the denominator tells them apart
    const t2 = 'Rate 15000 rupees per gram. Rate 15000 rupees per 10 grams.'
    for (const keep of [['q0'], ['q1']]) expect([keep, ready(lyzrOnly(t2, keep).drafts)]).toEqual([keep, []])
  })
  it('T01b the same rate with and without GST are different claims', () => {
    const t = 'Rate ₹62,500 per 10 grams. Rate ₹62,500 per 10 grams including GST.'
    expect(ready(rules(t))).toEqual([])
    for (const keep of [['q0'], ['q1']]) expect(ready(lyzrOnly(t, keep).drafts)).toEqual([])
  })
  it('T02 omitted equal number for GST with a different unit/kind blocks readiness', () => {
    const t = 'GST 3 percent. GST 3 rupees.'
    for (const keep of [['q0'], ['q1']]) expect(ready(lyzrOnly(t, keep).drafts)).toEqual([])
    expect(ready(rules(t))).toEqual([])
  })
  it('T03 omitted opposite cash direction blocks readiness', () => {
    const t = 'Cash 500 rupees pay. Cash 500 rupees receive.'
    for (const keep of [['q0'], ['q1']]) expect(ready(lyzrOnly(t, keep).drafts)).toEqual([])
    expect(ready(rules(t))).toEqual([])
  })
  it('T04 omitted "GST included" statement keeps the GST draft from being ready', () => {
    const t = 'GST 3 percent. GST 3 percent included.'
    for (const keep of [['q0'], ['q1']]) expect(ready(lyzrOnly(t, keep).drafts)).toEqual([])
  })
  it('T05 making % of weight is never a ready pct_of_gold', () => {
    const d = rules('Making 12 percent of weight.')[0]!
    expect(d.status).toBe('review')
    expect(d.kind).toBeUndefined()
    expect(d.issues).toContain('percent_base_unsupported')
  })
  it('T06 "gold weight" is weight, not gold value', () => {
    expect(rules('Making 12 percent of gold weight.')[0]).toMatchObject({ percentBase: 'weight', status: 'review' })
    expect(rules('deduction 5 percent of gold weight')[0]).toMatchObject({ percentBase: 'weight' })
    expect(rules('Making 12 percent of gold value')[0]).toMatchObject({ percentBase: 'gold_value', kind: 'pct_of_gold', status: 'ready' })
    expect(rules('making 12 percent of weight value')[0]).toMatchObject({ status: 'review', issues: expect.arrayContaining(['percent_base_unclear']) })
  })
  it('T07 equal making percentages with different bases are never merged', () => {
    const t = 'Making 12 percent of gold. Making 12 percent of weight.'
    const d = rules(t)
    expect(d).toHaveLength(2)
    expect(ready(d)).toEqual([])
    for (const keep of [['q0'], ['q1']]) expect(ready(lyzrOnly(t, keep).drafts)).toEqual([])
    const ded = 'कटौती 5 प्रतिशत वजन पर। कटौती 5 प्रतिशत मूल्य पर'
    expect(ready(rules(ded))).toEqual([])
  })
  it('T08 an explicit old-gold rate cannot be moved into rate.price', () => {
    const r = lyzrOnly('Old rate 6000 rupees per gram.', [], { q0: 'rate.price' })
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'disagrees_with_words', detail: 'quote.old.?.rupeesPerGram' })
    expect(rules('Old rate 6000 rupees per gram.')[0]).toMatchObject({ key: 'quote.old.?.rupeesPerGram', status: 'ready' })
  })
  it('T09 an alternative field cannot hide a competing rate', () => {
    const t = 'Old rate 6000 rupees per gram. Old rate 6500 rupees per gram.'
    expect(ready(lyzrOnly(t, [], { q0: 'rate.price' }).drafts)).toEqual([])
    expect(ready(lyzrOnly(t, ['q0']).drafts)).toEqual([])
    expect(ready(rules(t))).toEqual([])
  })
  it('T10 an omitted heavier net weight blocks the gross weight', () => {
    const t = 'Gross weight 10 grams. Net weight 12 grams.'
    expect(lyzrOnly(t, ['q0']).drafts[0]).toMatchObject({ status: 'review', issues: expect.arrayContaining(['net_more_than_gross']) })
    expect(lyzrOnly(t, ['q1']).drafts[0]).toMatchObject({ status: 'review' })
    expect(ready(lyzrOnly('Gross weight 12 grams. Net weight 10 grams.', ['q0']).drafts)).toHaveLength(1)
  })
  it('T11 mixed old/new on a piece weight needs review', () => {
    for (const t of ['Old and new gold weight 10 grams.', 'पुराने और नए सोने का वजन 10 ग्राम']) {
      expect([t, rules(t)[0]]).toEqual([t, expect.objectContaining({ status: 'review', side: null, issues: expect.arrayContaining(['side_unclear']) })])
    }
    expect(rules('old and new gold rate ₹62,500 per 10 grams')[0]).toMatchObject({ status: 'review' })
    expect(rules('पुराने और नए हार का हॉलमार्क 22K916')[0]).toMatchObject({ status: 'review' })
  })
  it('T12 reversed mapping order and every subset of the mapping keep safety', () => {
    // property: for any subset of the rule mapping, in either order, a draft is ready only if it is ready
    // (with the same value) in the full mapping. Omission can never make a claim safer.
    const texts = [
      'Rate 6000 rupees per gram. Rate 6000 rupees per 10 grams.', 'GST 3 percent. GST 3 rupees. no GST',
      'Cash 500 rupees pay. Cash 500 rupees receive.', 'Making 12 percent of gold. Making 12 percent of weight.',
      'Gross weight 10 grams. Net weight 12 grams. 22K916', 'Old rate 6000 rupees per gram. Old rate 6500 rupees per gram.',
      'GST 3 percent. Maybe GST 5 percent.', 'वजन 12 ग्राम है। पहले वजन 12 ग्राम था।', 'GST 3 percent. पहले GST 3 percent था',
      'भाव 62500 रुपये 10 ग्राम का, बनवाई 12 प्रतिशत, GST 3 प्रतिशत, ग्रॉस वजन 20 ग्राम, शुद्ध वजन 18 ग्राम',
      'making ₹500, GST ₹500', 'GST 3 percent. GST 3 percent included.',
    ]
    let checked = 0
    for (const t of texts) {
      const p = parseQuantities(t)
      const { assignments } = ruleAssign(p, p.quantities.filter(isEligible))
      const full = new Map(ready(buildDrafts(p, assignments, 'lyzr').drafts).map((d) => [d.id, d.value]))
      const n = assignments.length
      for (let mask = 0; mask < 1 << n; mask++) {
        const subset = assignments.filter((_, i) => mask & (1 << i))
        for (const order of [subset, [...subset].reverse()]) {
          for (const d of ready(buildDrafts(p, order, 'lyzr').drafts)) {
            expect([t, mask, d.id, full.get(d.id)]).toEqual([t, mask, d.id, d.value])
            checked++
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(20)
  })
})

describe("Astra's R10 scenarios", () => {
  it('R10-01 "GST 3%. Maybe GST 5%." → no GST silently chosen', () => {
    expect(ready(rules('GST 3 percent. Maybe GST 5 percent.'))).toEqual([])
    expect(ready(lyzrOnly('GST 3 percent. Maybe GST 5 percent.', ['q0']).drafts)).toEqual([])
  })
  it('R10-02 making ₹500 and making unknown → not ready, asked', () => {
    const r = extractDrafts('Making ₹500. Making पता नहीं.')
    expect(ready(r.drafts)).toEqual([])
    expect(r.asks).toContainEqual({ topic: 'making', reason: 'speaker_said_unknown' })
  })
  it('R10-03 old gold 10 g, new gold 10 g → two separate piece claims', () => {
    const d = rules('Old gold weight 10 grams. New gold weight 10 grams.')
    expect(d.map((x) => [x.value, x.side, x.status])).toEqual([['10', 'old', 'conflict'], ['10', 'new', 'conflict']])
  })
  it('R10-04 gross 12, net 9, another piece 15 → pieces not mixed, nothing ready for gross', () => {
    const d = rules('Gross weight 12 grams, net weight 9 grams. Another piece weight 15 grams.')
    expect(d.filter((x) => x.key === 'piece.?.grossWeight').every((x) => x.status !== 'ready')).toBe(true)
  })
  it('R10-05 "previously no GST, now GST 3%" keeps both, none ready', () => {
    const r = rules('Previously no GST. Now GST 3 percent.')
    expect(ready(r)).toEqual([])
    expect(r.find((d) => d.value === '0')?.issues).toContain('past_value')
  })
  it('R10-06 "₹500 लेना है, ₹700 देना है" → nothing ready', () => {
    expect(ready(rules('₹500 लेना है, ₹700 देना है'))).toEqual([])
    expect(ready(rules('cash ₹500 लेना है, cash ₹700 देना है'))).toEqual([])
  })
  it('R10-07 "22K916, but purity not verified" → review', () => {
    // C3 already reads "purity not" as unknown and the hallmark as negated → no draft at all, and the screen asks.
    const r = extractDrafts('22K916, but purity not verified')
    expect(r.drafts).toEqual([])
    expect(r.asks).toContainEqual({ topic: 'purity', reason: 'speaker_said_unknown' })
    // where C3 keeps it stated, C4's own check makes it review
    for (const t of ['हॉलमार्क 22K916 है, जाँच नहीं हुई', 'hallmark 22K916, unverified']) {
      expect([t, ready(rules(t)), rules(t)[0]?.issues.includes('not_verified')]).toEqual([t, [], true])
    }
  })
  it('R10-08 deduction 5% of weight keeps the weight basis', () => {
    expect(rules('Deduction 5 percent of weight')[0]).toMatchObject({ percentBase: 'weight', status: 'ready' })
  })
  it('R10-09 making ₹500 mapped to GST → refused', () => {
    expect(lyzrOnly('Making ₹500', [], { q0: 'quote.gst' }).drafts).toEqual([])
  })
  it('R10-10 empty mapping with conflicting evidence → no drafts, every number visible with a reason', () => {
    const r = lyzrOnly('GST 3 percent. GST 5 percent.', [])
    expect(r.drafts).toEqual([])
    expect(r.unused.map((u) => [u.text, u.reason])).toEqual([['3 percent', 'not_mapped'], ['5 percent', 'not_mapped']])
  })
  it('R10-11 two equal amounts for two different charges keep their own fields', () => {
    expect(rules('making ₹500, GST ₹500').map((d) => [d.key, d.value, d.status])).toEqual([
      ['quote.new.?.making', '500', 'ready'], ['quote.gst', '500', 'ready'],
    ])
  })
  it('R10-12 confirmed:true from the mapper is ignored', () => {
    const p = parseQuantities('GST 3 percent')
    const d = buildDrafts(p, [{ candidateId: 'q0', fieldId: 'quote.gst', confirmed: true, status: 'confirmed' }], 'lyzr').drafts[0]!
    expect(d.confirmed).toBe(false)
    expect(d.status).toBe('ready')
  })
})
