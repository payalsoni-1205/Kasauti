/**
 * C4: transcript → unconfirmed drafts.
 *
 *   C3 parseQuantities → eligible candidates → mapper (rules now; Lyzr in C4.2) → validator → drafts
 *
 * The mapper only says which field a candidate belongs to. Values come from C3; the validator enforces keys, units,
 * ranges and conflicts. Nothing here confirms anything.
 */
import { parseQuantities } from '../numbers'
import { contextOf } from './context'
import { ruleAssign } from './rules'
import { buildDrafts, isEligible, type Ask, type Draft, type Unused } from './validate'

export { FIELD_KEYS, RANGES, accept, isFieldKey, type FieldKey, type FieldUnit, type ValueKind } from './fields'
export { buildDrafts, isEligible, type Draft, type DraftIssue, type DraftStatus, type Unused, type Ask } from './validate'
export { ruleAssign, candidateId, type Assignment } from './rules'

export interface Extraction {
  /** The transcript the drafts were made from; spans index into it (INT-05). */
  transcript: string
  drafts: Draft[]
  unused: Unused[]
  asks: Ask[]
  /** Numbers C3 refused to read (no value). Shown so the family can type them (INT-07). */
  refused: { code: string; text: string }[]
  mapper: 'rules' | 'lyzr'
  confirmed: false
}

/** Rule-only extraction. Pure and deterministic: same transcript → same drafts. */
export function extractDrafts(transcript: string): Extraction {
  const p = parseQuantities(transcript)
  const eligible = p.quantities.filter(isEligible)
  const { assignments, noField } = ruleAssign(p, eligible)
  const { drafts, unused, asks } = buildDrafts(p, assignments, 'rules', noField)
  return {
    transcript, drafts, unused, asks,
    refused: p.issues.map((i) => ({ code: i.code, text: i.span.text })),
    mapper: 'rules', confirmed: false,
  }
}

/** What an outside mapper (Lyzr, C4.2) is allowed to see: eligible candidates with a unit, and their nearby words. No values beyond the spoken text. */
export function candidatesFor(transcript: string) {
  const p = parseQuantities(transcript)
  return p.quantities.filter((q) => isEligible(q) && q.unit !== null).map((q) => {
    const c = contextOf(p, q)
    return { id: `q${q.id}`, text: q.span.text, unit: q.unit, context: [...c.before.slice(-6), '⟨N⟩', ...c.afterNear.slice(0, 4)].join(' ') }
  })
}
