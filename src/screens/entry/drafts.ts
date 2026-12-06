/**
 * B side of voice integration: turning ONE voice draft into ONE store command, on request.
 *
 * C's module (src/voice) records, extracts and saves drafts (`addDraftSet`) and tells us which
 * confirm field(s) a draft may belong to (`matchFields`). This file decides whether a draft may
 * fill that field, and builds the command. Rules (Astra's integration list):
 *
 *  5. Only `ready` drafts can be filled, and only when the person taps. Filling never confirms:
 *     the new value appears unconfirmed and must be confirmed on the Confirm step.
 *  6. `conflict` / `review` drafts are informational only. They never produce a command.
 *  7. An outdated DraftSet (made before the latest change to the exchange) may fill an EMPTY field,
 *     but never overwrite a value already there. Even a current DraftSet replaces a different
 *     existing value only through an explicit "Replace" tap that shows both values.
 *     The command still goes through the store's rev check, so a stale screen cannot write.
 *  -  Nothing is guessed: purity basis, GST treatment, deduction base (value/weight), gross/net
 *     for an old-gold per-gram offer, and cash direction must be spoken or already entered.
 */
import { ulid } from 'ulid'
import type { MaterialField } from '../../store'
import { apply, latestVersion, materialFields, type Command, type DraftSet, type ExchangeDoc, type NewPieceQuote, type OldGoldQuote, type Piece } from '../../store'

/** The draft fields B uses. Matches C's worker `Draft` (worker/src/extract/validate.ts); extra fields are ignored. */
export interface VoiceDraft {
  id: string
  key: string
  value: string
  /** 'none' = a spoken "none" / "not known": shown, never filled. */
  unit: 'grams' | 'rupees' | 'ppt' | 'pct' | 'none'
  kind?: 'pct_of_gold' | 'per_gram' | 'lump' | 'pct' | 'billed_amount'
  basis?: { perGrams: string; finenessPpt: string | null; taxIncluded: boolean | null }
  percentBase?: 'gold_value' | 'weight' | null
  direction?: 'to_shop' | 'to_family' | null
  side?: 'old' | 'new' | null
  sourceText?: string
  status: 'ready' | 'conflict' | 'review'
  issues?: string[]
}

const DEC = /^(0|[1-9]\d*)(\.\d+)?$/
const STATUSES = new Set(['ready', 'conflict', 'review'])
const UNITS = new Set(['grams', 'rupees', 'ppt', 'pct', 'none'])

/** Strict reading of one stored draft. Anything malformed is dropped, never repaired. */
export function readDraft(u: unknown): VoiceDraft | null {
  if (!u || typeof u !== 'object' || Array.isArray(u)) return null
  const d = u as Record<string, unknown>
  if (typeof d.id !== 'string' || typeof d.key !== 'string' || typeof d.value !== 'string') return null
  if (!DEC.test(d.value) || !UNITS.has(d.unit as string) || !STATUSES.has(d.status as string)) return null
  if (d.confirmed === true) return null // a draft can never arrive confirmed
  return d as unknown as VoiceDraft
}

/**
 * The newest DraftSet and whether the exchange changed after it, other than by fills from it.
 * A DraftSet is saved at rev R and the save itself makes the doc R+1; each fill adds one more.
 * `fillsDone` is counted by the screen for this set. After a reload it is 0, so every later change
 * counts as newer and only empty fields can be filled: the safe direction.
 */
export function latestDrafts(doc: ExchangeDoc, fillsDone = 0): { set: DraftSet; drafts: VoiceDraft[]; dropped: number; outdated: boolean } | null {
  const set = doc.drafts.at(-1)
  if (!set) return null
  const drafts = set.drafts.map(readDraft).filter((d): d is VoiceDraft => d !== null)
  return { set, drafts, dropped: set.drafts.length - drafts.length, outdated: doc.rev > set.docRev + 1 + fillsDone }
}

export type FillRefusal =
  | 'not_ready' // conflict / review: informational only
  | 'no_field' // the target field is not on this exchange
  | 'would_overwrite' // outdated DraftSet and the field already has a value
  | 'same_value' // nothing to do
  | 'needs_rate_basis' // no rate entered yet: purity basis and GST are never guessed
  | 'needs_percent_base' // deduction % without "on value / on weight"
  | 'needs_weight_basis' // old-gold ₹/g without gross / net
  | 'needs_direction' // cash without who pays whom
  | 'needs_making_first' // wastage on a new piece with no making charge yet
  | 'piece_in_lump' // the piece is part of a single total credit
  | 'different_form' // the piece already has another kind of old-gold terms
  | 'unsupported'

export type FillPlan =
  /** before/after: the complete field (value + basis/sign notes), so the person sees exactly what changes. */
  | { ok: true; cmd: Command; current: string | null; replaces: boolean; before: MaterialField | null; after: MaterialField }
  | { ok: false; reason: FillRefusal }

const no = (reason: FillRefusal): FillPlan => ({ ok: false, reason })

/** Every confirm field's value right now (key → comparable value). */
export function fieldValues(doc: ExchangeDoc): Map<string, string> {
  return new Map(materialFields(doc).map((f) => [f.key, f.value]))
}

/**
 * Rule 7, per field. `baseline` = field values when the screen first showed this DraftSet,
 * right after it was saved. A field counts as changed after hearing only if ITS value differs
 * from the baseline; confirming a value does not change it. Without a baseline (e.g. after a
 * reload) the whole set counts as outdated once anything changed: only empty fields can be filled.
 */
export function changedSinceHeard(doc: ExchangeDoc, key: string, baseline: ReadonlyMap<string, string> | null, setOutdated: boolean): boolean {
  if (!baseline) return setOutdated
  return fieldValues(doc).get(key) !== baseline.get(key)
}

/**
 * Plan filling `targetKey` (a concrete confirm-field key, e.g. "piece.<id>.grossWeight") from `draft`.
 * `outdated` comes from latestDrafts().
 */
export function planFill(doc: ExchangeDoc, draft: VoiceDraft, targetKey: string, outdated: boolean): FillPlan {
  if (draft.status !== 'ready') return no('not_ready')
  if (draft.unit === 'none') return no('unsupported')
  const v = latestVersion(doc)
  if (!v || v.termsHash !== null) return no('unsupported')
  const parts = targetKey.split('.')
  const piece = (id: string | undefined) => doc.pieces.find((p) => p.id === id)

  const built = buildCommand()
  if (!built.ok) return built
  // Compare the COMPLETE field (e.g. price + per-grams + purity basis + GST; cash with its sign), not just the number.
  const found = materialFields(doc).find((f) => f.key === targetKey) ?? null
  // "GST included, amount unknown" is the default before anything is entered: treat it as an empty box.
  const before = found && !(found.key === 'quote.gst' && found.value === 'included_unknown') ? found : null
  const res = apply(doc, built.cmd, { now: '' })
  if (!res.ok) return no('unsupported')
  const after = materialFields(res.doc).find((f) => f.key === targetKey)
  if (!after) return no('unsupported')
  if (before && before.value === after.value) return no('same_value')
  // Rule 7 as implemented: a field whose CURRENT value differs from when the drafts were heard is not replaced.
  // (A value changed and changed back counts as unchanged; that is deliberate and tested.)
  if (before && outdated) return no('would_overwrite')
  return { ok: true, cmd: built.cmd, current: before?.number ?? null, replaces: before !== null, before, after }

  function signedValue() {
    return targetKey === 'quote.shop.cash' && draft.direction === 'to_family' && draft.value !== '0' ? `-${draft.value}` : draft.value
  }

  function buildCommand(): { ok: true; cmd: Command } | { ok: false; reason: FillRefusal } {
    // ---- rate
    if (targetKey === 'rate.price') {
      if (draft.unit !== 'rupees' || !draft.basis) return no('unsupported')
      if (!doc.rate) return no('needs_rate_basis')
      const finenessBasisPpt = draft.basis.finenessPpt ?? doc.rate.finenessBasisPpt
      const taxIncluded = draft.basis.taxIncluded ?? doc.rate.taxIncluded
      return { ok: true, cmd: { type: 'setRate', rate: { ...doc.rate, price: draft.value, weightBasisGrams: draft.basis.perGrams, finenessBasisPpt, taxIncluded, source: 'shop (voice)', observedAt: new Date().toISOString(), synthetic: false } } }
    }

    // ---- pieces
    if (parts[0] === 'piece') {
      const p = piece(parts[1])
      if (!p) return no('no_field')
      if (parts[2] === 'grossWeight' && draft.unit === 'grams') {
        return { ok: true, cmd: { type: 'updatePiece', piece: { ...p, grossWeight: { value: draft.value, unit: 'g' } } } }
      }
      if (parts[2] === 'netWeight' && draft.unit === 'grams') {
        return { ok: true, cmd: { type: 'updatePiece', piece: { ...p, netWeight: { value: draft.value, unit: 'g', basis: 'shop_stated' } } } }
      }
      if (parts[2] === 'evidence' && parts[4] === 'fineness' && draft.unit === 'ppt') {
        const evId = parts[3]
        const existing = p.evidence.find((e) => e.id === evId)
        const evidence: Piece['evidence'] = existing
          ? p.evidence.map((e) => (e.id === evId ? { ...e, finenessPpt: draft.value } : e))
          : [...p.evidence, { id: ulid(), kind: 'shop_declared', finenessPpt: draft.value, date: null, method: null, source: 'shop (voice)', simulated: false, enteredBy: 'operator' }]
        return { ok: true, cmd: { type: 'updatePiece', piece: { ...p, evidence } } }
      }
      return no('unsupported')
    }

    // ---- old-gold terms for one piece
    if (parts[0] === 'quote' && parts[1] === 'old') {
      const pid = parts[2]
      if (!piece(pid) || piece(pid)!.side !== 'old') return no('no_field')
      if (v!.oldGold.some((q) => q.kind === 'lump_credit' && q.pieceIds.includes(pid!))) return no('piece_in_lump')
      const mine = v!.oldGold.find((q) => q.kind !== 'lump_credit' && q.pieceId === pid) as Exclude<OldGoldQuote, { kind: 'lump_credit' }> | undefined
      const others = v!.oldGold.filter((q) => q !== mine)
      if (parts[3] === 'deductionPct' && draft.unit === 'pct') {
        if (mine && mine.kind !== 'fineness_deduction') return no('different_form')
        const base = draft.percentBase === 'gold_value' ? 'value' : draft.percentBase === 'weight' ? 'weight' : mine?.kind === 'fineness_deduction' ? mine.deductionBase : null
        if (!base) return no('needs_percent_base')
        const q: OldGoldQuote = { kind: 'fineness_deduction', pieceId: pid!, deductionPct: draft.value, deductionBase: base }
        return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { oldGold: [...others, q] } } }
      }
      if (parts[3] === 'rupeesPerGram' && draft.unit === 'rupees') {
        if (mine && mine.kind !== 'rate_per_gram') return no('different_form')
        if (!mine) return no('needs_weight_basis')
        const q: OldGoldQuote = { ...mine, rupeesPerGram: draft.value }
        return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { oldGold: [...others, q] } } }
      }
      return no('unsupported')
    }

    // ---- new-piece charges
    if (parts[0] === 'quote' && parts[1] === 'new') {
      const pid = parts[2]
      if (!piece(pid) || piece(pid)!.side !== 'new') return no('no_field')
      const mine = v!.newPieces.find((q) => q.pieceId === pid)
      const others = v!.newPieces.filter((q) => q.pieceId !== pid)
      if (parts[3] === 'making') {
        const making: NewPieceQuote['making'] | null =
          draft.kind === 'pct_of_gold' && draft.unit === 'pct' ? { kind: 'pct_of_gold', pct: draft.value }
          : draft.kind === 'per_gram' && draft.unit === 'rupees' ? { kind: 'per_gram', rupees: draft.value }
          : draft.kind === 'lump' && draft.unit === 'rupees' ? { kind: 'lump', rupees: draft.value }
          : null
        if (!making) return no('needs_percent_base')
        const q: NewPieceQuote = mine ? { ...mine, making } : { pieceId: pid!, goldRupeesPerGram: null, making, wastagePctOfWeight: null }
        return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { newPieces: [...others, q] } } }
      }
      if (parts[3] === 'wastagePct' && draft.unit === 'pct') {
        if (!mine) return no('needs_making_first')
        return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { newPieces: [...others, { ...mine, wastagePctOfWeight: draft.value }] } } }
      }
      return no('unsupported')
    }

    // ---- GST and the shop's totals
    if (targetKey === 'quote.gst') {
      if (draft.kind === 'pct' && draft.unit === 'pct') return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { gst: { kind: 'pct', pct: draft.value, base: 'gold_plus_making' } } } }
      if (draft.kind === 'billed_amount' && draft.unit === 'rupees') return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { gst: { kind: 'billed_amount', rupees: draft.value } } } }
      return no('unsupported')
    }
    if (parts[0] === 'quote' && parts[1] === 'shop' && draft.unit === 'rupees') {
      const k = parts[2]
      if (k === 'billTotal' || k === 'credit') return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { shopQuoted: { ...v!.shopQuoted, [k]: draft.value } } } }
      if (k === 'cash') {
        if (draft.direction !== 'to_shop' && draft.direction !== 'to_family') return no('needs_direction')
        return { ok: true, cmd: { type: 'editQuote', n: v!.n, patch: { shopQuoted: { ...v!.shopQuoted, cash: signedValue() } } } }
      }
    }
    return no('unsupported')
  }
}

export const REFUSAL_TEXT: Record<FillRefusal, { en: string; hi: string }> = {
  not_ready: { en: 'Not certain enough to fill. Check it and type it if right.', hi: 'भरने लायक पक्का नहीं। जाँच कर ख़ुद लिखें।' },
  no_field: { en: 'Add this piece or term first.', hi: 'पहले यह गहना या शर्त जोड़ें।' },
  would_overwrite: { en: 'Heard before your latest change, so it will not replace what is there.', hi: 'यह आपके पिछले बदलाव से पहले सुना गया था, इसलिए मौजूदा मान नहीं बदलेगा।' },
  same_value: { en: 'Already the same.', hi: 'पहले से यही है।' },
  needs_rate_basis: { en: 'Enter the rate’s purity and GST on the Rate step first.', hi: 'पहले भाव वाले चरण में शुद्धता और जीएसटी चुनें।' },
  needs_percent_base: { en: 'Say or choose what the % is of (value or weight).', hi: 'बताएँ कि % किस पर है (मूल्य या वज़न)।' },
  needs_weight_basis: { en: 'Choose gross or net weight on the Terms step first.', hi: 'पहले शर्तों में कुल या शुद्ध वज़न चुनें।' },
  needs_direction: { en: 'Who pays whom was not clear. Type the cash amount.', hi: 'कौन किसे देगा, साफ़ नहीं। नकद राशि ख़ुद लिखें।' },
  needs_making_first: { en: 'Enter the making charge first.', hi: 'पहले बनवाई लिखें।' },
  piece_in_lump: { en: 'This piece is in one total credit. Change it on the Terms step.', hi: 'यह गहना एकमुश्त राशि में है। शर्तों में बदलें।' },
  different_form: { en: 'The shop’s terms for this piece are in another form. Change them on the Terms step.', hi: 'इस गहने की शर्तें दूसरे रूप में हैं। शर्तों में बदलें।' },
  unsupported: { en: 'This can’t be filled here. Type it instead.', hi: 'यह यहाँ नहीं भरा जा सकता। ख़ुद लिखें।' },
}
