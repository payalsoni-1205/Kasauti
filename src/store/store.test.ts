import { beforeEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { apply, ExchangeRepo, KasautiDB, newCommandId, newExchangeDoc, type Piece } from './index'

const clock = { now: () => '2026-12-05T10:00:00.000Z' }

function piece(side: 'old' | 'new', grams = '10.000'): Piece {
  return {
    id: ulid(),
    side,
    description: side === 'old' ? 'old bangle' : 'new chain',
    grossWeight: { value: grams, unit: 'g' },
    netWeight: null,
    nonGold: 'none',
    evidence: [],
  }
}

describe('reducer (pure)', () => {
  it('adds a piece without mutating the input doc', () => {
    const doc = newExchangeDoc(clock)
    const r = apply(doc, { type: 'addPiece', piece: piece('old') })
    expect(r.ok).toBe(true)
    expect(doc.pieces).toHaveLength(0)
  })

  it('rejects a quote naming a piece that does not exist (FK)', () => {
    const doc = newExchangeDoc(clock)
    const r = apply(doc, {
      type: 'editQuote',
      n: 1,
      patch: { oldGold: [{ kind: 'rate_per_gram', pieceId: ulid(), rupeesPerGram: '11800', appliesTo: 'gross' }] },
    })
    expect(r).toMatchObject({ ok: false, code: 'bad_reference' })
  })

  it('rejects an old-gold quote pointing at a new piece', () => {
    const p = piece('new')
    const doc = { ...newExchangeDoc(clock), pieces: [p] }
    const r = apply(doc, {
      type: 'editQuote',
      n: 1,
      patch: { oldGold: [{ kind: 'rate_per_gram', pieceId: p.id, rupeesPerGram: '11800', appliesTo: 'gross' }] },
    })
    expect(r).toMatchObject({ ok: false, code: 'bad_reference' })
  })

  it('refuses to remove a piece a quote still uses', () => {
    const p = piece('old')
    let doc = { ...newExchangeDoc(clock), pieces: [p] }
    const r1 = apply(doc, {
      type: 'editQuote',
      n: 1,
      patch: { oldGold: [{ kind: 'lump_credit', pieceIds: [p.id], rupees: '50000' }] },
    })
    if (!r1.ok) throw new Error(r1.message)
    doc = r1.doc
    expect(apply(doc, { type: 'removePiece', pieceId: p.id })).toMatchObject({ ok: false, code: 'piece_in_use' })
  })

  it('freezes everything once the latest version is accepted', () => {
    const doc = newExchangeDoc(clock)
    const accepted = { ...doc, versions: [{ ...doc.versions[0]!, termsHash: 'abc' }] }
    expect(apply(accepted, { type: 'addPiece', piece: piece('old') })).toMatchObject({ ok: false, code: 'version_not_open' })
    expect(apply(accepted, { type: 'editQuote', n: 1, patch: { otherCharges: [] } })).toMatchObject({
      ok: false,
      code: 'version_not_open',
    })
  })

  it('drops AI drafts made for an older rev', () => {
    const doc = { ...newExchangeDoc(clock), rev: 5 }
    const r = apply(doc, { type: 'addDraftSet', draftSet: { id: ulid(), docRev: 4, createdAt: clock.now(), drafts: [] } })
    expect(r).toMatchObject({ ok: false, code: 'stale_draft' })
  })
})

describe('ExchangeRepo (Dexie)', () => {
  let repo: ExchangeRepo

  beforeEach(async () => {
    const db = new KasautiDB(`test-${ulid()}`)
    repo = new ExchangeRepo(db, clock)
  })

  it('creates, saves and reloads an exchange (survives restart)', async () => {
    const doc = await repo.create()
    const r = await repo.dispatch(doc.id, 0, newCommandId(), { type: 'addPiece', piece: piece('old', '30.000') })
    expect(r.ok).toBe(true)

    const reopened = new ExchangeRepo(new KasautiDB(repo.db.name), clock)
    const loaded = await reopened.get(doc.id)
    expect(loaded?.rev).toBe(1)
    expect(loaded?.pieces[0]?.grossWeight.value).toBe('30.000')
  })

  it('INV-3: rejects a write with a stale rev', async () => {
    const doc = await repo.create()
    await repo.dispatch(doc.id, 0, newCommandId(), { type: 'setLang', lang: 'en' })
    const stale = await repo.dispatch(doc.id, 0, newCommandId(), { type: 'setLang', lang: 'hi' })
    expect(stale).toMatchObject({ ok: false, code: 'stale_rev' })
    expect((await repo.get(doc.id))?.lang).toBe('en')
  })

  it('INV-4: the same command ID twice is a no-op (double tap)', async () => {
    const doc = await repo.create()
    const cmdId = newCommandId()
    const p = piece('old')
    const first = await repo.dispatch(doc.id, 0, cmdId, { type: 'addPiece', piece: p })
    const second = await repo.dispatch(doc.id, 0, cmdId, { type: 'addPiece', piece: p })
    expect(first).toMatchObject({ ok: true, duplicate: false })
    expect(second).toMatchObject({ ok: true, duplicate: true })
    const loaded = await repo.get(doc.id)
    expect(loaded?.pieces).toHaveLength(1)
    expect(loaded?.rev).toBe(1)
  })

  it('never writes an invalid doc (negative weight, money as number)', async () => {
    const doc = await repo.create()
    const neg = await repo.dispatch(doc.id, 0, newCommandId(), { type: 'addPiece', piece: piece('old', '-5') })
    expect(neg).toMatchObject({ ok: false, code: 'invalid_doc' })

    const bad = { ...piece('old'), grossWeight: { value: 10 as unknown as string, unit: 'g' as const } }
    const num = await repo.dispatch(doc.id, 0, newCommandId(), { type: 'addPiece', piece: bad })
    expect(num).toMatchObject({ ok: false, code: 'invalid_doc' })

    expect((await repo.get(doc.id))?.rev).toBe(0)
  })

  it('a rejected command leaves the doc unchanged and can be retried with a fresh ID', async () => {
    const doc = await repo.create()
    const cmdId = newCommandId()
    const r = await repo.dispatch(doc.id, 0, cmdId, { type: 'removePiece', pieceId: ulid() })
    expect(r).toMatchObject({ ok: false, code: 'piece_not_found' })
    // Rejected commands are not recorded, so the same ID may be reused after fixing input.
    const ok = await repo.dispatch(doc.id, 0, cmdId, { type: 'setLang', lang: 'en' })
    expect(ok).toMatchObject({ ok: true, duplicate: false })
  })

  it('lists exchanges newest first and deletes one with its command history', async () => {
    const a = await repo.create()
    const later = new ExchangeRepo(repo.db, { now: () => '2026-12-05T11:00:00.000Z' })
    const b = await later.create()
    expect((await repo.list()).map((x) => x.id)).toEqual([b.id, a.id])
    await repo.dispatch(a.id, 0, newCommandId(), { type: 'setLang', lang: 'en' })
    await repo.remove(a.id)
    expect(await repo.get(a.id)).toBeNull()
    expect(await repo.db.commands.where('docId').equals(a.id).count()).toBe(0)
  })
})
