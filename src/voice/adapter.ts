/**
 * Voice drafts → the store (C10 adapter).
 *
 * - Drafts are saved as a DraftSet stamped with the docRev they were made for. The store
 *   refuses a DraftSet for an older rev, so stale numbers never land in a newer quote.
 * - Nothing here confirms anything or writes a value into a piece or a quote. The person
 *   still checks and confirms each value on the Confirm step (INV-1).
 */
import { materialFields, type DraftSet, type ExchangeDoc, type MaterialField } from '../store'
import type { VoiceDraft, VoiceResult } from './api'

export type ToDraftSet = { ok: true; draftSet: DraftSet } | { ok: false; reason: 'stale' | 'empty' }

export function toDraftSet(result: VoiceResult, doc: ExchangeDoc, ids: { id: string; now: string }): ToDraftSet {
  if (result.docRev !== doc.rev) return { ok: false, reason: 'stale' }
  if (result.drafts.length === 0) return { ok: false, reason: 'empty' }
  const drafts = result.drafts.map((d) => ({ ...d, confirmed: false as const }))
  return { ok: true, draftSet: { id: ids.id, docRev: result.docRev, createdAt: ids.now, drafts } }
}

/**
 * Which of B's material fields a draft could fill. C's keys use "?" where a piece or
 * evidence id goes; the draft's side (old/new) narrows the pieces. Several matches mean the
 * screen must ask "which piece?". No match means that field does not exist yet (add the piece first).
 */
export function matchFields(draft: VoiceDraft, doc: ExchangeDoc): MaterialField[] {
  const pattern = new RegExp(`^${draft.key.split('?').map(escape).join('[^.]+')}$`)
  const side = new Map(doc.pieces.map((p) => [p.id, p.side]))
  return materialFields(doc).filter((f) => {
    if (!pattern.test(f.key)) return false
    if (draft.side && f.pieceId && side.get(f.pieceId) !== draft.side) return false
    return true
  })
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Short reasons shown under a draft. Unknown issue codes are shown as-is rather than hidden. */
export const ISSUE_TEXT: Record<string, { en: string; hi: string }> = {
  competing_values: { en: 'Different values were said for this', hi: 'इसके लिए अलग-अलग मान बोले गए' },
  several_statements: { en: 'Said more than once — maybe two pieces', hi: 'एक से ज़्यादा बार बोला — शायद दो गहने' },
  unresolved_evidence: { en: 'Another unclear value was said for this', hi: 'इसके लिए एक और अस्पष्ट मान बोला गया' },
  unreadable_value: { en: 'A number for this could not be read', hi: 'इसका एक अंक पढ़ा नहीं जा सका' },
  also_said_unknown: { en: 'Also said "not known"', hi: '"पता नहीं" भी कहा गया' },
  also_said_none: { en: 'Also said "none"', hi: '"नहीं है" भी कहा गया' },
  out_of_range: { en: 'Unusual value — please check', hi: 'असामान्य मान — कृपया जाँचें' },
  past_value: { en: 'Sounds like an old value', hi: 'पुराना मान लगता है' },
  no_field_word: { en: 'Not clear what this number is for', hi: 'यह अंक किस चीज़ का है, साफ़ नहीं' },
  side_unclear: { en: 'Old or new piece? Not clear', hi: 'पुराना या नया गहना? साफ़ नहीं' },
  weight_kind_unclear: { en: 'Gross or net weight? Not clear', hi: 'कुल या शुद्ध वज़न? साफ़ नहीं' },
  net_more_than_gross: { en: 'Net weight is more than gross', hi: 'शुद्ध वज़न कुल से ज़्यादा है' },
  hallmark_mismatch: { en: 'Karat and purity number do not match', hi: 'कैरेट और शुद्धता अंक मेल नहीं खाते' },
  not_verified: { en: 'Purity was said to be not verified', hi: 'शुद्धता जाँची नहीं गई, ऐसा कहा गया' },
  confirm_direction: { en: 'Who pays whom? Please choose', hi: 'कौन किसे देगा? कृपया चुनें' },
  gst_inclusion_said: { en: '"GST included" was said — check the bill', hi: '"जीएसटी शामिल" कहा गया — बिल देखें' },
  percent_base_unclear: { en: 'Percent of what? Not clear', hi: 'किस चीज़ का प्रतिशत? साफ़ नहीं' },
  percent_base_unsupported: { en: 'Percent of weight is not supported here', hi: 'वज़न का प्रतिशत यहाँ नहीं चलता' },
  confirm_rate_basis: { en: 'Confirm purity and whether GST is included', hi: 'शुद्धता और जीएसटी शामिल है या नहीं, पुष्टि करें' },
  confirm_percent_base: { en: 'Confirm what the percent is of', hi: 'प्रतिशत किस चीज़ का है, पुष्टि करें' },
  which_piece: { en: 'Choose which piece', hi: 'कौन सा गहना, चुनें' },
  gross_assumed: { en: 'Taken as gross weight', hi: 'कुल वज़न माना गया' },
  has_non_gold: { en: 'Stones or other parts mentioned', hi: 'नग या अन्य भाग बताए गए' },
  repeated: { en: 'Said twice; kept once', hi: 'दो बार कहा; एक बार रखा' },
}

export const KEY_LABEL: Record<VoiceDraft['key'], { en: string; hi: string }> = {
  'rate.price': { en: 'Gold rate', hi: 'सोने का भाव' },
  'piece.?.grossWeight': { en: 'Gross weight', hi: 'कुल वज़न' },
  'piece.?.netWeight': { en: 'Net weight', hi: 'शुद्ध वज़न' },
  'piece.?.evidence.?.fineness': { en: 'Purity', hi: 'शुद्धता' },
  'quote.old.?.deductionPct': { en: 'Old gold deduction', hi: 'पुराने सोने पर कटौती' },
  'quote.old.?.rupeesPerGram': { en: 'Old gold rate per gram', hi: 'पुराने सोने का प्रति ग्राम भाव' },
  'quote.new.?.making': { en: 'Making charge', hi: 'बनवाई' },
  'quote.new.?.wastagePct': { en: 'Wastage', hi: 'छीजत' },
  'quote.gst': { en: 'GST', hi: 'जीएसटी' },
  'quote.shop.billTotal': { en: 'Bill total', hi: 'बिल कुल' },
  'quote.shop.credit': { en: 'Credit for old gold', hi: 'पुराने सोने का जमा' },
  'quote.shop.cash': { en: 'Cash difference', hi: 'नकद अंतर' },
}

export const STATUS_TEXT: Record<VoiceDraft['status'], { en: string; hi: string }> = {
  ready: { en: 'Heard — please check', hi: 'सुना — कृपया जाँचें' },
  conflict: { en: 'Two different values — choose one', hi: 'दो अलग मान — एक चुनें' },
  review: { en: 'Not sure — please check', hi: 'पक्का नहीं — कृपया जाँचें' },
}
