/**
 * Test helpers: build a confirmed ExchangeDoc the same way the app does
 * (through B's reducer), from a short case description.
 */
import { ulid } from 'ulid'
import { apply, confirmationState, newExchangeDoc, type Command, type ExchangeDoc, type NewPieceQuote, type OldGoldQuote, type Piece, type QuoteVersion } from '../store'

export const NOW = '2026-12-06T10:00:00.000Z'
const ctx = { now: NOW }

export interface CasePiece { key: string; side: 'old' | 'new'; gross: string; net: string | null; nonGold: Piece['nonGold']; fineness: string[] }
export type CaseOld =
  | { kind: 'fineness_deduction'; piece: string; pct: string }
  | { kind: 'rate_per_gram'; piece: string; rpg: string; appliesTo: 'gross' | 'net' }
  | { kind: 'lump_credit'; pieces: string[]; rupees: string }
export interface CaseNew { piece: string; grpg: string | null; making: { kind: 'pct_of_gold' | 'per_gram' | 'lump'; val: string }; wastage: string | null }
export interface Case {
  id: string
  note: string
  rate: { price: string; per: string; ppt: string; taxIncluded: boolean }
  pieces: CasePiece[]
  old: CaseOld[]
  new: CaseNew[]
  gst: { kind: 'pct'; pct: string } | { kind: 'billed_amount'; rupees: string } | { kind: 'included_unknown' }
  other: string[]
  shop: { billTotal?: string; credit?: string; cash?: string }
}

export function run(doc: ExchangeDoc, cmds: Command[]): ExchangeDoc {
  for (const c of cmds) {
    const r = apply(doc, c, ctx)
    if (!r.ok) throw new Error(`${c.type}: ${r.message}`)
    doc = r.doc
  }
  return doc
}

export function confirmAll(doc: ExchangeDoc): ExchangeDoc {
  return run(doc, confirmationState(doc).fields.map((f) => ({ type: 'confirmField' as const, key: f.key, value: f.value, by: 'owner' as const })))
}

/** Builds the case as store commands. Returns the doc (unconfirmed) and the piece ids by key. */
export function buildCase(c: Case): { doc: ExchangeDoc; ids: Map<string, string> } {
  const ids = new Map(c.pieces.map((p) => [p.key, ulid()]))
  const id = (k: string) => ids.get(k)!
  const pieces: Piece[] = c.pieces.map((p) => ({
    id: id(p.key),
    side: p.side,
    description: p.key,
    grossWeight: { value: p.gross, unit: 'g' },
    netWeight: p.net === null ? null : { value: p.net, unit: 'g', basis: 'shop_stated' },
    nonGold: p.nonGold,
    evidence: p.fineness.map((ppt, i) => ({
      id: ulid(), kind: i === 0 ? 'shop_declared' : 'old_hallmark', finenessPpt: ppt, date: null, method: null, source: 'test', simulated: false, enteredBy: 'jeweller',
    })),
  }))
  const oldGold: OldGoldQuote[] = c.old.map((q) =>
    q.kind === 'fineness_deduction' ? { kind: q.kind, pieceId: id(q.piece), deductionPct: q.pct, deductionBase: 'value' }
      : q.kind === 'rate_per_gram' ? { kind: q.kind, pieceId: id(q.piece), rupeesPerGram: q.rpg, appliesTo: q.appliesTo }
        : { kind: q.kind, pieceIds: q.pieces.map(id), rupees: q.rupees },
  )
  const newPieces: NewPieceQuote[] = c.new.map((q) => ({
    pieceId: id(q.piece),
    goldRupeesPerGram: q.grpg,
    making: q.making.kind === 'pct_of_gold' ? { kind: 'pct_of_gold', pct: q.making.val } : { kind: q.making.kind, rupees: q.making.val },
    wastagePctOfWeight: q.wastage,
  }))
  const gst: QuoteVersion['gst'] = c.gst.kind === 'pct' ? { kind: 'pct', pct: c.gst.pct, base: 'gold_plus_making' } : c.gst
  const doc = run(newExchangeDoc({ now: () => NOW }), [
    { type: 'setRate', rate: { price: c.rate.price, weightBasisGrams: c.rate.per, finenessBasisPpt: c.rate.ppt, taxIncluded: c.rate.taxIncluded, source: 'test', observedAt: NOW, synthetic: true } },
    ...pieces.map((piece) => ({ type: 'addPiece' as const, piece })),
    { type: 'editQuote', n: 1, patch: { oldGold, newPieces, gst, otherCharges: c.other.map((r, i) => ({ label: `charge ${i + 1}`, rupees: r })), shopQuoted: c.shop } },
  ])
  return { doc, ids }
}
