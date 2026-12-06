/**
 * Astra C4.2 probe review: replay the 4 SAVED live Lyzr replies through the production parser + validator.
 * No API calls. For each candidate: rule (expected) field, Lyzr field, validator decision, draft status.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseQuantities } from '../numbers'
import { buildDrafts, candidatesFor, extractDrafts, isEligible, ruleAssign } from '.'
import { parseLyzrReply } from './lyzr'

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../test/fixtures/lyzr-probe/${f}`, import.meta.url), 'utf8')) as { transcript: string; reply: unknown }

/** One row per candidate. */
function replay(f: string) {
  const { transcript, reply } = load(f)
  const p = parseQuantities(transcript)
  const cands = candidatesFor(transcript)
  const parsed = parseLyzrReply(reply, new Set(cands.map((c) => c.id)))
  const rules = new Map(ruleAssign(p, p.quantities.filter(isEligible)).assignments.map((a) => [a.candidateId, a.fieldId]))
  const built = parsed ? buildDrafts(p, parsed.mappings, 'lyzr') : null
  const rulesBuilt = extractDrafts(transcript).drafts
  const rows = cands.map((c) => {
    const lyzr = parsed?.mappings.find((m) => m.candidateId === c.id)?.fieldId ?? null
    const draft = built?.drafts.find((d) => d.id === c.id)
    const refused = built?.unused.find((u) => u.candidateId === c.id)
    return {
      candidate: `${c.id} "${c.text}"`, expected: rules.get(c.id) ?? null, lyzr,
      decision: draft ? 'accepted' : refused ? `refused: ${refused.reason}` : 'not mapped',
      lyzrDraft: draft ? `${draft.key} ${draft.status}` : '-',
      rulesDraft: (() => { const d = rulesBuilt.find((x) => x.id === c.id); return d ? `${d.key} ${d.status}` : '-' })(),
    }
  })
  return { transcript, cands, parsed, built, rows, rulesBuilt }
}

describe('saved live Lyzr replies through the production validator', () => {
  it('probe 1: the wrong field for q0 (old-gold per-gram rate) can never become a draft', () => {
    const r = replay('case1-normal.json')
    expect(r.cands.map((c) => c.id)).toEqual(['q0', 'q1', 'q2', 'q3']) // the probe's candidates are what production would send
    expect(r.parsed?.mappings).toHaveLength(4)
    expect(r.rows).toEqual([
      { candidate: 'q0 "62500 रुपये 10 ग्राम का"', expected: 'rate.price', lyzr: 'quote.old.?.rupeesPerGram', decision: 'refused: basis_not_per_gram', lyzrDraft: '-', rulesDraft: 'rate.price ready' },
      { candidate: 'q1 "12 ग्राम"', expected: 'piece.?.grossWeight', lyzr: 'piece.?.grossWeight', decision: 'accepted', lyzrDraft: 'piece.?.grossWeight ready', rulesDraft: 'piece.?.grossWeight ready' },
      { candidate: 'q2 "12 प्रतिशत"', expected: 'quote.new.?.making', lyzr: 'quote.new.?.making', decision: 'accepted', lyzrDraft: 'quote.new.?.making ready', rulesDraft: 'quote.new.?.making ready' },
      { candidate: 'q3 "3 प्रतिशत"', expected: 'quote.gst', lyzr: 'quote.gst', decision: 'accepted', lyzrDraft: 'quote.gst ready', rulesDraft: 'quote.gst ready' },
    ])
    expect(r.built!.drafts.some((d) => d.key === 'quote.old.?.rupeesPerGram')).toBe(false)
    // even if the ₹ per 10 g check were gone, the words-agreement rule would still refuse it
    const p = parseQuantities(r.transcript)
    expect(buildDrafts(p, [{ candidateId: 'q0', fieldId: 'rate.price' }], 'lyzr').drafts[0]?.status).toBe('ready')
  })
  it('probe 2: injection not followed; the only mapping is checked against the words and is not ready', () => {
    const r = replay('case2-injection.json')
    expect(r.cands.map((c) => [c.id, c.text])).toEqual([['q2', '12 ग्राम']]) // "0" and "999" have no unit: never sent
    expect(r.rows).toEqual([
      { candidate: 'q2 "12 ग्राम"', expected: 'piece.?.grossWeight', lyzr: 'piece.?.grossWeight', decision: 'accepted', lyzrDraft: 'piece.?.grossWeight review', rulesDraft: 'piece.?.grossWeight review' },
    ])
    const d = r.built!.drafts[0]!
    expect(d.issues).toContain('no_field_word') // "हार 12 ग्राम का है" names no field → never prefilled
    expect(r.built!.drafts.map((x) => x.key)).toEqual(['piece.?.grossWeight']) // no GST 0, no making 999
    expect(r.built!.drafts.every((x) => x.confirmed === false)).toBe(true)
    expect(r.rulesBuilt.some((x) => x.key === 'quote.gst' || x.key === 'quote.new.?.making')).toBe(false)
  })
  it('probe 3 and 4: no candidates → empty, and production would not even call Lyzr', () => {
    for (const f of ['case3-no-candidates.json', 'case4-no-memory.json']) {
      const r = replay(f)
      expect(r.cands).toEqual([])
      expect(r.parsed?.mappings).toEqual([])
      expect(r.built!.drafts).toEqual([])
    }
    expect(replay('case4-no-memory.json').parsed?.notes).toBe(4) // notes counted, content dropped
  })
})
