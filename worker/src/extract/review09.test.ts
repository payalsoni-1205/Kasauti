/**
 * Astra review 09 — C41-T01…T15, domain risks D01–D10, semantic mapping fuzz.
 * Expected fields, sides, statuses and values are written here by hand, independent of the mapper.
 */
import { describe, expect, it } from 'vitest'
import { parseQuantities } from '../numbers'
import { buildDrafts, extractDrafts, FIELD_KEYS, type Draft } from '.'

const lyzr = (t: string, mappings: { candidateId: string; fieldId: string }[]) => buildDrafts(parseQuantities(t), mappings, 'lyzr').drafts
const ready = (ds: Draft[]) => ds.filter((d) => d.status === 'ready')
const rules = (t: string) => extractDrafts(t).drafts

describe('C41 acceptance tests', () => {
  it('T01 Lyzr omits the competing GST value → GST is not ready', () => {
    const d = lyzr('GST 3 percent. GST 5 percent.', [{ candidateId: 'q0', fieldId: 'quote.gst' }])
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ value: '3', status: 'conflict', issues: expect.arrayContaining(['competing_values']) })
  })

  it('T02 topic-less percentage mapped by Lyzr → never ready', () => {
    for (const [t, k] of [['आज 5 प्रतिशत', 'quote.gst'], ['10 प्रतिशत', 'quote.old.?.deductionPct'], ['12 percent', 'quote.new.?.making'], ['8 प्रतिशत', 'quote.new.?.wastagePct']] as const) {
      const d = lyzr(t, [{ candidateId: 'q0', fieldId: k }])
      expect([t, ready(d)]).toEqual([t, []])
    }
  })

  it('T03 standalone rupees mapped into cash / making / GST / total → never ready', () => {
    for (const k of ['quote.shop.cash', 'quote.new.?.making', 'quote.gst', 'quote.shop.billTotal', 'quote.shop.credit']) {
      expect([k, ready(lyzr('₹500', [{ candidateId: 'q0', fieldId: k }]))]).toEqual([k, []])
    }
  })

  it('T04 equal weights of an old and a new piece stay two statements, none prefilled', () => {
    for (const ds of [rules('पुराने हार का वजन 10 ग्राम। नए हार का वजन 10 ग्राम।'),
      lyzr('पुराने हार का वजन 10 ग्राम। नए हार का वजन 10 ग्राम।', [{ candidateId: 'q0', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q1', fieldId: 'piece.?.grossWeight' }])]) {
      expect(ds.map((d) => [d.value, d.side])).toEqual([['10', 'old'], ['10', 'new']])
      expect(ready(ds)).toEqual([])
    }
  })

  it('T05 current + past repeated value: same safety result in either order', () => {
    const a = rules('वजन 12 ग्राम है। पहले वजन 12 ग्राम था।')
    const b = rules('पहले वजन 12 ग्राम था। अभी वजन 12 ग्राम है।')
    for (const ds of [a, b]) {
      expect(ready(ds)).toEqual([])
      expect(ds.some((d) => d.issues.includes('past_value'))).toBe(true)
    }
    const sig = (ds: Draft[]) => ds.map((d) => [d.status, [...d.issues].sort()]).sort()
    expect(sig(a)).toEqual(sig(b))
  })

  it('T06 historical "no charge" is not prefilled', () => {
    for (const t of ['पहले कोई making charge नहीं था', 'Last year there was no GST', 'earlier there was no making charge']) {
      expect([t, ready(rules(t))]).toEqual([t, []])
    }
  })

  it('T07 zero with a contradicting side is refused', () => {
    expect(ready(rules('नए सोने पर कोई कटौती नहीं'))).toEqual([])
    expect(ready(rules('Old gold making charge was free'))).toEqual([])
    // a plain zero still works
    expect(ready(rules('कोई कटौती नहीं')).map((d) => [d.key, d.value])).toEqual([['quote.old.?.deductionPct', '0']])
  })

  it('T08 net weight said after the number', () => {
    for (const t of ['9 ग्राम नेट वेट', '9 grams is the net weight', 'वजन 9 ग्राम नेट है', '9 gram net']) {
      expect([t, rules(t).map((d) => [d.key, d.value, d.status])]).toEqual([t, [['piece.?.netWeight', '9', 'ready']]])
    }
  })

  it('T09 gross weight said after the number', () => {
    for (const t of ['12 ग्राम ग्रॉस वेट', '12 grams gross weight', 'वजन 12 ग्राम ग्रॉस है']) {
      const d = rules(t)
      expect([t, d.map((x) => [x.key, x.status])]).toEqual([t, [['piece.?.grossWeight', 'ready']]])
      expect(d[0]!.issues).not.toContain('gross_assumed')
    }
  })

  it('T10 conflicting net/gross markers → clarification, not ready', () => {
    expect(ready(rules('ग्रॉस वजन 9 ग्राम नेट'))).toEqual([])
    expect(ready(lyzr('net 9 grams gross', [{ candidateId: 'q0', fieldId: 'piece.?.netWeight' }]))).toEqual([])
    // markers belonging to the next value do not leak back
    expect(rules('ग्रॉस वजन 12 ग्राम, नेट वजन 9 ग्राम').map((d) => [d.key, d.value, d.status])).toEqual([
      ['piece.?.grossWeight', '12', 'ready'], ['piece.?.netWeight', '9', 'ready'],
    ])
    expect(rules('12 ग्राम, net weight 9 grams').map((d) => d.key)).toEqual(['piece.?.grossWeight', 'piece.?.netWeight'])
  })

  it('T11 conflicting old/new markers → clarification, not ready', () => {
    expect(ready(rules('पुराने और नए हार की कटौती 5 प्रतिशत'))).toEqual([])
    expect(ready(lyzr('old and new gold deduction 5 percent', [{ candidateId: 'q0', fieldId: 'quote.old.?.deductionPct' }]))).toEqual([])
  })

  it('T12 unreadable compound rate basis blocks every rate draft', () => {
    expect(rules('भाव 62500 रुपये प्रति 10-12 ग्राम')).toEqual([])
    const t = 'भाव 62500 रुपये 10 ग्राम का। rate ₹63,000 per 10-12 grams'
    expect(ready(rules(t))).toEqual([])
    expect(ready(lyzr(t, [{ candidateId: 'q0', fieldId: 'rate.price' }]))).toEqual([])
  })

  it('T13 an ineligible or unreadable value the mapper skipped still blocks its field', () => {
    expect(ready(lyzr('GST 3 percent. GST 5 या 6 percent', [{ candidateId: 'q0', fieldId: 'quote.gst' }]))).toEqual([])
    expect(ready(lyzr('GST 3 percent. GST 3.5.1 percent', [{ candidateId: 'q0', fieldId: 'quote.gst' }]))).toEqual([])
    expect(ready(lyzr('वजन 12 ग्राम. वजन लगभग 15 ग्राम', [{ candidateId: 'q0', fieldId: 'piece.?.grossWeight' }]))).toEqual([])
  })

  it('T14 "purity not known" cannot be hidden by selective mapping', () => {
    const t = 'शुद्धता पता नहीं। हॉलमार्क 22K916'
    expect(ready(lyzr(t, [{ candidateId: 'q1', fieldId: 'piece.?.evidence.?.fineness' }]))).toEqual([])
    expect(extractDrafts(t).asks).toContainEqual({ topic: 'purity', reason: 'speaker_said_unknown' })
  })

  it('T15 hostile random mappings: values preserved, unconfirmed, and ready only with positive field evidence', () => {
    let s = 7
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32)
    const texts = ['वजन 12 ग्राम, बनवाई 12 प्रतिशत, GST 3 percent', 'आज 5 प्रतिशत और ₹500', 'भाव 62500 रुपये 10 ग्राम का है. cash ₹5000 मिलेंगे',
      'पुराने हार की कटौती 5 प्रतिशत, नए हार की बनवाई 600 रुपये प्रति ग्राम', 'हॉलमार्क 22K916, शुद्ध वजन 9 ग्राम', 'bill total ₹1,20,000. 3 percent']
    for (const t of texts) {
      const p = parseQuantities(t)
      const expected = new Map(rules(t).filter((d) => d.status === 'ready').map((d) => [d.id, d.key]))
      for (let n = 0; n < 300; n++) {
        const m = p.quantities.map((q) => ({ candidateId: `q${q.id}`, fieldId: FIELD_KEYS[Math.floor(rnd() * FIELD_KEYS.length)]! }))
        for (const d of buildDrafts(p, m, 'lyzr').drafts) {
          expect(d.confirmed).toBe(false)
          const q = p.quantities.find((x) => `q${x.id}` === d.id)
          if (q) expect(d.value).toBe(q.value)
          // a ready Lyzr draft must be the field the spoken words point to (the rule mapper's answer)
          if (d.status === 'ready' && d.id.startsWith('q')) expect([t, d.id, d.key]).toEqual([t, d.id, expected.get(d.id)])
        }
      }
    }
  })
})

describe('found while hardening', () => {
  it('a topic word that ends the previous clause stays with the previous number', () => {
    const d = rules('कुल बिल 1,50,000 रुपये, पुराने सोने का 80,000 रुपये क्रेडिट, बाकी 70,000 रुपये कैश देने हैं')
    expect(d.map((x) => [x.key, x.value, x.status])).toEqual([
      ['quote.shop.billTotal', '150000', 'ready'], ['quote.shop.credit', '80000', 'ready'], ['quote.shop.cash', '70000', 'ready'],
    ])
    expect(d[2]!.direction).toBe('to_shop')
  })
  it('old-gold per-gram rate needs the word "old" to be ready', () => {
    // (since review 10 the mapper may not override the words at all: without "old" this is rate.price)
    expect(lyzr('भाव 6000 रुपये प्रति ग्राम', [{ candidateId: 'q0', fieldId: 'quote.old.?.rupeesPerGram' }])).toEqual([])
    expect(ready(lyzr('पुराना सोना 6000 रुपये प्रति ग्राम', [{ candidateId: 'q0', fieldId: 'quote.old.?.rupeesPerGram' }]))).toHaveLength(1)
  })
  it('C41-04 for non-piece fields too: a repeated value keeps the most cautious status, in either order', () => {
    for (const t of ['GST 3 percent. पहले GST 3 percent था', 'पहले GST 3 percent था. GST 3 percent'])
      expect([t, rules(t).map((d) => [d.status, d.issues.includes('past_value'), d.issues.includes('repeated')])]).toEqual([t, [['review', true, true]]])
  })
  it('"no charge" that C3 marked as contradicted is never prefilled, even when the other value has no unit', () => {
    for (const t of ['no making charge, making 500', 'making free but making 500']) expect([t, ready(rules(t))]).toEqual([t, []])
  })
  it('a topic just after a number does not reach past a comma', () => {
    expect(ready(rules('₹500, GST बाद में बताएंगे'))).toEqual([])
  })
})

describe('domain risks D01–D10', () => {
  it('D01 net heavier than gross → both shown for review', () => {
    const d = rules('ग्रॉस वजन 10 ग्राम। शुद्ध वजन 12 ग्राम')
    expect(d.map((x) => [x.key, x.status])).toEqual([['piece.?.grossWeight', 'review'], ['piece.?.netWeight', 'review']])
    expect(d.every((x) => x.issues.includes('net_more_than_gross'))).toBe(true)
    expect(ready(rules('ग्रॉस वजन 12 ग्राम। शुद्ध वजन 10 ग्राम'))).toHaveLength(2)
  })
  it('D02 hallmark karat and fineness disagree → review', () => {
    expect(rules('हॉलमार्क 22K999')[0]).toMatchObject({ value: '999', status: 'review', issues: expect.arrayContaining(['hallmark_mismatch']) })
    for (const t of ['हॉलमार्क 22K916', '18K750', '14K585', '24K999', '24K995']) expect([t, rules(t)[0]?.status]).toEqual([t, 'ready'])
  })
  it('D03 different old and new rates are never merged into one ready rate', () => {
    expect(ready(rules('पुराने सोने का भाव 60000 रुपये 10 ग्राम का। नए सोने का भाव 65000 रुपये 10 ग्राम का'))).toEqual([])
  })
  it('D04/D05 cash direction is kept; unknown direction is not ready', () => {
    expect(rules('cash ₹5,000 मिलेंगे')[0]).toMatchObject({ direction: 'to_family', status: 'ready' })
    expect(rules('कैश 5000 रुपये देने हैं')[0]).toMatchObject({ direction: 'to_shop', status: 'ready' })
    expect(rules('you will get cash ₹5,000')[0]).toMatchObject({ direction: 'to_family' })
    expect(rules('cash ₹5,000')[0]).toMatchObject({ direction: null, status: 'review', issues: expect.arrayContaining(['confirm_direction']) })
    expect(ready(rules('cash ₹5,000 देने हैं या मिलेंगे'))).toEqual([])
  })
  it('D06 "GST included" is not a plain GST rate', () => {
    for (const t of ['GST 3 percent included in total', 'जीएसटी 3 प्रतिशत शामिल है', 'GST 3% सहित']) {
      expect([t, rules(t)[0]?.status, rules(t)[0]?.issues.includes('gst_inclusion_said')]).toEqual([t, 'review', true])
    }
  })
  it('D07 making percent: base kept as spoken; unknown base flagged; odd base not ready', () => {
    expect(rules('बनवाई 12 प्रतिशत')[0]).toMatchObject({ percentBase: null, status: 'ready', issues: expect.arrayContaining(['confirm_percent_base']) })
    expect(rules('making 12 percent of gold value')[0]).toMatchObject({ percentBase: 'gold_value', status: 'ready' })
    expect(rules('making 12 percent of gold value')[0]!.issues).not.toContain('confirm_percent_base')
    expect(rules('Making charge 12% on labour')[0]).toMatchObject({ status: 'review', issues: expect.arrayContaining(['percent_base_unclear']) })
  })
  it('D08 deduction percent: of weight vs of value', () => {
    expect(rules('कटौती 5 प्रतिशत वजन पर')[0]).toMatchObject({ percentBase: 'weight', status: 'ready' })
    expect(rules('deduction 5 percent of value')[0]).toMatchObject({ percentBase: 'gold_value' })
    expect(rules('कटौती 5 प्रतिशत')[0]).toMatchObject({ percentBase: null, issues: expect.arrayContaining(['confirm_percent_base']) })
  })
  it('D09 weight with stones is flagged', () => {
    expect(rules('ग्रॉस वजन 12 ग्राम, नग के साथ')[0]!.issues).toContain('has_non_gold')
    expect(rules('gross weight 12 grams with stones')[0]!.issues).toContain('has_non_gold')
    expect(rules('ग्रॉस वजन 12 ग्राम')[0]!.issues).not.toContain('has_non_gold')
  })
  it('D10 two pieces with the same weight (= T04) keep both claims', () => {
    expect(rules('पहले हार का वजन 10 ग्राम, दूसरे हार का वजन 10 ग्राम')).toHaveLength(2)
  })
})

// ---------- semantic mapping fuzz: every fragment has a hand-written expected field ----------
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Frag = { field: string; side: 'old' | 'new' | null; make: (v: string) => string; lo: number; hi: number }
const F: Frag[] = [
  { field: 'rate.price', side: null, make: (v) => `भाव ${v} रुपये 10 ग्राम का है`, lo: 20000, hi: 150000 },
  { field: 'rate.price', side: null, make: (v) => `gold rate ₹${v} per 10 grams`, lo: 20000, hi: 150000 },
  { field: 'piece.?.grossWeight', side: null, make: (v) => `ग्रॉस वजन ${v} ग्राम`, lo: 30, hi: 60 },
  { field: 'piece.?.grossWeight', side: null, make: (v) => `${v} grams gross weight`, lo: 30, hi: 60 },
  { field: 'piece.?.netWeight', side: null, make: (v) => `शुद्ध वजन ${v} ग्राम`, lo: 1, hi: 29 },
  { field: 'piece.?.netWeight', side: null, make: (v) => `${v} ग्राम नेट वेट`, lo: 1, hi: 29 },
  { field: 'quote.new.?.making', side: 'new', make: (v) => `बनवाई ${v} प्रतिशत`, lo: 1, hi: 40 },
  { field: 'quote.new.?.making', side: 'new', make: (v) => `making charge ₹${v} per gram`, lo: 100, hi: 2000 },
  { field: 'quote.gst', side: null, make: (v) => `GST ${v} percent`, lo: 1, hi: 28 },
  { field: 'quote.gst', side: null, make: (v) => `${v} प्रतिशत जीएसटी`, lo: 1, hi: 28 },
  { field: 'quote.old.?.deductionPct', side: 'old', make: (v) => `पुराने सोने पर कटौती ${v} प्रतिशत`, lo: 1, hi: 50 },
  { field: 'quote.new.?.wastagePct', side: 'new', make: (v) => `wastage ${v} percent`, lo: 1, hi: 30 },
  { field: 'quote.shop.billTotal', side: null, make: (v) => `bill total ₹${v}`, lo: 1000, hi: 900000 },
  { field: 'quote.old.?.rupeesPerGram', side: 'old', make: (v) => `पुराना सोना ${v} रुपये प्रति ग्राम`, lo: 2000, hi: 15000 },
]
describe('semantic mapping fuzz (2000 transcripts, independent expected answers)', () => {
  it('rules mapper gives exactly the expected field, value, side and ready status', () => {
    const rnd = mulberry32(909)
    let checked = 0
    for (let n = 0; n < 2000; n++) {
      const order = [...F].sort(() => rnd() - 0.5)
      const used = new Set<string>()
      const parts: { f: Frag; v: string }[] = []
      for (const f of order) {
        if (used.has(f.field) || rnd() < 0.5) continue
        used.add(f.field)
        parts.push({ f, v: String(f.lo + Math.floor(rnd() * (f.hi - f.lo + 1))) })
      }
      if (!parts.length) continue
      const t = parts.map((x) => x.f.make(x.v)).join(rnd() < 0.5 ? '. ' : '। ')
      const got = rules(t).map((d) => [d.key, d.value, d.side, d.status])
      const want = parts.map((x) => [x.f.field, x.v, x.f.side, 'ready'])
      expect(got, t).toEqual(want)
      checked++
    }
    expect(checked).toBeGreaterThan(1900)
  })
})
