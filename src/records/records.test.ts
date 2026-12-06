import OLD_FILE from './fixtures/export-v1-633b561.json'
import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { apply, confirmationState, ExchangeRepo, KasautiDB, newCommandId, newExchangeDoc, type Command, type ExchangeDoc, type ExchangeEvent } from '../store'
import { goldenCaseCommands } from '../screens/entry/golden'
import { computeBreakdown } from '../engine/compute'
import { breakdownAt, canonical, checkSeals, prepareSeal, sha256, snapshotAt, termsText } from './seal'
import { exportHtml, importExport, makeExport, verifyExport } from './exportFile'

const NOW = '2026-12-06T15:00:00.000Z'
const run = (doc: ExchangeDoc, ...cmds: Command[]) => {
  for (const c of cmds) {
    const r = apply(doc, c, { now: NOW })
    if (!r.ok) throw new Error(`${c.type}: ${r.message}`)
    doc = { ...r.doc, rev: doc.rev + 1 }
  }
  return doc
}
const golden = () => run(newExchangeDoc({ now: () => NOW }), ...goldenCaseCommands(NOW))
const confirmAll = (d: ExchangeDoc) => run(d, ...confirmationState(d).fields.map((f) => ({ type: 'confirmField' as const, key: f.key, value: f.value, by: 'owner' as const })))
async function accepted(d = confirmAll(golden())) {
  const s = await prepareSeal(d, 1)
  return run(d, { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() })
}
const ev = (e: Record<string, unknown>) => ({ id: ulid(), at: NOW, ...e }) as unknown as ExchangeEvent
const oldIds = (d: ExchangeDoc) => d.pieces.filter((p) => p.side === 'old').map((p) => p.id)

describe('canonical JSON + SHA-256', () => {
  it('sorts keys, keeps arrays, refuses floats', () => {
    expect(canonical({ b: 1, a: ['x', { d: null, c: true }] })).toBe('{"a":["x",{"c":true,"d":null}],"b":1}')
    expect(canonical({ a: undefined, b: 'é"\n' })).toBe('{"b":"é\\"\\n"}')
    expect(() => canonical({ x: 0.1 })).toThrow()
  })
  it('known SHA-256 vector', async () => {
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('accept + seal (2-B1)', () => {
  it('golden case: accept freezes v1 with a valid seal and an accepted event', async () => {
    const d = await accepted()
    const v = d.versions[0]!
    expect(v.termsHash).toMatch(/^[0-9a-f]{64}$/)
    expect(await sha256(v.sealed!.terms)).toBe(v.termsHash)
    expect(d.events.map((e) => e.type)).toEqual(['accepted'])
    expect(await checkSeals(d)).toEqual([{ n: 1, ok: true }])
    // the seal holds the terms, the rate and every confirmation
    const t = JSON.parse(v.sealed!.terms)
    expect(t.rate.price).toBe('14100')
    expect(t.confirmed).toHaveLength(17)
  })

  it('refuses unconfirmed, incomplete, stale or forged seals', async () => {
    const g = golden()
    const s = await prepareSeal(g, 1)
    expect(apply(g, { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() })).toMatchObject({ ok: false, code: 'not_ready_to_accept' })
    const c = confirmAll(g)
    const s2 = await prepareSeal(c, 1)
    const changed = run(c, { type: 'setLang', lang: 'en' }) // not a term: still same text
    expect(apply(changed, { type: 'accept', n: 1, terms: s2.terms, termsHash: s2.termsHash, by: 'owner', eventId: ulid() }).ok).toBe(true)
    const edited = confirmAll(run(c, { type: 'editQuote', n: 1, patch: { otherCharges: [{ label: 'hallmark', rupees: '45' }] } }))
    expect(apply(edited, { type: 'accept', n: 1, terms: s2.terms, termsHash: s2.termsHash, by: 'owner', eventId: ulid() })).toMatchObject({ ok: false, code: 'seal_mismatch' })
    expect(apply(c, { type: 'accept', n: 2, terms: s2.terms, termsHash: s2.termsHash, by: 'owner', eventId: ulid() })).toMatchObject({ ok: false, code: 'version_not_latest' })
  })

  it('repository rejects a hash that does not match the terms', async () => {
    const repo = new ExchangeRepo(new KasautiDB(`r-${ulid()}`), { now: () => NOW })
    let d = await repo.create()
    for (const c of [...goldenCaseCommands(NOW)]) d = (await repo.dispatch(d.id, d.rev, newCommandId(), c) as { doc: ExchangeDoc }).doc
    for (const f of confirmationState(d).fields) d = (await repo.dispatch(d.id, d.rev, newCommandId(), { type: 'confirmField', key: f.key, value: f.value, by: 'owner' }) as { doc: ExchangeDoc }).doc
    const s = await prepareSeal(d, 1)
    const forged = await repo.dispatch(d.id, d.rev, newCommandId(), { type: 'accept', n: 1, terms: s.terms, termsHash: 'a'.repeat(64), by: 'owner', eventId: ulid() })
    expect(forged).toMatchObject({ ok: false, code: 'bad_seal' })
    const ok = await repo.dispatch(d.id, d.rev, newCommandId(), { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() })
    expect(ok).toMatchObject({ ok: true })
    // double tap: same command id → no second event
    const again = await repo.get(d.id)
    expect(again!.events).toHaveLength(1)
    expect(computeBreakdown(again!).status).toBe('ok')
  })

  it('accepted version is frozen: edits, confirms, rate and pieces all refused; already-accepted refused', async () => {
    const d = await accepted()
    expect(apply(d, { type: 'editQuote', n: 1, patch: { otherCharges: [] } }).ok).toBe(false)
    expect(apply(d, { type: 'setRate', rate: d.rate }).ok).toBe(false)
    expect(apply(d, { type: 'updatePiece', piece: d.pieces[0]! }).ok).toBe(false)
    expect(apply(d, { type: 'unconfirmField', key: 'quote.gst' }).ok).toBe(false)
    const s = { terms: d.versions[0]!.sealed!.terms, termsHash: d.versions[0]!.termsHash! }
    expect(apply(d, { type: 'accept', n: 1, ...s, by: 'owner', eventId: ulid() })).toMatchObject({ ok: false, code: 'already_accepted' })
  })

  it('INV-2: tampering with an accepted version or its seal is detected on load', async () => {
    const d = await accepted()
    const v = d.versions[0]!
    const tampered = { ...d, versions: [{ ...v, gst: { kind: 'pct' as const, pct: '1', base: 'gold_plus_making' as const } }] }
    expect(await checkSeals(tampered)).toEqual([{ n: 1, ok: false, problem: 'terms_changed' }])
    const badHash = { ...d, versions: [{ ...v, sealed: { terms: v.sealed!.terms.replace('14100', '14000') } }] }
    expect(await checkSeals(badHash)).toEqual([{ n: 1, ok: false, problem: 'hash_mismatch' }])
    const noTerms = { ...d, versions: [{ ...v, sealed: null }] }
    expect(await checkSeals(noTerms)).toEqual([{ n: 1, ok: false, problem: 'missing_terms' }])
  })

  it('revise: v1 stays sealed and unchanged, v2 is editable; new rate in v2 does not reprice v1 (TEST-40)', async () => {
    const d = await accepted()
    const r = run(d, { type: 'reviseQuote' })
    expect(r.versions.map((v) => [v.n, v.parentN, v.termsHash === null])).toEqual([[1, null, false], [2, 1, true]])
    const changed = run(r, { type: 'setRate', rate: { ...r.rate!, price: '15000' } }, { type: 'editQuote', n: 2, patch: { otherCharges: [{ label: 'hallmark', rupees: '45' }] } })
    expect(await checkSeals(changed)).toEqual([{ n: 1, ok: true }])
    expect(JSON.parse(changed.versions[0]!.sealed!.terms).rate.price).toBe('14100')
    expect(apply(d, { type: 'editQuote', n: 1, patch: {} }).ok).toBe(false)
    expect(apply(golden(), { type: 'reviseQuote' })).toMatchObject({ ok: false, code: 'not_accepted' })
  })
})

describe('events (3-B1)', () => {
  it('INV-11: gold cannot be handed over before acceptance; after acceptance only old pieces', async () => {
    const c = confirmAll(golden())
    expect(apply(c, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: oldIds(c), by: 'owner' }) })).toMatchObject({ ok: false, code: 'event_not_allowed' })
    const d = await accepted(c)
    const newId = d.pieces.find((p) => p.side === 'new')!.id
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: [newId], by: 'owner' }) }).ok).toBe(false)
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: oldIds(d), by: 'owner' }) }).ok).toBe(true)
  })

  it('INV-5: jeweller acknowledgement must carry the same seal, for the latest version', async () => {
    const d = await accepted()
    const h = d.versions[0]!.termsHash!
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'jeweller_ack', n: 1, termsHash: 'b'.repeat(64) }) })).toMatchObject({ ok: false })
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'jeweller_ack', n: 1, termsHash: h }) }).ok).toBe(true)
    const revised = run(d, { type: 'reviseQuote' })
    expect(apply(revised, { type: 'recordEvent', event: ev({ type: 'jeweller_ack', n: 1, termsHash: h }) }).ok).toBe(false)
  })

  it('payments: deposit/refund any time; one final, only for the accepted latest version', async () => {
    const c = confirmAll(golden())
    expect(apply(c, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'deposit', rupees: '50000', n: null }) }).ok).toBe(true)
    expect(apply(c, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'final', rupees: '124093', n: 1 }) }).ok).toBe(false)
    const d = await accepted(c)
    const once = run(d, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'final', rupees: '124093', n: 1 }) })
    expect(apply(once, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'final', rupees: '124093', n: 1 }) }).ok).toBe(false)
  })

  it('walk away: once, and not after all old gold is handed over; duplicate event ids refused', async () => {
    const d = await accepted()
    const w = ev({ type: 'walked_away' })
    const after = run(d, { type: 'recordEvent', event: w })
    expect(apply(after, { type: 'recordEvent', event: ev({ type: 'walked_away' }) }).ok).toBe(false)
    expect(apply(after, { type: 'recordEvent', event: w })).toMatchObject({ ok: false, code: 'duplicate_event' })
    const given = run(d, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: oldIds(d), by: 'owner' }) })
    expect(apply(given, { type: 'recordEvent', event: ev({ type: 'walked_away' }) }).ok).toBe(false)
  })
})

describe('export, verify, import (2-B2, 2-B3)', () => {
  it('round trip: export → verify ok; one edited digit anywhere → changed (TEST-20a)', async () => {
    const d = await accepted()
    const f = await makeExport(d, NOW, '0.1.0')
    const text = JSON.stringify(f)
    expect(await verifyExport(text)).toMatchObject({ ok: true })
    expect(await verifyExport(text.replace('"14100"', '"14101"'))).toMatchObject({ ok: false, problem: 'changed' })
    expect(await verifyExport(text.replace('"owner"', '"operator"'))).toMatchObject({ ok: false, problem: 'changed' })
    expect(await verifyExport('not json')).toMatchObject({ ok: false, problem: 'not_json' })
    expect(await verifyExport('{"format":"x"}')).toMatchObject({ ok: false, problem: 'not_kasauti' })
  })

  it('a file whose export hash was recomputed after tampering still fails on the seal', async () => {
    const d = await accepted()
    const v = d.versions[0]!
    const forgedDoc = { ...d, versions: [{ ...v, gst: { kind: 'pct' as const, pct: '1', base: 'gold_plus_making' as const } }] }
    const forged = await makeExport(forgedDoc, NOW, '0.1.0')
    expect(await verifyExport(JSON.stringify(forged))).toMatchObject({ ok: false, problem: 'seal_broken' })
  })

  it('import: new → imported; same → already here; same id, different contents → conflict, nothing overwritten (TEST-29/30)', async () => {
    const d = await accepted()
    const repoB = new ExchangeRepo(new KasautiDB(`imp-${ulid()}`), { now: () => NOW })
    const text = JSON.stringify(await makeExport(d, NOW, '0.1.0'))
    expect(await importExport(repoB, text)).toMatchObject({ ok: true, status: 'imported' })
    expect(await importExport(repoB, text)).toMatchObject({ ok: true, status: 'already_here' })
    const later = run(d, { type: 'recordEvent', event: ev({ type: 'walked_away' }) })
    expect(await importExport(repoB, JSON.stringify(await makeExport(later, NOW, '0.1.0')))).toMatchObject({ ok: false, problem: 'conflict' })
    expect((await repoB.get(d.id))!.events).toHaveLength(1)
    expect(await checkSeals((await repoB.get(d.id))!)).toEqual([{ n: 1, ok: true }])
  })

  it('HTML view: escapes text, shows the breakdown, seal and events, and says it is only a view', async () => {
    const d0 = confirmAll(run(golden(), { type: 'editQuote', n: 1, patch: { otherCharges: [{ label: '<script>x</script>', rupees: '45' }] } }))
    const d = await accepted(d0)
    const html = exportHtml(await makeExport(d, NOW, '0.1.0'), 'en')
    expect(html).not.toContain('<script>x')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain(d.versions[0]!.termsHash!)
    expect(html).toContain('Terms accepted')
    expect(html).toContain('only a view')
    expect(exportHtml(await makeExport(d, NOW, '0.1.0'), 'hi')).toContain('हर रक़म कैसे बनी')
  })

  it('sealed text equals termsText at acceptance time', async () => {
    const c = confirmAll(golden())
    const d = await accepted(c)
    expect(d.versions[0]!.sealed!.terms).toBe(termsText(c, 1))
  })
})

describe('Astra review 6 Dec: records', () => {
  const cashAt = (d: ExchangeDoc, n: number) => {
    const b = breakdownAt(snapshotAt(d, n)!)
    return b.status === 'ok' && b.breakdown.totals.cash.status === 'ok' ? b.breakdown.totals.cash.rupees : null
  }
  const cashOf = (d: ExchangeDoc) => {
    const b = computeBreakdown(d)
    return b.status === 'ok' && b.breakdown.totals.cash.status === 'ok' ? b.breakdown.totals.cash.rupees : null
  }

  it('v1 keeps its accepted amount after v2 changes the rate, through export and restore', async () => {
    const d1 = await accepted()
    expect(cashAt(d1, 1)).toBe('124093')
    const v2 = confirmAll(run(d1, { type: 'reviseQuote' }, { type: 'setRate', rate: { ...d1.rate!, price: '15000' } }))
    expect(cashOf(v2)).not.toBe('124093') // v2 is different now
    const repoB = new ExchangeRepo(new KasautiDB(`v1-${ulid()}`), { now: () => NOW })
    const r = await importExport(repoB, JSON.stringify(await makeExport(v2, NOW, '0.1.0')))
    expect(r).toMatchObject({ ok: true, status: 'imported' })
    const restored = (await repoB.get(v2.id))!
    expect(cashAt(restored, 1)).toBe('124093')
    const html = exportHtml(await makeExport(restored, NOW, '0.1.0'), 'en')
    expect(html).toContain('Version 1, as accepted')
    expect(html).toContain('₹1,24,093')
    expect(html).toContain('Version 2 (open, not accepted)')
  })

  it('seal covers rate, pieces and confirmations while v1 is latest; who/when is sealed', async () => {
    const d = await accepted()
    const t = JSON.parse(d.versions[0]!.sealed!.terms)
    expect(t.confirmed[0]).toMatchObject({ by: 'owner', at: NOW })
    const rateTampered = { ...d, rate: { ...d.rate!, price: '15000' } }
    expect(await checkSeals(rateTampered)).toEqual([{ n: 1, ok: false, problem: 'terms_changed' }])
    const pieceTampered = { ...d, pieces: d.pieces.map((p, i) => (i === 0 ? { ...p, grossWeight: { value: '31', unit: 'g' as const } } : p)) }
    expect(await checkSeals(pieceTampered)).toEqual([{ n: 1, ok: false, problem: 'terms_changed' }])
  })

  it('unknown final cash blocks acceptance (GST included, amount unknown)', async () => {
    const d = confirmAll(run(golden(), { type: 'editQuote', n: 1, patch: { gst: { kind: 'included_unknown' } } }))
    const s = await prepareSeal(d, 1)
    expect(apply(d, { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() })).toMatchObject({ ok: false, code: 'cash_unknown' })
  })

  it('the same gold cannot be handed over twice', async () => {
    const a = await accepted()
    const d = run(a, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: [oldIds(a)[0]!], by: 'owner' }) })
    const first = d.events.find((e) => e.type === 'surrendered')!
    const piece = (first as { pieceIds: string[] }).pieceIds[0]!
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: [piece], by: 'owner' }) })).toMatchObject({ ok: false, code: 'event_not_allowed' })
    expect(apply(d, { type: 'recordEvent', event: ev({ type: 'surrendered', pieceIds: [oldIds(d)[1], oldIds(d)[1]], by: 'owner' }) }).ok).toBe(false)
  })

  it('walk-away closes the exchange: no accept, hand-over or payments after it, except a refund', async () => {
    const c = confirmAll(golden())
    const w = run(c, { type: 'recordEvent', event: ev({ type: 'walked_away' }) })
    const s = await prepareSeal(w, 1)
    expect(apply(w, { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() }).ok).toBe(false)
    expect(apply(w, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'deposit', rupees: '100', n: null }) }).ok).toBe(false)
    expect(apply(w, { type: 'recordEvent', event: ev({ type: 'inspected', pieceIds: oldIds(w), by: 'owner' }) }).ok).toBe(false)
    expect(apply(w, { type: 'recordEvent', event: ev({ type: 'payment', kind: 'refund', rupees: '100', n: null }) }).ok).toBe(true)
  })

  it('export fingerprint covers exportedAt and appVersion too', async () => {
    const f = await makeExport(await accepted(), NOW, '0.1.0')
    expect(await verifyExport(JSON.stringify({ ...f, exportedAt: '2030-01-01T00:00:00.000Z' }))).toMatchObject({ ok: false, problem: 'changed' })
    expect(await verifyExport(JSON.stringify({ ...f, appVersion: '9.9.9' }))).toMatchObject({ ok: false, problem: 'changed' })
  })

  it('two imports of the same new file racing: one imported, the other already here, nothing overwritten', async () => {
    const d = await accepted()
    const repoB = new ExchangeRepo(new KasautiDB(`race-${ulid()}`), { now: () => NOW })
    const text = JSON.stringify(await makeExport(d, NOW, '0.1.0'))
    const [a, b] = await Promise.all([importExport(repoB, text), importExport(repoB, text)])
    expect([a, b].map((r) => (r.ok ? r.status : r.problem)).sort()).toEqual(['already_here', 'imported'])
  })
})

describe('Astra review 2 (6 Dec 21:16): evidence and old files', () => {
  it('terms/2: removing a confirmation, changing owner→helper, or changing only the time each breaks the seal', async () => {
    const d = await accepted()
    expect(await checkSeals(d)).toEqual([{ n: 1, ok: true }])
    const k = d.confirmations[0]!.key
    const removed = { ...d, confirmations: d.confirmations.filter((c) => c.key !== k) }
    const helper = { ...d, confirmations: d.confirmations.map((c) => (c.key === k ? { ...c, by: 'operator' as const } : c)) }
    const time = { ...d, confirmations: d.confirmations.map((c) => (c.key === k ? { ...c, at: '2026-12-06T15:00:01.000Z' } : c)) }
    for (const t of [removed, helper, time]) expect(await checkSeals(t)).toEqual([{ n: 1, ok: false, problem: 'terms_changed' }])
  })

  /** Made by commit 633b561's own code (format export/1, seal terms/1), stored unchanged. */
  const OLD = JSON.stringify(OLD_FILE, null, 1)

  it('a genuine export made by commit 633b561 (export/1, terms/1) still verifies and restores', async () => {
    const v = await verifyExport(OLD)
    expect(v).toMatchObject({ ok: true, format: 'kasauti-export/1', covers: ['doc'] })
    const repoB = new ExchangeRepo(new KasautiDB(`old-${ulid()}`), { now: () => NOW })
    const r = await importExport(repoB, OLD)
    expect(r).toMatchObject({ ok: true, status: 'imported', covers: ['doc'] })
    const doc = (await repoB.get(JSON.parse(OLD).doc.id))!
    expect(await checkSeals(doc)).toEqual([{ n: 1, ok: true }])
    const snap = snapshotAt(doc, 1)!
    expect(breakdownAt(snap)).toMatchObject({ status: 'ok' })
    // old seals did not record who confirmed: never attributed to anyone
    expect(snap.confirmed.every((c) => c.by === null && c.at === null)).toBe(true)
    expect(exportHtml(await makeExport(doc, NOW, '0.1.0'), 'en')).toContain('not recorded')
  })

  it('old export/1: a changed digit is still caught; exportedAt was not covered by that format (and says so)', async () => {
    expect(await verifyExport(OLD.replace('"14100"', '"14101"'))).toMatchObject({ ok: false, problem: 'changed' })
    expect(await verifyExport(OLD.replace(/"exportedAt": "[^"]+"/, '"exportedAt": "2030-01-01T00:00:00.000Z"'))).toMatchObject({ ok: true, covers: ['doc'] })
  })

  it('new exports are export/2 and cover exportedAt + appVersion', async () => {
    const f = await makeExport(await accepted(), NOW, '0.1.0')
    expect(f.format).toBe('kasauti-export/2')
    expect(await verifyExport(JSON.stringify(f))).toMatchObject({ ok: true, covers: ['doc', 'exportedAt', 'appVersion'] })
    expect(await verifyExport(JSON.stringify({ ...f, format: 'kasauti-export/1' }))).toMatchObject({ ok: false, problem: 'changed' })
  })

  it('terms/1 seal (old) still checks key + value: a missing confirmation breaks it', async () => {
    const doc = (await verifyExport(OLD) as { doc: ExchangeDoc }).doc
    const k = doc.confirmations[0]!.key
    expect(await checkSeals({ ...doc, confirmations: doc.confirmations.filter((c) => c.key !== k) })).toEqual([{ n: 1, ok: false, problem: 'terms_changed' }])
  })
})
