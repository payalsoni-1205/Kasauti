/**
 * Rule-based mapper: picks a field for each number from the words around it.
 * Used alone when Lyzr is off or fails; also used by the validator to find which field every C3 number
 * (mapped or not) talks about, so a mapper cannot hide evidence by leaving it out (C41-01).
 * It only proposes {candidateId, fieldId}; the validator decides what becomes a draft.
 */
import type { ParseResult, Quantity } from '../numbers'
import { contextOf } from './context'
import type { FieldKey } from './fields'

export interface Assignment { candidateId: string; fieldId: string }
export type NoFieldReason = 'no_topic' | 'no_unit' | 'rate_without_basis' | 'karat_only' | 'topic_unit_mismatch' | 'tola_not_supported'

export const candidateId = (q: Quantity) => `q${q.id}`

/** The field the spoken words point to, or why there is none. Does not look at C3 status. */
export function ruleKeyFor(p: ParseResult, q: Quantity): FieldKey | { skip: NoFieldReason } | null {
  const c = contextOf(p, q)
  const skip = (r: NoFieldReason) => ({ skip: r })
  switch (q.unit) {
    case 'ppt':
      return 'piece.?.evidence.?.fineness'
    case 'karat': {
      // "22K916": the 916 carries the purity. A karat alone is never turned into fineness (A's domain rule).
      const pair = q.hallmark !== undefined ? p.quantities.find((o) => o.id === q.hallmark) : undefined
      return pair ? null : skip('karat_only')
    }
    case 'percent':
      if (c.topic === 'making') return 'quote.new.?.making'
      if (c.topic === 'deduction') return 'quote.old.?.deductionPct'
      if (c.topic === 'gst') return 'quote.gst'
      if (c.topic === 'wastage') return 'quote.new.?.wastagePct'
      return skip(c.topic ? 'topic_unit_mismatch' : 'no_topic')
    case 'g':
      if (c.topic !== null && c.topic !== 'weight') return skip('topic_unit_mismatch')
      return c.weightKind === 'net' ? 'piece.?.netWeight' : 'piece.?.grossWeight'
    case 'tola':
      return skip('tola_not_supported')
    case 'INR':
      if (q.per) {
        if (c.topic === 'making') return 'quote.new.?.making'
        if (c.topic === 'rate' || c.topic === null) {
          const oneGram = q.per.unit === 'g' && q.per.value === '1'
          return c.side === 'old' && oneGram ? 'quote.old.?.rupeesPerGram' : 'rate.price'
        }
        return skip('topic_unit_mismatch')
      }
      if (c.topic === 'making') return 'quote.new.?.making'
      if (c.topic === 'gst') return 'quote.gst'
      if (c.topic === 'total') return 'quote.shop.billTotal'
      if (c.topic === 'cash') return 'quote.shop.cash'
      if (c.topic === 'credit') return 'quote.shop.credit'
      if (c.topic === 'rate') return skip('rate_without_basis')
      return skip(c.topic ? 'topic_unit_mismatch' : 'no_topic')
    default:
      // No unit spoken ("rate 62500", "वजन 12"): never guess rupees or grams.
      return skip(c.topic === 'rate' ? 'rate_without_basis' : 'no_unit')
  }
}

export function ruleAssign(p: ParseResult, eligible: Quantity[]): { assignments: Assignment[]; noField: Map<string, NoFieldReason> } {
  const assignments: Assignment[] = []
  const noField = new Map<string, NoFieldReason>()
  for (const q of eligible) {
    const k = ruleKeyFor(p, q)
    if (k === null) continue
    if (typeof k === 'object') noField.set(candidateId(q), k.skip)
    else assignments.push({ candidateId: candidateId(q), fieldId: k })
  }
  return { assignments, noField }
}
