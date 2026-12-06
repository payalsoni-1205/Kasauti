/**
 * The only code that changes an ExchangeDoc.
 *
 * Pure: (doc, command) -> new doc or a rejection. No I/O, no clock, no random.
 * The repository (repo.ts) adds the clock, the rev compare-and-swap and the
 * duplicate-command check, then saves the result in one transaction.
 *
 * Day 1 covers editing an open quote. Accept / revise / termsHash / events
 * arrive tomorrow (task b/2-b1) and slot into the same switch.
 */
import { materialFields } from './fields'
import type { DraftSet, ExchangeDoc, NewPieceQuote, OldGoldQuote, Piece, QuoteVersion, RateSnapshot, Role } from './types'

export type QuotePatch = Partial<Pick<QuoteVersion, 'oldGold' | 'newPieces' | 'gst' | 'otherCharges' | 'shopQuoted'>>

export type Command =
  | { type: 'setLang'; lang: ExchangeDoc['lang'] }
  | { type: 'setPeople'; people: ExchangeDoc['people'] }
  | { type: 'addPiece'; piece: Piece }
  | { type: 'updatePiece'; piece: Piece }
  | { type: 'removePiece'; pieceId: string }
  | { type: 'setRate'; rate: RateSnapshot | null }
  | { type: 'editQuote'; n: number; patch: QuotePatch }
  | { type: 'addDraftSet'; draftSet: DraftSet }
  /** `value` must equal the field's current value, so a confirm made on a screen showing an old value fails. */
  | { type: 'confirmField'; key: string; value: string; by: Role }
  | { type: 'unconfirmField'; key: string }

export type Rejection = { ok: false; code: RejectCode; message: string }
export type Applied = { ok: true; doc: ExchangeDoc }
export type RejectCode =
  | 'version_not_open'
  | 'version_not_latest'
  | 'piece_exists'
  | 'piece_not_found'
  | 'piece_in_use'
  | 'bad_reference'
  | 'duplicate_piece_quote'
  | 'stale_draft'
  | 'field_not_found'
  | 'field_changed'

const reject = (code: RejectCode, message: string): Rejection => ({ ok: false, code, message })

export function latestVersion(doc: ExchangeDoc): QuoteVersion | undefined {
  return doc.versions[doc.versions.length - 1]
}

/** Pieces and the rate can change only while the latest quote is still open (not accepted). */
function quoteIsOpen(doc: ExchangeDoc): boolean {
  const v = latestVersion(doc)
  return v === undefined || v.termsHash === null
}

function pieceIdsUsedBy(v: QuoteVersion): Set<string> {
  const ids = new Set<string>()
  for (const q of v.oldGold) {
    if (q.kind === 'lump_credit') q.pieceIds.forEach((id) => ids.add(id))
    else ids.add(q.pieceId)
  }
  v.newPieces.forEach((q) => ids.add(q.pieceId))
  return ids
}

/**
 * FOREIGN KEY + UNIQUE checks:
 *  - quotes may only name pieces that exist, on the right side;
 *  - each piece is priced at most once per version (else its credit or price is counted twice).
 */
export function checkReferences(doc: ExchangeDoc, oldGold: OldGoldQuote[], newPieces: NewPieceQuote[]): Rejection | null {
  const side = new Map(doc.pieces.map((p) => [p.id, p.side]))
  const seen = new Set<string>()
  for (const q of oldGold) {
    const ids = q.kind === 'lump_credit' ? q.pieceIds : [q.pieceId]
    for (const id of ids) {
      if (side.get(id) !== 'old') return reject('bad_reference', `old-gold quote names ${id}, which is not an old piece`)
      if (seen.has(id)) return reject('duplicate_piece_quote', `piece ${id} is quoted more than once`)
      seen.add(id)
    }
  }
  for (const q of newPieces) {
    if (side.get(q.pieceId) !== 'new') return reject('bad_reference', `new-piece quote names ${q.pieceId}, which is not a new piece`)
    if (seen.has(q.pieceId)) return reject('duplicate_piece_quote', `piece ${q.pieceId} is quoted more than once`)
    seen.add(q.pieceId)
  }
  return null
}

/** Context the repository supplies so the reducer itself stays free of clocks. */
export interface ApplyContext {
  now: string
}

/**
 * Applies a command, then drops every confirmation whose value no longer matches
 * the field it confirmed. That single rule is what makes "edit clears confirmation"
 * hold for every edit, including ones added later.
 */
export function apply(doc: ExchangeDoc, cmd: Command, ctx: ApplyContext = { now: '' }): Applied | Rejection {
  const r = applyRaw(doc, cmd, ctx)
  if (!r.ok) return r
  return { ok: true, doc: pruneConfirmations(r.doc) }
}

export function pruneConfirmations(doc: ExchangeDoc): ExchangeDoc {
  const current = new Map(materialFields(doc).map((f) => [f.key, f.value]))
  const kept = doc.confirmations.filter((c) => current.get(c.key) === c.value)
  return kept.length === doc.confirmations.length ? doc : { ...doc, confirmations: kept }
}

function applyRaw(doc: ExchangeDoc, cmd: Command, ctx: ApplyContext): Applied | Rejection {
  switch (cmd.type) {
    case 'setLang':
      return { ok: true, doc: { ...doc, lang: cmd.lang } }

    case 'setPeople':
      return { ok: true, doc: { ...doc, people: cmd.people } }

    case 'addPiece': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      if (doc.pieces.some((p) => p.id === cmd.piece.id)) return reject('piece_exists', 'piece already added')
      return { ok: true, doc: { ...doc, pieces: [...doc.pieces, cmd.piece] } }
    }

    case 'updatePiece': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      const i = doc.pieces.findIndex((p) => p.id === cmd.piece.id)
      if (i < 0) return reject('piece_not_found', 'no such piece')
      const pieces = doc.pieces.slice()
      pieces[i] = cmd.piece
      const next = { ...doc, pieces }
      // Changing a piece's side could break a quote that points at it.
      const v = latestVersion(next)
      const bad = v ? checkReferences(next, v.oldGold, v.newPieces) : null
      return bad ?? { ok: true, doc: next }
    }

    case 'removePiece': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      if (!doc.pieces.some((p) => p.id === cmd.pieceId)) return reject('piece_not_found', 'no such piece')
      if (doc.versions.some((v) => pieceIdsUsedBy(v).has(cmd.pieceId))) {
        return reject('piece_in_use', 'a quote still refers to this piece; remove it from the quote first')
      }
      return { ok: true, doc: { ...doc, pieces: doc.pieces.filter((p) => p.id !== cmd.pieceId) } }
    }

    case 'setRate': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      return { ok: true, doc: { ...doc, rate: cmd.rate } }
    }

    case 'editQuote': {
      const v = latestVersion(doc)
      if (!v || v.n !== cmd.n) return reject('version_not_latest', `version ${cmd.n} is not the latest`)
      if (v.termsHash !== null) return reject('version_not_open', `version ${cmd.n} is accepted and frozen`)
      const edited: QuoteVersion = { ...v, ...cmd.patch }
      const bad = checkReferences(doc, edited.oldGold, edited.newPieces)
      if (bad) return bad
      return { ok: true, doc: { ...doc, versions: [...doc.versions.slice(0, -1), edited] } }
    }

    case 'addDraftSet': {
      // Drafts made against an older rev would land stale numbers in a newer quote.
      if (cmd.draftSet.docRev !== doc.rev) return reject('stale_draft', 'drafts were made for an older version of this exchange')
      return { ok: true, doc: { ...doc, drafts: [...doc.drafts, cmd.draftSet] } }
    }

    case 'confirmField': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      const field = materialFields(doc).find((f) => f.key === cmd.key)
      if (!field) return reject('field_not_found', `no field ${cmd.key}`)
      if (field.value !== cmd.value) return reject('field_changed', 'this value changed after it was shown; check it again')
      const others = doc.confirmations.filter((c) => c.key !== cmd.key)
      return { ok: true, doc: { ...doc, confirmations: [...others, { key: cmd.key, value: cmd.value, at: ctx.now, by: cmd.by }] } }
    }

    case 'unconfirmField': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      return { ok: true, doc: { ...doc, confirmations: doc.confirmations.filter((c) => c.key !== cmd.key) } }
    }
  }
}
