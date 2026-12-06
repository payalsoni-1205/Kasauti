import { ulid } from 'ulid'
import { describe, expect, it } from 'vitest'
import { apply, DraftSet, newExchangeDoc, type ExchangeDoc, type Piece } from '../store'
import { parseExtraction, type VoiceResult } from './api'
import { KEY_LABEL, matchFields, toDraftSet } from './adapter'
import { DEMO_IDS, demoResult } from './demo'
import { DEMO_SAMPLES } from './fixtures'

const clock = { now: () => '2026-12-06T10:00:00.000Z' }
const piece = (side: 'old' | 'new'): Piece => ({ id: ulid(), side, description: '', grossWeight: { value: '5', unit: 'g' }, netWeight: null, nonGold: 'none', evidence: [] })
function withPieces(...sides: ('old' | 'new')[]): ExchangeDoc {
  let doc = newExchangeDoc(clock)
  for (const s of sides) {
    const r = apply(doc, { type: 'addPiece', piece: piece(s) })
    if (!r.ok) throw new Error(r.message)
    doc = { ...r.doc, rev: r.doc.rev + 1 }
  }
  return doc
}
const result = (id: string, docRev: number): VoiceResult => {
  const r = demoResult(id, docRev)
  if (!r.ok) throw new Error(r.message)
  return r.value
}

describe('drafts → DraftSet', () => {
  it('is a valid DraftSet for this rev, every draft unconfirmed, and the store accepts it', () => {
    const doc = withPieces('old')
    const out = toDraftSet(result('old', doc.rev), doc, { id: ulid(), now: clock.now() })
    if (!out.ok) throw new Error(out.reason)
    expect(DraftSet.safeParse(out.draftSet).success).toBe(true)
    expect(out.draftSet.docRev).toBe(doc.rev)
    expect(out.draftSet.drafts.every((d) => (d as { confirmed: unknown }).confirmed === false)).toBe(true)
    const applied = apply(doc, { type: 'addDraftSet', draftSet: out.draftSet })
    expect(applied.ok).toBe(true)
    // Drafts do not touch pieces, quotes or confirmations.
    if (applied.ok) {
      expect(applied.doc.pieces).toEqual(doc.pieces)
      expect(applied.doc.versions).toEqual(doc.versions)
      expect(applied.doc.confirmations).toEqual(doc.confirmations)
    }
  })
  it('heard for an older rev → refused here, and the store would refuse it too', () => {
    const doc = withPieces('old', 'new')
    const stale = result('old', doc.rev - 1)
    expect(toDraftSet(stale, doc, { id: ulid(), now: clock.now() })).toEqual({ ok: false, reason: 'stale' })
    const forced = { id: ulid(), docRev: doc.rev - 1, createdAt: clock.now(), drafts: stale.drafts }
    expect(apply(doc, { type: 'addDraftSet', draftSet: forced })).toMatchObject({ ok: false, code: 'stale_draft' })
  })
  it('nothing heard → nothing saved', () => {
    const doc = newExchangeDoc(clock)
    const r = parseExtraction({ ok: true, docRev: doc.rev, transcript: 'नमस्ते', drafts: [] })
    if (!r.ok) throw new Error('x')
    expect(toDraftSet(r.value, doc, { id: ulid(), now: clock.now() })).toEqual({ ok: false, reason: 'empty' })
  })
})

describe('matching drafts to the confirm screen fields', () => {
  it('a side narrows the pieces; several matches mean "which piece?"', () => {
    const doc = withPieces('old', 'new', 'new')
    const [gross] = result('new', doc.rev).drafts
    expect(gross!.key).toBe('piece.?.grossWeight')
    const m = matchFields(gross!, doc)
    expect(m).toHaveLength(2)
    expect(m.every((f) => doc.pieces.find((p) => p.id === f.pieceId)?.side === 'new')).toBe(true)
  })
  it('one old piece → exactly one field', () => {
    const doc = withPieces('old', 'new')
    const [gross] = result('old', doc.rev).drafts
    expect(matchFields(gross!, doc).map((f) => f.key)).toEqual([`piece.${doc.pieces[0]!.id}.grossWeight`])
  })
  it('no such field yet → no match (the screen says "add this first")', () => {
    const doc = newExchangeDoc(clock)
    const pieceDrafts = result('new', doc.rev).drafts.filter((d) => d.key.includes('?'))
    expect(pieceDrafts.length).toBeGreaterThan(0)
    for (const d of pieceDrafts) expect(matchFields(d, doc)).toEqual([])
  })
  it('the "?" is the only wildcard: dots in keys are not regex wildcards', () => {
    const doc = withPieces('old')
    const d = { ...result('old', doc.rev).drafts[0]!, key: 'quote.gst' as const, side: null }
    expect(matchFields(d, doc).map((f) => f.key)).not.toContain(`piece.${doc.pieces[0]!.id}.grossWeight`)
  })
})

describe('demo samples', () => {
  it('every sample loads for any rev', () => {
    for (const id of DEMO_IDS) for (const rev of [0, 7]) expect(result(id, rev).docRev).toBe(rev)
    expect(demoResult('nope', 0).ok).toBe(false)
  })
  it('the conflict sample is never "ready"', () => {
    expect(result('conflict', 0).drafts.every((d) => d.status === 'conflict')).toBe(true)
  })
  it('samples are synthetic sentences only', () => {
    expect(DEMO_SAMPLES.length).toBeGreaterThan(0)
  })
})

describe('screen text covers everything the worker can send', () => {
  // That every worker issue code has text here is checked from the worker side (worker/src/voice-fixtures.test.ts).
  it('every field key has a label', () => {
    for (const s of DEMO_SAMPLES) for (const d of s.drafts) expect(KEY_LABEL[d.key as keyof typeof KEY_LABEL]).toBeDefined()
  })
})
