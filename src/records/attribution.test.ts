/**
 * Confirmation attribution contract (Astra review 3, 6 Dec).
 * Current documents: every confirmation has a role and a recorded timestamp (store + import boundary).
 * Historical snapshots rebuilt from a kasauti-terms/1 seal: attribution unknown → null, shown as "not recorded".
 */
import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { apply, confirmationState, ExchangeDoc, ExchangeRepo, KasautiDB, newExchangeDoc, type Command } from '../store'
import { goldenCaseCommands } from '../screens/entry/golden'
import { canonical, prepareSeal, sha256 } from './seal'
import { exportHtml, importExport, makeExport, verifyExport } from './exportFile'
import * as history from './seal'
import OLD_FILE from './fixtures/export-v1-633b561.json'

const NOW = '2026-12-06T15:00:00.000Z'
const run = (doc: ExchangeDoc, ...cmds: Command[]) => {
  for (const c of cmds) {
    const r = apply(doc, c, { now: NOW })
    if (!r.ok) throw new Error(`${c.type}: ${r.message}`)
    doc = { ...r.doc, rev: doc.rev + 1 }
  }
  return doc
}
const confirmed = () => {
  const d = run(newExchangeDoc({ now: () => NOW }), ...goldenCaseCommands(NOW))
  return run(d, ...confirmationState(d).fields.map((f) => ({ type: 'confirmField' as const, key: f.key, value: f.value, by: 'owner' as const })))
}
const missing = (field: 'by' | 'at', v: null | '') => {
  const d = confirmed()
  return { ...d, confirmations: d.confirmations.map((c, i) => (i === 0 ? { ...c, [field]: v } : c)) } as unknown as ExchangeDoc
}
/** A current-format export (export/2) whose hash is honestly recomputed, so only the attribution is wrong. */
async function honestExport(doc: unknown) {
  const f = { format: 'kasauti-export/2', exportedAt: NOW, appVersion: '0.1.0', doc }
  return JSON.stringify({ ...f, exportHash: await sha256(canonical(f)) })
}

describe('current documents must carry attribution', () => {
  it.each([
    ['null role', missing('by', null)],
    ['null timestamp', missing('at', null)],
    ['empty timestamp', missing('at', '')],
  ])('schema rejects a confirmation with %s', (_, doc) => {
    expect(ExchangeDoc.safeParse(doc).success).toBe(false)
  })

  it.each([
    ['null role', 'by', null],
    ['null timestamp', 'at', null],
  ] as const)('import boundary: an export/2 file with %s is rejected and nothing is written', async (_, field, v) => {
    const doc = missing(field, v)
    const text = await honestExport(doc)
    expect(await verifyExport(text)).toMatchObject({ ok: false, problem: 'invalid' })
    const repo = new ExchangeRepo(new KasautiDB(`att-${ulid()}`), { now: () => NOW })
    expect(await importExport(repo, text)).toMatchObject({ ok: false, problem: 'invalid' })
    expect(await repo.db.docs.count()).toBe(0)
  })

  it('store boundary: a stored document with missing attribution cannot be read or written through', async () => {
    const repo = new ExchangeRepo(new KasautiDB(`att-${ulid()}`), { now: () => NOW })
    const bad = missing('by', null)
    await repo.db.docs.add({ id: bad.id, updatedAt: NOW, doc: bad })
    await expect(repo.get(bad.id)).rejects.toThrow()
    await expect(repo.dispatch(bad.id, bad.rev, ulid(), { type: 'setLang', lang: 'en' })).rejects.toThrow()
    expect((await repo.db.docs.get(bad.id))!.doc).toEqual(bad) // no partial write
    expect(await repo.db.commands.count()).toBe(0)
  })
})

describe('historical snapshot keeps unknown attribution as unknown', () => {
  const OLD = JSON.stringify(OLD_FILE, null, 1)

  it('the 633b561 export/1 + terms/1 file verifies, restores, and its v1 snapshot has no confirmer and ₹1,24,093', async () => {
    expect(await verifyExport(OLD)).toMatchObject({ ok: true, format: 'kasauti-export/1', covers: ['doc'] })
    const repo = new ExchangeRepo(new KasautiDB(`hist-${ulid()}`), { now: () => NOW })
    expect(await importExport(repo, OLD)).toMatchObject({ ok: true, status: 'imported' })
    const doc = (await repo.get(OLD_FILE.doc.id))!
    const snap = history.snapshotAt(doc, 1)!
    expect(snap.confirmed.length).toBeGreaterThan(0)
    expect(snap.confirmed.every((c) => c.by === null && c.at === null)).toBe(true)
    const b = history.breakdownAt(snap)
    expect(b.status).toBe('ok')
    if (b.status === 'ok') expect(b.breakdown.totals.cash).toMatchObject({ status: 'ok', rupees: '124093' })
    const html = exportHtml(await makeExport(doc, NOW, '0.1.0'), 'en')
    expect(html).toContain('not recorded')
    expect(html).toContain('₹1,24,093')
    expect(html).not.toMatch(/Confirmed by[^<]*owner/)
  })

  it('a new (terms/2) seal keeps real attribution in its snapshot', async () => {
    const d = confirmed()
    const s = await prepareSeal(d, 1)
    const acc = run(d, { type: 'accept', n: 1, terms: s.terms, termsHash: s.termsHash, by: 'owner', eventId: ulid() })
    const snap = history.snapshotAt(acc, 1)!
    expect(snap.confirmed.every((c) => c.by === 'owner' && c.at === NOW)).toBe(true)
    expect(ExchangeDoc.safeParse(snap.doc).success).toBe(true) // the calculation doc itself is a valid current doc
  })
})
