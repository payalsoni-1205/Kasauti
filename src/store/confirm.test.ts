import { beforeEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { goldenCaseCommands } from '../screens/entry/golden'
import { apply, confirmationState, ExchangeRepo, KasautiDB, missingForBreakdown, newCommandId, newExchangeDoc, type ExchangeDoc } from './index'

const clock = { now: () => '2026-12-05T10:00:00.000Z' }
const ctx = { now: clock.now() }

function golden(): ExchangeDoc {
  let doc = newExchangeDoc(clock)
  for (const c of goldenCaseCommands(clock.now())) {
    const r = apply(doc, c, ctx)
    if (!r.ok) throw new Error(r.message)
    doc = r.doc
  }
  return doc
}

function confirmAll(doc: ExchangeDoc): ExchangeDoc {
  for (const f of confirmationState(doc).fields) {
    const r = apply(doc, { type: 'confirmField', key: f.key, value: f.value, by: 'owner' }, ctx)
    if (!r.ok) throw new Error(r.message)
    doc = r.doc
  }
  return doc
}

describe('golden case', () => {
  it('has every field the breakdown needs', () => {
    expect(missingForBreakdown(golden())).toEqual([])
  })

  it('lists 14 material fields, none confirmed at first', () => {
    const s = confirmationState(golden())
    // rate + 3 pieces × (weight, made-of, purity) + 2 deductions + making + GST + 3 shop totals
    expect(s.fields.map((f) => f.key.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, 'ID'))).toEqual([
      'rate.price',
      'piece.ID.grossWeight',
      'piece.ID.nonGold',
      'piece.ID.evidence.ID.fineness',
      'piece.ID.grossWeight',
      'piece.ID.nonGold',
      'piece.ID.evidence.ID.fineness',
      'piece.ID.grossWeight',
      'piece.ID.nonGold',
      'piece.ID.evidence.ID.fineness',
      'quote.old.ID.deductionPct',
      'quote.old.ID.deductionPct',
      'quote.new.ID.making',
      'quote.gst',
      'quote.shop.billTotal',
      'quote.shop.credit',
      'quote.shop.cash',
    ])
    expect(s.count).toBe(0)
    expect(s.all).toBe(false)
  })

  it('is fully confirmed after every field is confirmed', () => {
    const s = confirmationState(confirmAll(golden()))
    expect(s.all).toBe(true)
    expect(s.count).toBe(s.fields.length)
  })
})

describe('edit clears confirmation (TEST-43/44)', () => {
  it('changing a weight clears only that weight', () => {
    const doc = confirmAll(golden())
    const necklace = doc.pieces.find((p) => p.description === 'necklace')!
    const r = apply(doc, { type: 'updatePiece', piece: { ...necklace, grossWeight: { value: '14', unit: 'g' } } }, ctx)
    if (!r.ok) throw new Error(r.message)
    const s = confirmationState(r.doc)
    const changed = s.fields.filter((f) => f.state === 'unconfirmed')
    expect(changed.map((f) => f.key)).toEqual([`piece.${necklace.id}.grossWeight`])
    expect(s.all).toBe(false)
  })

  it('changing a value and changing it back still needs a fresh confirmation', () => {
    let doc = confirmAll(golden())
    const p = doc.pieces[0]!
    for (const v of ['31', '30']) {
      const r = apply(doc, { type: 'updatePiece', piece: { ...doc.pieces[0]!, grossWeight: { value: v, unit: 'g' } } }, ctx)
      if (!r.ok) throw new Error(r.message)
      doc = r.doc
    }
    expect(confirmationState(doc).fields.find((f) => f.key === `piece.${p.id}.grossWeight`)?.state).toBe('unconfirmed')
  })

  it('changing the deduction basis (value → weight) clears it even though the % is the same', () => {
    const doc = confirmAll(golden())
    const v = doc.versions[0]!
    const oldGold = v.oldGold.map((q) => (q.kind === 'fineness_deduction' ? { ...q, deductionBase: 'weight' as const } : q))
    const r = apply(doc, { type: 'editQuote', n: 1, patch: { oldGold } }, ctx)
    if (!r.ok) throw new Error(r.message)
    expect(confirmationState(r.doc).fields.filter((f) => f.state === 'unconfirmed')).toHaveLength(2)
  })

  it('changing a purity source (shop → invoice) clears that purity', () => {
    const doc = confirmAll(golden())
    const p = doc.pieces[0]!
    const r = apply(doc, { type: 'updatePiece', piece: { ...p, evidence: [{ ...p.evidence[0]!, kind: 'invoice' }] } }, ctx)
    if (!r.ok) throw new Error(r.message)
    expect(confirmationState(r.doc).count).toBe(confirmationState(doc).count - 1)
  })

  it('review finding 1: toggling only "rate includes GST" clears the rate confirmation and nothing else', () => {
    const doc = confirmAll(golden())
    const before = confirmationState(doc)
    const r = apply(doc, { type: 'setRate', rate: { ...doc.rate!, taxIncluded: !doc.rate!.taxIncluded } }, ctx)
    if (!r.ok) throw new Error(r.message)
    const after = confirmationState(r.doc)
    expect(after.fields.filter((f) => f.state === 'unconfirmed').map((f) => f.key)).toEqual(['rate.price'])
    expect(after.count).toBe(before.count - 1)
    // and the screen shows the tax treatment beside the rate
    expect(after.fields[0]!.note?.en).toContain('includes GST')
    expect(before.fields[0]!.note?.en).toContain('excludes GST')
  })

  it('changing the rate source or the sample flag also needs a fresh confirmation', () => {
    for (const change of [{ source: 'IBJA' }, { synthetic: false }]) {
      const doc = confirmAll(golden())
      const r = apply(doc, { type: 'setRate', rate: { ...doc.rate!, ...change } }, ctx)
      if (!r.ok) throw new Error(r.message)
      expect(confirmationState(r.doc).fields.find((f) => f.key === 'rate.price')?.state).toBe('unconfirmed')
    }
  })

  it('confirming with an out-of-date value is refused (screen showed 40, value is now 14)', () => {
    const doc = golden()
    const necklace = doc.pieces.find((p) => p.description === 'necklace')!
    const r = apply(doc, { type: 'updatePiece', piece: { ...necklace, grossWeight: { value: '14', unit: 'g' } } }, ctx)
    if (!r.ok) throw new Error(r.message)
    expect(apply(r.doc, { type: 'confirmField', key: `piece.${necklace.id}.grossWeight`, value: '40', by: 'owner' }, ctx)).toMatchObject({
      ok: false,
      code: 'field_changed',
    })
  })

  it('confirming an unknown field is refused', () => {
    expect(apply(golden(), { type: 'confirmField', key: 'piece.nope.grossWeight', value: '1', by: 'owner' }, ctx)).toMatchObject({ ok: false, code: 'field_not_found' })
  })

  it('removing a piece removes its confirmations', () => {
    let doc = newExchangeDoc(clock)
    const id = ulid()
    for (const c of [
      { type: 'addPiece' as const, piece: { id, side: 'old' as const, description: '', grossWeight: { value: '5', unit: 'g' as const }, netWeight: null, nonGold: 'none' as const, evidence: [] } },
      { type: 'confirmField' as const, key: `piece.${id}.grossWeight`, value: '5', by: 'owner' as const },
      { type: 'removePiece' as const, pieceId: id },
    ]) {
      const r = apply(doc, c, ctx)
      if (!r.ok) throw new Error(r.message)
      doc = r.doc
    }
    expect(doc.confirmations).toEqual([])
  })

  it('unconfirm works and records who confirmed', () => {
    const doc = confirmAll(golden())
    expect(doc.confirmations.every((c) => c.by === 'owner' && c.at === clock.now())).toBe(true)
    const r = apply(doc, { type: 'unconfirmField', key: 'quote.gst' }, ctx)
    expect(r.ok && confirmationState(r.doc).all).toBe(false)
  })
})

describe('through the repository', () => {
  let repo: ExchangeRepo
  beforeEach(() => {
    repo = new ExchangeRepo(new KasautiDB(`c-${ulid()}`), clock)
  })

  it('golden case entered, confirmed, and still confirmed after restart', async () => {
    let doc = await repo.create()
    for (const c of [...goldenCaseCommands(clock.now())]) {
      const r = await repo.dispatch(doc.id, doc.rev, newCommandId(), c)
      if (!r.ok) throw new Error(r.message)
      doc = r.doc
    }
    for (const f of confirmationState(doc).fields) {
      const r = await repo.dispatch(doc.id, doc.rev, newCommandId(), { type: 'confirmField', key: f.key, value: f.value, by: 'owner' })
      if (!r.ok) throw new Error(r.message)
      doc = r.doc
    }
    const reopened = await new ExchangeRepo(new KasautiDB(repo.db.name), clock).get(doc.id)
    expect(confirmationState(reopened!).all).toBe(true)
  })

  it('loads a doc saved before confirmations existed', async () => {
    const legacy = newExchangeDoc(clock) as Partial<ExchangeDoc>
    delete legacy.confirmations
    await repo.db.docs.add({ id: legacy.id!, updatedAt: clock.now(), doc: legacy as ExchangeDoc })
    expect((await repo.get(legacy.id!))?.confirmations).toEqual([])
    const r = await repo.dispatch(legacy.id!, 0, newCommandId(), { type: 'setLang', lang: 'en' })
    expect(r.ok).toBe(true)
  })
})
