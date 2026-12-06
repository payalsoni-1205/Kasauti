import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { apply, confirmationState, ExchangeDoc, ExchangeRepo, KasautiDB, newCommandId, newExchangeDoc, type Command } from '../../store'
import { changedSinceHeard, fieldValues, latestDrafts, planFill, readDraft, type VoiceDraft } from './drafts'
import { goldenCaseCommands } from './golden'

const ctx = { now: '2026-12-06T10:00:00.000Z' }
const run = (doc: ExchangeDoc, ...cmds: Command[]) => {
  for (const c of cmds) {
    const r = apply(doc, c, ctx)
    if (!r.ok) throw new Error(`${c.type}: ${r.message}`)
    doc = { ...r.doc, rev: doc.rev + 1 }
  }
  return doc
}
const golden = () => run(newExchangeDoc({ now: () => ctx.now }), ...goldenCaseCommands(ctx.now))
const confirmAll = (d: ExchangeDoc) => run(d, ...confirmationState(d).fields.map((f) => ({ type: 'confirmField' as const, key: f.key, value: f.value, by: 'owner' as const })))
const draft = (p: Partial<VoiceDraft>): VoiceDraft => ({ id: `q${Math.random()}`, key: 'quote.gst', value: '3', unit: 'pct', kind: 'pct', status: 'ready', issues: [], ...p })
const withDrafts = (doc: ExchangeDoc, drafts: unknown[]) => run(doc, { type: 'addDraftSet', draftSet: { id: ulid(), docRev: doc.rev, createdAt: ctx.now, drafts } })
const pieceBy = (d: ExchangeDoc, desc: string) => d.pieces.find((p) => p.description === desc)!

describe('reading stored drafts', () => {
  it('drops malformed drafts instead of repairing them', () => {
    expect(readDraft(draft({}))).not.toBeNull()
    for (const bad of [null, 'x', [], { ...draft({}), value: '1,000' }, { ...draft({}), value: '१०' }, { ...draft({}), value: 3 }, { ...draft({}), unit: 'tola' }, { ...draft({}), status: 'confirmed' }, { ...draft({}), confirmed: true }])
      expect(readDraft(bad)).toBeNull()
  })

  it('latestDrafts reads only the newest set and counts dropped ones', () => {
    const d = withDrafts(withDrafts(golden(), [draft({ value: '5' })]), [draft({}), { bad: true }])
    const l = latestDrafts(d)!
    expect(l.drafts.map((x) => x.value)).toEqual(['3'])
    expect(l.dropped).toBe(1)
    expect(l.outdated).toBe(false)
  })
})

describe('rule 5: only ready drafts fill, and filling never confirms', () => {
  it('a ready GST draft fills and leaves the value unconfirmed', () => {
    const d0 = confirmAll(golden())
    const d = withDrafts(d0, [draft({ value: '5' })])
    const p = planFill(d, latestDrafts(d)!.drafts[0]!, 'quote.gst', false)
    expect(p).toMatchObject({ ok: true, replaces: true, current: '3' })
    const after = run(d, (p as { cmd: Command }).cmd)
    const gst = confirmationState(after).fields.find((f) => f.key === 'quote.gst')!
    expect(gst.number).toBe('5')
    expect(gst.state).toBe('unconfirmed')
  })
})

describe('rule 6: conflict / review never fill', () => {
  it.each(['conflict', 'review'] as const)('%s → not_ready, no command', (status) => {
    const d = withDrafts(golden(), [draft({ status, value: '18' })])
    expect(planFill(d, latestDrafts(d)!.drafts[0]!, 'quote.gst', false)).toEqual({ ok: false, reason: 'not_ready' })
  })
})

describe('rule 7: outdated sets never overwrite', () => {
  it('a change after the set makes it outdated; it may fill an empty field but not replace one', () => {
    const base = run(newExchangeDoc({ now: () => ctx.now }), ...goldenCaseCommands(ctx.now).slice(0, 4))
    const d1 = withDrafts(base, [draft({ value: '3' }), draft({ key: 'quote.shop.billTotal', value: '595977', unit: 'rupees', kind: undefined })])
    const d2 = run(d1, { type: 'setLang', lang: 'en' }) // any later change
    const l = latestDrafts(d2)!
    expect(l.outdated).toBe(true)
    // GST box currently "included_unknown" → no number → empty → may fill
    expect(planFill(d2, l.drafts[0]!, 'quote.gst', l.outdated)).toMatchObject({ ok: true, replaces: false })
    const d3 = run(d2, { type: 'editQuote', n: 1, patch: { shopQuoted: { billTotal: '600000' } } })
    const l3 = latestDrafts(d3)!
    expect(planFill(d3, l3.drafts[1]!, 'quote.shop.billTotal', l3.outdated)).toEqual({ ok: false, reason: 'would_overwrite' })
  })

  it('fills from the set itself do not make it outdated (counted by the screen)', () => {
    const d1 = withDrafts(golden(), [draft({ value: '5' }), draft({ key: 'quote.shop.billTotal', value: '600000', unit: 'rupees', kind: undefined })])
    const p = planFill(d1, latestDrafts(d1)!.drafts[0]!, 'quote.gst', false)
    const d2 = run(d1, (p as { cmd: Command }).cmd)
    expect(latestDrafts(d2, 1)!.outdated).toBe(false)
    expect(latestDrafts(d2, 0)!.outdated).toBe(true) // after a reload: safe side
    expect(planFill(d2, latestDrafts(d2, 1)!.drafts[1]!, 'quote.shop.billTotal', false)).toMatchObject({ ok: true, replaces: true, current: '595977' })
  })

  it('a stale screen cannot write: the store rejects an old rev', async () => {
    const repo = new ExchangeRepo(new KasautiDB(`v-${ulid()}`), { now: () => ctx.now })
    let doc = await repo.create()
    for (const c of goldenCaseCommands(ctx.now)) {
      const r = await repo.dispatch(doc.id, doc.rev, newCommandId(), c)
      if (!r.ok) throw new Error(r.message)
      doc = r.doc
    }
    const saved = await repo.dispatch(doc.id, doc.rev, newCommandId(), { type: 'addDraftSet', draftSet: { id: ulid(), docRev: doc.rev, createdAt: ctx.now, drafts: [draft({ value: '5' })] } })
    if (!saved.ok) throw new Error('save')
    const screen = saved.doc
    await repo.dispatch(doc.id, screen.rev, newCommandId(), { type: 'setLang', lang: 'en' }) // another tab
    const p = planFill(screen, latestDrafts(screen)!.drafts[0]!, 'quote.gst', false)
    const r = await repo.dispatch(doc.id, screen.rev, newCommandId(), (p as { cmd: Command }).cmd)
    expect(r).toMatchObject({ ok: false, code: 'stale_rev' })
  })

  it('a DraftSet made for an older rev cannot even be saved', () => {
    const d = golden()
    const r = apply(d, { type: 'addDraftSet', draftSet: { id: ulid(), docRev: d.rev - 1, createdAt: ctx.now, drafts: [] } }, ctx)
    expect(r).toMatchObject({ ok: false, code: 'stale_draft' })
  })
})

describe('Astra review 6 Dec', () => {
  const rateDraft = (perGrams: string) => draft({ key: 'rate.price', unit: 'rupees', value: '14100', kind: undefined, basis: { perGrams, finenessPpt: null, taxIncluded: null } })
  it('same price, different weight basis is NOT "the same": replacement shows both bases', () => {
    const d = golden() // ₹14,100 per 1 g
    const p = planFill(withDrafts(d, [rateDraft('10')]), rateDraft('10'), 'rate.price', false)
    expect(p).toMatchObject({ ok: true, replaces: true })
    if (!p.ok) return
    expect(p.before!.note!.en).toContain('per 1 g')
    expect(p.after.note!.en).toContain('per 10 g')
    const shopRate = run(d, { type: 'setRate', rate: { ...d.rate!, source: 'shop (voice)', synthetic: false } })
    expect(planFill(withDrafts(shopRate, [rateDraft('1')]), rateDraft('1'), 'rate.price', false)).toEqual({ ok: false, reason: 'same_value' })
    // same number + basis but a sample rate vs the shop's own: provenance changes, so it is shown, not hidden
    expect(planFill(withDrafts(d, [rateDraft('1')]), rateDraft('1'), 'rate.price', false)).toMatchObject({ ok: true, replaces: true })
  })
  it('cash pay vs receive with the same number is a real change, and the sign is kept', () => {
    const d = run(golden(), { type: 'editQuote', n: 1, patch: { shopQuoted: { cash: '500' } } })
    const c = draft({ key: 'quote.shop.cash', unit: 'rupees', value: '500', kind: undefined, direction: 'to_family' })
    const p = planFill(withDrafts(d, [c]), c, 'quote.shop.cash', false)
    expect(p).toMatchObject({ ok: true, replaces: true })
    if (p.ok) expect([p.before!.number, p.after.number]).toEqual(['500', '-500'])
  })
  it('rule 7 as implemented: 10 → 12 → 10 counts as unchanged (current value equals what was heard against)', () => {
    const saved = withDrafts(golden(), [draft({ value: '5' })])
    const baseline = fieldValues(saved)
    const back = run(saved, { type: 'editQuote', n: 1, patch: { gst: { kind: 'pct', pct: '18', base: 'gold_plus_making' } } }, { type: 'editQuote', n: 1, patch: { gst: { kind: 'pct', pct: '3', base: 'gold_plus_making' } } })
    expect(changedSinceHeard(back, 'quote.gst', baseline, true)).toBe(false)
  })
})

describe('rule 7 per field: confirming is not a change, typing is', () => {
  it('after saving, confirming a field keeps it replaceable; typing a new value blocks it', () => {
    const saved = withDrafts(golden(), [draft({ value: '5' })])
    const baseline = fieldValues(saved)
    const confirmed = run(saved, { type: 'confirmField', key: 'quote.gst', value: 'pct:3', by: 'owner' })
    expect(changedSinceHeard(confirmed, 'quote.gst', baseline, true)).toBe(false)
    expect(planFill(confirmed, draft({ value: '5' }), 'quote.gst', false)).toMatchObject({ ok: true, replaces: true })
    const typed = run(saved, { type: 'editQuote', n: 1, patch: { gst: { kind: 'pct', pct: '18', base: 'gold_plus_making' } } })
    expect(changedSinceHeard(typed, 'quote.gst', baseline, true)).toBe(true)
    expect(planFill(typed, draft({ value: '5' }), 'quote.gst', true)).toEqual({ ok: false, reason: 'would_overwrite' })
    // other fields unaffected by that edit
    expect(changedSinceHeard(typed, 'quote.shop.billTotal', baseline, true)).toBe(false)
  })

  it('without a baseline (after reload) falls back to the safe set-level rule', () => {
    expect(changedSinceHeard(golden(), 'quote.gst', null, true)).toBe(true)
    expect(changedSinceHeard(golden(), 'quote.gst', null, false)).toBe(false)
  })
})

describe('every field kind, and nothing guessed', () => {
  const d0 = golden()
  const bangles = pieceBy(d0, 'bangles')
  const necklace = pieceBy(d0, 'necklace')
  const ev = bangles.evidence[0]!.id
  const plan = (d: Partial<VoiceDraft>, key: string, doc = d0) => planFill(withDrafts(doc, [draft(d)]), draft(d), key, false)
  const valueAfter = (d: Partial<VoiceDraft>, key: string, doc = d0) => {
    const dd = withDrafts(doc, [draft(d)])
    const p = planFill(dd, draft(d), key, false)
    if (!p.ok) throw new Error(p.reason)
    return confirmationState(run(dd, p.cmd)).fields.find((f) => f.key === key)!
  }

  it('gross / net weight, purity', () => {
    expect(valueAfter({ key: 'piece.?.grossWeight', unit: 'grams', value: '31.5', kind: undefined }, `piece.${bangles.id}.grossWeight`).number).toBe('31.5')
    expect(valueAfter({ key: 'piece.?.netWeight', unit: 'grams', value: '29', kind: undefined }, `piece.${bangles.id}.netWeight`).number).toBe('29')
    expect(valueAfter({ key: 'piece.?.evidence.?.fineness', unit: 'ppt', value: '916', kind: undefined }, `piece.${bangles.id}.evidence.${ev}.fineness`).number).toBe('916')
  })

  it('net weight above gross is refused by the store, not written', () => {
    const dd = withDrafts(d0, [draft({ unit: 'grams', value: '99', kind: undefined })])
    const p = planFill(dd, draft({ unit: 'grams', value: '99', kind: undefined }), `piece.${bangles.id}.netWeight`, false)
    expect(p.ok).toBe(true)
    const r = apply(dd, (p as { cmd: Command }).cmd, ctx)
    expect(r.ok && ExchangeDoc.safeParse(r.doc).success).toBe(false) // the repository validates before saving → invalid_doc
  })

  it('rate: keeps the entered purity basis and GST; never fills without a rate', () => {
    const f = valueAfter({ key: 'rate.price', unit: 'rupees', value: '141000', kind: undefined, basis: { perGrams: '10', finenessPpt: null, taxIncluded: null } }, 'rate.price')
    expect(f.value).toContain('141000/10g@1000|tax:excl')
    const noRate = run(newExchangeDoc({ now: () => ctx.now }), goldenCaseCommands(ctx.now)[1]!)
    expect(plan({ key: 'rate.price', unit: 'rupees', value: '141000', kind: undefined, basis: { perGrams: '10', finenessPpt: null, taxIncluded: null } }, 'rate.price', noRate)).toEqual({ ok: false, reason: 'needs_rate_basis' })
  })

  it('deduction %: base from speech, else from existing terms, else refused', () => {
    expect(valueAfter({ key: 'quote.old.?.deductionPct', value: '4', percentBase: 'weight' }, `quote.old.${bangles.id}.deductionPct`).value).toBe('4|weight')
    expect(valueAfter({ key: 'quote.old.?.deductionPct', value: '4', percentBase: null }, `quote.old.${bangles.id}.deductionPct`).value).toBe('4|value')
    const noTerms = run(newExchangeDoc({ now: () => ctx.now }), ...goldenCaseCommands(ctx.now).slice(0, 4))
    const b2 = pieceBy(noTerms, 'bangles')
    expect(plan({ key: 'quote.old.?.deductionPct', value: '4', percentBase: null }, `quote.old.${b2.id}.deductionPct`, noTerms)).toEqual({ ok: false, reason: 'needs_percent_base' })
  })

  it('old-gold ₹/g needs gross/net already chosen; other forms are not silently swapped', () => {
    expect(plan({ key: 'quote.old.?.rupeesPerGram', unit: 'rupees', value: '11800', kind: undefined }, `quote.old.${bangles.id}.rupeesPerGram`)).toEqual({ ok: false, reason: 'different_form' })
    const noTerms = run(newExchangeDoc({ now: () => ctx.now }), ...goldenCaseCommands(ctx.now).slice(0, 4))
    expect(plan({ key: 'quote.old.?.rupeesPerGram', unit: 'rupees', value: '11800', kind: undefined }, `quote.old.${pieceBy(noTerms, 'bangles').id}.rupeesPerGram`, noTerms)).toEqual({ ok: false, reason: 'needs_weight_basis' })
  })

  it('piece inside a lump credit is not changed', () => {
    const lump = run(d0, { type: 'editQuote', n: 1, patch: { oldGold: [{ kind: 'lump_credit', pieceIds: d0.pieces.filter((p) => p.side === 'old').map((p) => p.id), rupees: '470000' }] } })
    expect(plan({ key: 'quote.old.?.deductionPct', value: '2', percentBase: 'gold_value' }, `quote.old.${bangles.id}.deductionPct`, lump)).toEqual({ ok: false, reason: 'piece_in_lump' })
  })

  it('making in each form, wastage needs making first', () => {
    expect(valueAfter({ key: 'quote.new.?.making', value: '14', kind: 'pct_of_gold' }, `quote.new.${necklace.id}.making`).value).toBe('pct_of_gold:14')
    expect(valueAfter({ key: 'quote.new.?.making', unit: 'rupees', value: '1500', kind: 'per_gram' }, `quote.new.${necklace.id}.making`).value).toBe('per_gram:1500')
    expect(valueAfter({ key: 'quote.new.?.making', unit: 'rupees', value: '25000', kind: 'lump' }, `quote.new.${necklace.id}.making`).value).toBe('lump:25000')
    expect(plan({ key: 'quote.new.?.making', value: '14', kind: undefined }, `quote.new.${necklace.id}.making`)).toEqual({ ok: false, reason: 'needs_percent_base' })
    expect(valueAfter({ key: 'quote.new.?.wastagePct', value: '8', kind: undefined }, `quote.new.${necklace.id}.wastagePct`).number).toBe('8')
    const noTerms = run(newExchangeDoc({ now: () => ctx.now }), ...goldenCaseCommands(ctx.now).slice(0, 4))
    expect(plan({ key: 'quote.new.?.wastagePct', value: '8', kind: undefined }, `quote.new.${pieceBy(noTerms, 'necklace').id}.wastagePct`, noTerms)).toEqual({ ok: false, reason: 'needs_making_first' })
  })

  it('GST % and billed amount', () => {
    expect(valueAfter({ value: '5' }, 'quote.gst').value).toBe('pct:5')
    expect(valueAfter({ unit: 'rupees', value: '17359', kind: 'billed_amount' }, 'quote.gst').value).toBe('amount:17359')
  })

  it('cash direction: to the shop positive, to the family negative, unknown refused', () => {
    expect(valueAfter({ key: 'quote.shop.cash', unit: 'rupees', value: '5000', kind: undefined, direction: 'to_family' }, 'quote.shop.cash').number).toBe('-5000')
    expect(valueAfter({ key: 'quote.shop.cash', unit: 'rupees', value: '130000', kind: undefined, direction: 'to_shop' }, 'quote.shop.cash').number).toBe('130000')
    expect(plan({ key: 'quote.shop.cash', unit: 'rupees', value: '5000', kind: undefined, direction: null }, 'quote.shop.cash')).toEqual({ ok: false, reason: 'needs_direction' })
  })

  it('same value is a no-op (incl. 30 vs 30.000), unknown or wrong-side targets refused', () => {
    expect(plan({ value: '3' }, 'quote.gst')).toEqual({ ok: false, reason: 'same_value' })
    // 30 vs 30.000: different recorded precision → offered as a visible replacement, never silently equal
    expect(plan({ key: 'piece.?.grossWeight', unit: 'grams', value: '30.000', kind: undefined }, `piece.${bangles.id}.grossWeight`)).toMatchObject({ ok: true, replaces: true })
    expect(plan({ key: 'piece.?.grossWeight', unit: 'grams', value: '30', kind: undefined }, `piece.${bangles.id}.grossWeight`)).toEqual({ ok: false, reason: 'same_value' })
    expect(plan({ key: 'piece.?.grossWeight', unit: 'grams', value: '5', kind: undefined }, 'piece.NOPE.grossWeight')).toEqual({ ok: false, reason: 'no_field' })
    expect(plan({ key: 'quote.old.?.deductionPct', value: '2', percentBase: 'gold_value' }, `quote.old.${necklace.id}.deductionPct`)).toEqual({ ok: false, reason: 'no_field' })
    expect(plan({ unit: 'grams', value: '5', kind: undefined }, 'quote.gst')).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('accepted (frozen) versions are never filled', () => {
    const frozen = { ...d0, versions: [{ ...d0.versions[0]!, termsHash: 'x' }] }
    expect(planFill(frozen, draft({ value: '5' }), 'quote.gst', false)).toEqual({ ok: false, reason: 'unsupported' })
  })
})
