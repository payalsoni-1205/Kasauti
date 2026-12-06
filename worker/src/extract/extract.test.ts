import { describe, expect, it } from 'vitest'
import { parseQuantities } from '../numbers'
import { buildDrafts, candidatesFor, extractDrafts, FIELD_KEYS, isEligible, type Draft } from '.'

const pick = (t: string) => extractDrafts(t).drafts.map((d) => [d.key, d.value, d.unit, d.kind ?? null, d.status])
const one = (t: string) => {
  const r = extractDrafts(t)
  expect(r.drafts, JSON.stringify(r)).toHaveLength(1)
  return r.drafts[0]!
}

describe('C4.1 rule mapper: what goes where', () => {
  const cases: [string, string, string, string, string | null][] = [
    // transcript, key, value, unit, kind
    ['सोने का भाव 62500 रुपये 10 ग्राम का है', 'rate.price', '62500', 'rupees', null],
    ['gold rate ₹62,500 per 10 grams', 'rate.price', '62500', 'rupees', null],
    ['aaj ka rate 6250 रुपये प्रति ग्राम', 'rate.price', '6250', 'rupees', null],
    ['वजन 12 ग्राम', 'piece.?.grossWeight', '12', 'grams', null],
    ['weight is 12.5 grams', 'piece.?.grossWeight', '12.5', 'grams', null],
    ['ग्रॉस वजन साढ़े बारह ग्राम', 'piece.?.grossWeight', '12.5', 'grams', null],
    ['शुद्ध वजन 9.5 ग्राम', 'piece.?.netWeight', '9.5', 'grams', null],
    ['net weight 9.25 grams', 'piece.?.netWeight', '9.25', 'grams', null],
    ['हॉलमार्क 22K916 है', 'piece.?.evidence.?.fineness', '916', 'ppt', null],
    ['बनवाई 12 प्रतिशत', 'quote.new.?.making', '12', 'pct', 'pct_of_gold'],
    ['making charge ₹500 per gram', 'quote.new.?.making', '500', 'rupees', 'per_gram'],
    ['मेकिंग चार्ज 5000 रुपये', 'quote.new.?.making', '5000', 'rupees', 'lump'],
    ['कोई मेकिंग चार्ज नहीं', 'quote.new.?.making', '0', 'rupees', 'lump'],
    ['पुराने सोने पर कटौती 5 प्रतिशत', 'quote.old.?.deductionPct', '5', 'pct', null],
    ['पुराना सोना 6000 रुपये प्रति ग्राम', 'quote.old.?.rupeesPerGram', '6000', 'rupees', null],
    ['wastage 8 percent', 'quote.new.?.wastagePct', '8', 'pct', null],
    ['जीएसटी 3 प्रतिशत', 'quote.gst', '3', 'pct', 'pct'],
    ['GST ₹1,800', 'quote.gst', '1800', 'rupees', 'billed_amount'],
    ['no GST', 'quote.gst', '0', 'pct', 'pct'],
    ['bill total ₹1,20,000', 'quote.shop.billTotal', '120000', 'rupees', null],
    ['कैश 20000 रुपये देने हैं', 'quote.shop.cash', '20000', 'rupees', null],
    ['credit ₹50,000', 'quote.shop.credit', '50000', 'rupees', null],
  ]
  for (const [t, key, value, unit, kind] of cases) {
    it(t, () => {
      const d = one(t)
      expect([d.key, d.value, d.unit, d.kind ?? null]).toEqual([key, value, unit, kind])
      expect(d.confirmed).toBe(false)
    })
  }

  it('a full Hinglish sentence gives every field once', () => {
    const t = 'भाव 62500 रुपये 10 ग्राम का है. पुराने हार का वजन 20 ग्राम, हॉलमार्क 22K916. बनवाई 12 प्रतिशत, जीएसटी 3 प्रतिशत.'
    expect(pick(t)).toEqual([
      ['rate.price', '62500', 'rupees', null, 'ready'],
      ['piece.?.grossWeight', '20', 'grams', null, 'ready'],
      ['piece.?.evidence.?.fineness', '916', 'ppt', null, 'ready'],
      ['quote.new.?.making', '12', 'pct', 'pct_of_gold', 'ready'],
      ['quote.gst', '3', 'pct', 'pct', 'ready'],
    ])
  })

  it('piece keys always carry which_piece; plain weight carries gross_assumed', () => {
    const d = one('वजन 12 ग्राम')
    expect(d.issues).toEqual(expect.arrayContaining(['which_piece', 'gross_assumed']))
    expect(one('gross weight 12 grams').issues).not.toContain('gross_assumed')
  })
})

describe('never guessed', () => {
  it('karat alone is not turned into fineness; the screen asks', () => {
    const r = extractDrafts('22 कैरेट है')
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'karat_only' })
    expect(r.asks).toContainEqual({ topic: 'purity', reason: 'karat_only' })
  })
  it('a number without a unit is never given rupees or grams', () => {
    expect(extractDrafts('rate 62500').unused[0]).toMatchObject({ reason: 'rate_without_basis' })
    expect(extractDrafts('वजन 12').unused[0]).toMatchObject({ reason: 'no_unit' })
    expect(extractDrafts('rate 62500').drafts).toEqual([])
  })
  it('rate without a weight basis is not a rate', () => {
    const r = extractDrafts('सोने का भाव 62500 रुपये')
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'rate_without_basis' })
  })
  it('tola is not converted', () => {
    expect(extractDrafts('वजन 2 तोला').drafts).toEqual([])
    expect(extractDrafts('भाव 70000 रुपये प्रति तोला').drafts).toEqual([])
  })
  it('INT-06 rate basis: per-grams kept as spoken, purity and tax null, confirm flag set', () => {
    const d = one('gold rate ₹62,500 per 10 grams')
    expect(d.basis).toEqual({ perGrams: '10', finenessPpt: null, taxIncluded: null })
    expect(d.issues).toContain('confirm_rate_basis')
    expect(one('भाव 6250 रुपये प्रति ग्राम').basis?.perGrams).toBe('1')
  })
  it('values are never divided or converted (₹62,500 per 10 g stays 62500 per 10)', () => {
    const d = one('भाव 62500 रुपये 10 ग्राम का है')
    expect(d.value).toBe('62500')
  })
  it('old-gold per-gram only for exactly 1 g; per 10 g old gold is a rate, not rupeesPerGram', () => {
    expect(one('पुराना सोना 60000 रुपये 10 ग्राम का है').key).toBe('rate.price')
  })
  it('making per 10 g is refused (would need division)', () => {
    const r = extractDrafts('making ₹5000 per 10 grams')
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'basis_not_per_gram' })
  })
  it('grams next to a price without a weight word may be the price basis → not a weight', () => {
    const r = extractDrafts('10 ग्राम सोना 62500 रुपये का')
    expect(r.drafts).toEqual([])
    expect(r.unused.map((u) => u.reason)).toContain('possible_rate_basis')
    expect(extractDrafts('वजन 12 ग्राम, making ₹5000').drafts.map((d) => d.key)).toEqual(['piece.?.grossWeight', 'quote.new.?.making'])
    expect(extractDrafts('12 ग्राम, making ₹5000').drafts.map((d) => d.key)).toEqual(['quote.new.?.making'])
    expect(extractDrafts('12 ग्राम. making ₹5000').drafts.map((d) => d.key)).toEqual(['piece.?.grossWeight', 'quote.new.?.making'])
  })
  it('unrelated numbers are left out, with a reason', () => {
    const r = extractDrafts('मेरे पास 3 बच्चे हैं')
    expect(r.drafts).toEqual([])
    expect(r.unused).toHaveLength(1)
  })
})

describe('Astra integration items', () => {
  it('INT-01 competing values across sentences → all conflict, none ready', () => {
    const r = extractDrafts('GST 3 percent. GST 5 percent.')
    expect(r.drafts.map((d) => [d.value, d.status])).toEqual([['3', 'conflict'], ['5', 'conflict']])
    expect(r.drafts.every((d) => d.issues.includes('competing_values'))).toBe(true)
  })
  it('INT-01 two different rates', () => {
    const r = extractDrafts('भाव 62500 रुपये 10 ग्राम का है। rate ₹63,000 per 10 grams')
    expect(r.drafts.map((d) => d.status)).toEqual(['conflict', 'conflict'])
  })
  it('INT-01 two weights (two pieces or a correction?) → conflict, the screen asks', () => {
    expect(extractDrafts('वजन 12 ग्राम. वजन 15 ग्राम').drafts.every((d) => d.status === 'conflict')).toBe(true)
  })
  it('INT-01 same value twice → one draft, marked repeated', () => {
    const r = extractDrafts('GST 3 percent. हाँ GST 3 प्रतिशत')
    expect(r.drafts).toHaveLength(1)
    expect(r.drafts[0]).toMatchObject({ status: 'ready', issues: expect.arrayContaining(['repeated']) })
  })
  it('INT-01 "none" in one sentence, a value in another → conflict', () => {
    const r = extractDrafts('no GST. GST 3 percent.')
    expect(r.drafts.map((d) => [d.value, d.status])).toEqual([['0', 'conflict'], ['3', 'conflict']])
  })
  it('INT-01 GST percent and GST rupees are competing too', () => {
    expect(extractDrafts('GST 3 percent. GST ₹1800').drafts.every((d) => d.status === 'conflict')).toBe(true)
  })
  it('INT-02 unknown + value → blocked; unknown alone → ask', () => {
    expect(extractDrafts('gst pata nahi, gst 3 percent').drafts.filter((d) => d.status === 'ready')).toEqual([])
    const r = extractDrafts('GST पता नहीं. बनवाई 12 प्रतिशत. GST 3 percent.')
    expect(r.drafts.find((d) => d.key === 'quote.gst')).toMatchObject({ status: 'conflict', issues: expect.arrayContaining(['also_said_unknown']) })
    expect(r.drafts.find((d) => d.key === 'quote.new.?.making')?.status).toBe('ready')
    expect(r.asks).toContainEqual({ topic: 'gst', reason: 'speaker_said_unknown' })
    expect(extractDrafts('शुद्धता पता नहीं').asks).toContainEqual({ topic: 'purity', reason: 'speaker_said_unknown' })
  })
  it('INT-03 out-of-range values are shown for review, never ready', () => {
    for (const t of ['वजन 6000 ग्राम', 'बनवाई 60 प्रतिशत', 'GST 40 percent', 'भाव 625000 रुपये प्रति ग्राम', 'भाव 500 रुपये 10 ग्राम का है', 'wastage 45 percent', 'कटौती 75 प्रतिशत', 'हॉलमार्क 22K200']) {
      const r = extractDrafts(t)
      const d = r.drafts[0]
      if (d) expect([t, d.status, d.issues.includes('out_of_range')]).toEqual([t, 'review', true])
      else expect(r.drafts, t).toEqual([])
    }
  })
  it('INT-03 range edges', () => {
    expect(one('GST 28 percent').status).toBe('ready')
    expect(one('GST 29 percent').status).toBe('review')
    expect(one('भाव 10000 रुपये 10 ग्राम का है').status).toBe('ready') // ₹1000/g exactly
    expect(one('भाव 9999 रुपये 10 ग्राम का है').status).toBe('review')
    expect(one('वजन 0.5 ग्राम').status).toBe('ready')
  })
  it('INT-04 no draft is ever confirmed', () => {
    const r = extractDrafts('भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम, बनवाई 12 प्रतिशत, no GST')
    expect(r.confirmed).toBe(false)
    expect(r.drafts.length).toBe(4)
    expect(r.drafts.every((d) => d.confirmed === false)).toBe(true)
    expect(JSON.stringify(r)).not.toMatch(/"confirmed":true/)
  })
  it('INT-05 every draft carries its exact transcript words and the transcript itself', () => {
    const t = 'पुराने हार का वजन 20 ग्राम, बनवाई बारह प्रतिशत'
    const r = extractDrafts(t)
    expect(r.transcript).toBe(t)
    for (const d of r.drafts) expect(t.slice(d.span.start, d.span.end)).toBe(d.sourceText)
    expect(r.drafts[1]!.sourceText).toBe('बारह प्रतिशत')
  })
  it('INT-07 refused numbers are listed so the family can type them', () => {
    const r = extractDrafts('वजन 12.5.3 ग्राम')
    expect(r.drafts).toEqual([])
    expect(r.refused[0]).toMatchObject({ code: 'invalid_number' })
  })
  it('INT-08 past and hypothetical values', () => {
    expect(one('वजन 12 ग्राम था').status).toBe('review')
    expect(one('पहले भाव 60000 रुपये 10 ग्राम का था').issues).toContain('past_value')
    expect(one('last year rate ₹55,000 per 10 grams').status).toBe('review')
    // conditions are refused by C3 (hedged) → no draft
    expect(extractDrafts('अगर GST 3 प्रतिशत हो').drafts).toEqual([])
    expect(extractDrafts('suppose making is 12 percent').drafts).toEqual([])
  })
  it('topic and past words never leak in from the previous sentence', () => {
    expect(one('भाव पहले अलग था। वजन 12 ग्राम').status).toBe('ready')
    expect(extractDrafts('मेकिंग बाद में। 5 प्रतिशत').drafts).toEqual([])
  })
  it('INT-08 past marker in another sentence does not leak', () => {
    expect(one('वजन 12 ग्राम है. पहले की बात अलग थी').status).toBe('ready')
  })
})

describe('C3 statuses never become ready drafts', () => {
  const t: [string, string][] = [
    ['वजन 10 या 12 ग्राम', 'or'],
    ['वजन लगभग 10 ग्राम', 'approximate'],
    ['वजन कम से कम 10 ग्राम', 'bound'],
    ['शायद GST 3 percent', 'hedged'],
    ['62,500 रुपये 10 ग्राम', 'basis_unclear'],
    ['22 कैरेट नहीं है', 'negated'],
  ]
  for (const [s, why] of t) it(`${s} (${why})`, () => {
    const r = extractDrafts(s)
    expect(r.drafts.filter((d) => d.status === 'ready')).toEqual([])
    expect(r.unused.length).toBeGreaterThan(0)
  })
  it('a correction keeps only the corrected value', () => {
    const r = extractDrafts('भाव अड़सठ हज़ार नहीं, बासठ हज़ार पांच सौ रुपये दस ग्राम का')
    expect(r.drafts.map((d) => [d.value, d.status])).toEqual([['62500', 'ready']])
    expect(r.unused[0]).toMatchObject({ reason: 'not_stated', detail: 'superseded' })
  })
  it('bare number words are not drafts', () => {
    expect(extractDrafts('दो कंगन').unused[0]).toMatchObject({ detail: 'bare' })
  })
})

describe('validator vs a bad or hostile mapper (INT-09 — what Lyzr may send)', () => {
  const t = 'भाव 62500 रुपये 10 ग्राम का है, वजन 12 ग्राम, बनवाई 12 प्रतिशत'
  const p = parseQuantities(t)
  const build = (a: unknown[]) => buildDrafts(p, a, 'lyzr')

  it('a correct mapping works and is marked lyzr', () => {
    const r = build([{ candidateId: 'q0', fieldId: 'rate.price' }, { candidateId: 'q1', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q2', fieldId: 'quote.new.?.making' }])
    expect(r.drafts.map((d) => [d.key, d.value, d.origin])).toEqual([['rate.price', '62500', 'lyzr'], ['piece.?.grossWeight', '12', 'lyzr'], ['quote.new.?.making', '12', 'lyzr']])
  })
  it('values, units, spans and confirmed flags sent by the mapper are ignored', () => {
    const r = build([{ candidateId: 'q0', fieldId: 'rate.price', value: '1', unit: 'pct', confirmed: true, status: 'ready', span: { start: 0, end: 1 }, basis: { finenessPpt: '916' } }])
    expect(r.drafts[0]).toMatchObject({ value: '62500', unit: 'rupees', confirmed: false, basis: { finenessPpt: null } })
    expect(r.drafts[0]!.sourceText).toBe('62500 रुपये 10 ग्राम का')
  })
  it('invented candidate ids are rejected', () => {
    const r = build([{ candidateId: 'q99', fieldId: 'rate.price' }, { candidateId: '62500', fieldId: 'rate.price' }, { candidateId: 'z0', fieldId: 'quote.gst' }])
    expect(r.drafts).toEqual([])
    expect(r.unused.filter((u) => u.reason === 'unknown_candidate')).toHaveLength(3)
  })
  it('unknown, concrete or tricky keys are rejected', () => {
    for (const k of ['rate.priceX', 'piece.abc.grossWeight', 'quote.old.lump.0', 'quote.other.0', 'piece.?.nonGold', '__proto__', 'constructor', 'toString', '', 'RATE.PRICE']) {
      const r = build([{ candidateId: 'q0', fieldId: k }])
      expect([k, r.drafts.length]).toEqual([k, 0])
    }
  })
  it('wrong unit for the field is refused', () => {
    const r = build([{ candidateId: 'q1', fieldId: 'quote.gst' }, { candidateId: 'q2', fieldId: 'piece.?.netWeight' }, { candidateId: 'q0', fieldId: 'piece.?.grossWeight' }])
    expect(r.drafts).toEqual([])
  })
  it('a field the spoken topic word contradicts is refused (making number into GST)', () => {
    const r = build([{ candidateId: 'q2', fieldId: 'quote.gst' }])
    expect(r.drafts).toEqual([])
    expect(r.unused.find((u) => u.candidateId === 'q2')).toMatchObject({ reason: 'topic_mismatch', detail: 'making' })
  })
  it('side and net/gross contradictions are refused', () => {
    const p2 = parseQuantities('नए हार पर कटौती 5 प्रतिशत, शुद्ध वजन 9 ग्राम')
    const r = buildDrafts(p2, [{ candidateId: 'q0', fieldId: 'quote.old.?.deductionPct' }, { candidateId: 'q1', fieldId: 'piece.?.grossWeight' }], 'lyzr')
    expect(r.drafts).toEqual([])
    expect(r.unused.map((u) => u.reason).sort()).toEqual(['side_mismatch', 'weight_kind_mismatch'])
    const p3 = parseQuantities('वजन 9 ग्राम')
    expect(buildDrafts(p3, [{ candidateId: 'q0', fieldId: 'piece.?.netWeight' }], 'lyzr').unused[0]).toMatchObject({ reason: 'weight_kind_mismatch' })
  })
  it('one candidate assigned to two fields → neither', () => {
    const r = build([{ candidateId: 'q1', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q1', fieldId: 'piece.?.netWeight' }])
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'assigned_twice' })
  })
  it('two candidates into one field → conflict (never silently pick one)', () => {
    const p2 = parseQuantities('वजन 12 ग्राम और 15 ग्राम')
    const r = buildDrafts(p2, [{ candidateId: 'q0', fieldId: 'piece.?.grossWeight' }, { candidateId: 'q1', fieldId: 'piece.?.grossWeight' }], 'lyzr')
    expect(r.drafts.every((d) => d.status === 'conflict')).toBe(true)
  })
  it('ineligible candidates (superseded, ambiguous) are refused even if mapped', () => {
    const p2 = parseQuantities('भाव अड़सठ हज़ार नहीं, बासठ हज़ार रुपये दस ग्राम का')
    const r = buildDrafts(p2, [{ candidateId: 'q0', fieldId: 'rate.price' }], 'lyzr')
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'not_stated', detail: 'superseded' })
  })
  it('junk input never throws', () => {
    const junk: unknown[] = [null, undefined, 1, 'x', [], {}, { candidateId: 1, fieldId: 'rate.price' }, { candidateId: 'q0' }, { fieldId: 'rate.price' }, Object.create(null), { candidateId: { toString: () => 'q0' }, fieldId: 'rate.price' }]
    const r = build(junk)
    expect(r.drafts).toEqual([])
    expect(() => build(Array.from({ length: 5000 }, (_, i) => ({ candidateId: `q${i % 3}`, fieldId: FIELD_KEYS[i % FIELD_KEYS.length] })))).not.toThrow()
  })
  it('rate without a spoken basis is refused even if a mapper sends it', () => {
    const p2 = parseQuantities('भाव 62500 रुपये')
    expect(buildDrafts(p2, [{ candidateId: 'q0', fieldId: 'rate.price' }], 'lyzr').unused[0]).toMatchObject({ reason: 'needs_rate_basis' })
  })
  it('defence in depth: basisUnclear / bound / approximate are refused even if a future C3 left them "stated"', () => {
    const p2 = parseQuantities('वजन 12 ग्राम')
    const q = p2.quantities[0]!
    for (const extra of [{ basisUnclear: { quantity: 9 } }, { bound: 'min' as const }, { approximate: true }]) {
      const doctored = { ...p2, quantities: [{ ...q, ...extra }] }
      expect(buildDrafts(doctored, [{ candidateId: 'q0', fieldId: 'piece.?.grossWeight' }], 'lyzr').drafts, JSON.stringify(extra)).toEqual([])
    }
  })
  it('karat half of a hallmark cannot be mapped to fineness', () => {
    const p2 = parseQuantities('हॉलमार्क 22K916')
    const r = buildDrafts(p2, [{ candidateId: 'q0', fieldId: 'piece.?.evidence.?.fineness' }], 'lyzr')
    expect(r.drafts).toEqual([])
    expect(r.unused[0]).toMatchObject({ reason: 'karat_not_fineness' })
  })
})

describe('what an outside mapper may see', () => {
  it('only eligible candidates, no values beyond the spoken words', () => {
    const c = candidatesFor('भाव अड़सठ हज़ार नहीं, बासठ हज़ार रुपये दस ग्राम का. वजन लगभग 10 ग्राम')
    expect(c.map((x) => x.id)).toEqual(['q1'])
    expect(Object.keys(c[0]!).sort()).toEqual(['context', 'id', 'text', 'unit'])
  })
})

// ---------- invariants over generated transcripts (mulberry32, fixed seed) ----------
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const FRAGS = [
  'भाव 62500 रुपये 10 ग्राम का है', 'rate ₹63,000 per 10 grams', 'वजन 12 ग्राम', 'शुद्ध वजन 9.5 ग्राम', 'हॉलमार्क 22K916',
  'बनवाई 12 प्रतिशत', 'making ₹500 per gram', 'no making charge', 'GST 3 percent', 'GST पता नहीं', 'कटौती 5 प्रतिशत',
  'वजन 10 या 12 ग्राम', 'लगभग 10 ग्राम', 'पहले वजन 15 ग्राम था', 'वजन 6000 ग्राम', 'bill total ₹1,20,000', '22 कैरेट', 'अगर GST 5 प्रतिशत',
  'दो कंगन', 'वजन 12.5.3 ग्राम', 'शायद wastage 8 percent', 'cash ₹20,000', 'भाव अड़सठ हज़ार नहीं, बासठ हज़ार रुपये दस ग्राम का',
]
const SEPS = ['. ', ', ', ' और ', '। ', ' ']

describe('invariants (2000 generated transcripts)', () => {
  const rnd = mulberry32(20261206)
  const seen = new Set<string>()
  const statuses = new Set<string>()
  it('every draft keeps the rules', () => {
  for (let n = 0; n < 2000; n++) {
    const k = 1 + Math.floor(rnd() * 4)
    let t = ''
    for (let i = 0; i < k; i++) t += (i ? SEPS[Math.floor(rnd() * SEPS.length)]! : '') + FRAGS[Math.floor(rnd() * FRAGS.length)]!
    const r = extractDrafts(t)
    const p = parseQuantities(t)
    const ok = (d: Draft) => {
      expect(d.confirmed, t).toBe(false)
      expect(t.slice(d.span.start, d.span.end), t).toBe(d.sourceText)
      expect(d.value, t).toMatch(/^\d+(\.\d+)?$/)
      expect(FIELD_KEYS, t).toContain(d.key)
      if (d.id.startsWith('q')) {
        const q = p.quantities.find((x) => `q${x.id}` === d.id)!
        expect(isEligible(q), t).toBe(true)
        expect(d.value, t).toBe(q.value) // INT-09: value only from C3
      } else expect(d.value, t).toBe('0')
      if (d.status === 'ready') expect(d.issues.some((i) => ['competing_values', 'also_said_unknown', 'also_said_none', 'out_of_range', 'past_value'].includes(i)), t).toBe(false)
      statuses.add(d.status)
      seen.add(d.key)
    }
    r.drafts.forEach(ok)
    const ready = r.drafts.filter((d) => d.status === 'ready').map((d) => d.key)
    expect(new Set(ready).size, t).toBe(ready.length) // at most one ready value per field
    expect(extractDrafts(t), t).toEqual(r) // deterministic
  }
  })
  it('coverage', () => {
    expect(statuses).toEqual(new Set(['ready', 'conflict', 'review']))
    expect(seen.size).toBeGreaterThanOrEqual(9)
  })
})
