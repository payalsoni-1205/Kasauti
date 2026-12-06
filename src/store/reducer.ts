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
import { confirmationState, materialFields, missingForBreakdown } from './fields'
import { termsText } from '../records/seal'
import { computeBreakdown } from '../engine/compute'
import type { DraftSet, ExchangeDoc, ExchangeEvent, NewPieceQuote, OldGoldQuote, Piece, QuoteVersion, RateSnapshot, Role } from './types'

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
  /** Accept version n: freezes it with its seal. `terms`/`termsHash` come from records/prepareSeal; the repository re-checks the hash. */
  | { type: 'accept'; n: number; terms: string; termsHash: string; by: Role; eventId: string }
  /** After acceptance: start version n+1 as an editable copy. The accepted version stays frozen. */
  | { type: 'reviseQuote' }
  /** Custody, payments, jeweller acknowledgement, walk-away (task 3-B1). */
  | { type: 'recordEvent'; event: ExchangeEvent }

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
  | 'not_ready_to_accept'
  | 'seal_mismatch'
  | 'already_accepted'
  | 'not_accepted'
  | 'duplicate_event'
  | 'event_not_allowed'
  | 'cash_unknown'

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

    case 'accept': {
      const v = latestVersion(doc)
      if (!v || v.n !== cmd.n) return reject('version_not_latest', `version ${cmd.n} is not the latest`)
      if (v.termsHash !== null) return reject('already_accepted', `version ${cmd.n} is already accepted`)
      if (!confirmationState(doc).all || missingForBreakdown(doc).length > 0) return reject('not_ready_to_accept', 'every value must be entered and confirmed first')
      if (doc.events.some((e) => e.type === 'walked_away')) return reject('event_not_allowed', 'this exchange was closed (walked away)')
      // Decision (team to confirm): accepting means agreeing to a final amount, so the cash must be known.
      const b = computeBreakdown(doc)
      if (b.status !== 'ok') return reject('not_ready_to_accept', 'the breakdown is not available')
      if (b.breakdown.totals.cash.status !== 'ok') return reject('cash_unknown', 'the final cash amount cannot be worked out (e.g. GST amount unknown); get the missing amount from the shop first')
      // The seal must be exactly the terms as they are now (the hash itself is checked by the repository).
      if (cmd.terms !== termsText(doc, cmd.n)) return reject('seal_mismatch', 'the terms changed after the seal was made; try again')
      if (doc.events.some((e) => e.id === cmd.eventId)) return reject('duplicate_event', 'already recorded')
      const sealedV = { ...v, termsHash: cmd.termsHash, sealed: { terms: cmd.terms } }
      const event: ExchangeEvent = { id: cmd.eventId, at: ctx.now, type: 'accepted', n: v.n, termsHash: cmd.termsHash, by: cmd.by }
      return { ok: true, doc: { ...doc, versions: [...doc.versions.slice(0, -1), sealedV], events: [...doc.events, event] } }
    }

    case 'reviseQuote': {
      const v = latestVersion(doc)
      if (!v || v.termsHash === null) return reject('not_accepted', 'the latest version is still open; edit it directly')
      const next: QuoteVersion = { ...v, n: v.n + 1, parentN: v.n, createdAt: ctx.now, termsHash: null, sealed: null }
      return { ok: true, doc: { ...doc, versions: [...doc.versions, next] } }
    }

    case 'recordEvent': {
      const e = cmd.event
      if (doc.events.some((x) => x.id === e.id)) return reject('duplicate_event', 'already recorded')
      const v = latestVersion(doc)
      const acceptedLatest = !!v && v.termsHash !== null && doc.events.some((x) => x.type === 'accepted' && x.n === v.n)
      const notAllowed = (m: string) => reject('event_not_allowed', m)
      // Walking away closes the exchange; only a refund (e.g. of an advance) may still be recorded.
      if (doc.events.some((x) => x.type === 'walked_away') && !(e.type === 'payment' && e.kind === 'refund')) return notAllowed('this exchange was closed (walked away)')
      switch (e.type) {
        case 'accepted':
          return notAllowed('use accept')
        case 'jeweller_ack': {
          const tv = doc.versions.find((x) => x.n === e.n)
          if (!tv || tv.termsHash === null) return notAllowed('that version is not accepted')
          if (v!.n !== e.n) return notAllowed('a newer version exists')
          if (e.termsHash !== tv.termsHash) return notAllowed('the jeweller saw different terms') // INV-5
          break
        }
        case 'surrendered': {
          if (!acceptedLatest) return notAllowed('accept the terms before handing over gold') // INV-11
          if (!e.pieceIds.length || e.pieceIds.some((id) => doc.pieces.find((p) => p.id === id)?.side !== 'old')) return notAllowed('only old pieces are handed over')
          const already = new Set(doc.events.flatMap((x) => (x.type === 'surrendered' ? x.pieceIds : [])))
          if (new Set(e.pieceIds).size !== e.pieceIds.length || e.pieceIds.some((id) => already.has(id))) return notAllowed('that piece was already handed over')
          break
        }
        case 'inspected':
        case 'test_consented':
          if (!e.pieceIds.length || e.pieceIds.some((id) => !doc.pieces.some((p) => p.id === id))) return notAllowed('unknown piece')
          break
        case 'payment':
          if (e.kind === 'final') {
            if (!acceptedLatest || e.n !== v!.n) return notAllowed('the final payment needs the accepted latest version')
            if (doc.events.some((x) => x.type === 'payment' && x.kind === 'final' && x.n === e.n)) return notAllowed('the final payment is already recorded')
          }
          break
        case 'walked_away': {
          if (doc.events.some((x) => x.type === 'walked_away')) return notAllowed('already recorded')
          const old = doc.pieces.filter((p) => p.side === 'old').map((p) => p.id)
          const given = new Set(doc.events.flatMap((x) => (x.type === 'surrendered' ? x.pieceIds : [])))
          if (old.length > 0 && old.every((id) => given.has(id))) return notAllowed('all old gold was already handed over')
          break
        }
      }
      return { ok: true, doc: { ...doc, events: [...doc.events, e] } }
    }

    case 'unconfirmField': {
      if (!quoteIsOpen(doc)) return reject('version_not_open', 'the latest quote is accepted; revise it first')
      return { ok: true, doc: { ...doc, confirmations: doc.confirmations.filter((c) => c.key !== cmd.key) } }
    }
  }
}
