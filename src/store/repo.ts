/**
 * ExchangeRepo — the store's public API. Screens call only this.
 *
 * Every write:
 *   1. runs in one Dexie read-write transaction (all or nothing),
 *   2. is ignored if its commandId was applied before (double tap / retry),
 *   3. is rejected if the caller's expectedRev is not the stored rev (stale tab),
 *   4. goes through the pure reducer,
 *   5. is validated with zod before saving — an invalid doc is never written.
 */
import { ulid } from 'ulid'
import { KasautiDB } from './db'
import { apply, type Command, type RejectCode } from './reducer'
import { sha256 } from '../records/seal'
import { ExchangeDoc } from './types'

export type DispatchResult =
  | { ok: true; doc: ExchangeDoc; duplicate: boolean }
  | { ok: false; code: RejectCode | 'not_found' | 'stale_rev' | 'invalid_doc' | 'bad_seal'; message: string }

export interface Clock {
  now(): string
}
const systemClock: Clock = { now: () => new Date().toISOString() }

export function newExchangeDoc(clock: Clock = systemClock, lang: ExchangeDoc['lang'] = 'hi'): ExchangeDoc {
  const createdAt = clock.now()
  return {
    schemaVersion: 1,
    id: ulid(),
    rev: 0,
    createdAt,
    lang,
    people: { ownerLabel: '' },
    pieces: [],
    rate: null,
    versions: [
      {
        n: 1,
        parentN: null,
        createdAt,
        oldGold: [],
        newPieces: [],
        gst: { kind: 'included_unknown' },
        otherCharges: [],
        shopQuoted: {},
        termsHash: null,
        sealed: null,
      },
    ],
    events: [],
    drafts: [],
    confirmations: [],
  }
}

/** Create the command ID when a screen opens, not on tap, so repeated taps share one ID. */
export const newCommandId = (): string => ulid()

export class ExchangeRepo {
  readonly db: KasautiDB
  private readonly clock: Clock

  constructor(db: KasautiDB = new KasautiDB(), clock: Clock = systemClock) {
    this.db = db
    this.clock = clock
  }

  async create(lang: ExchangeDoc['lang'] = 'hi'): Promise<ExchangeDoc> {
    const doc = ExchangeDoc.parse(newExchangeDoc(this.clock, lang))
    await this.db.docs.add({ id: doc.id, updatedAt: doc.createdAt, doc })
    return doc
  }

  /** Loads and validates. Returns null if missing; throws if the stored doc is corrupt. */
  async get(id: string): Promise<ExchangeDoc | null> {
    const row = await this.db.docs.get(id)
    return row ? ExchangeDoc.parse(row.doc) : null
  }

  /** Newest first. Light summary for the home screen. */
  async list(): Promise<{ id: string; updatedAt: string; createdAt: string; pieces: number }[]> {
    const rows = await this.db.docs.orderBy('updatedAt').reverse().toArray()
    return rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt, createdAt: r.doc.createdAt, pieces: r.doc.pieces.length }))
  }

  async remove(id: string): Promise<void> {
    await this.db.transaction('rw', this.db.docs, this.db.commands, async () => {
      await this.db.docs.delete(id)
      await this.db.commands.where('docId').equals(id).delete()
    })
  }

  async dispatch(docId: string, expectedRev: number, commandId: string, cmd: Command): Promise<DispatchResult> {
    if (cmd.type === 'accept' && (await sha256(cmd.terms)) !== cmd.termsHash) {
      return { ok: false, code: 'bad_seal', message: 'the seal does not match the terms' }
    }
    return this.db.transaction('rw', this.db.docs, this.db.commands, async (): Promise<DispatchResult> => {
      const row = await this.db.docs.get(docId)
      if (!row) return { ok: false, code: 'not_found', message: 'exchange not found' }

      if (await this.db.commands.get(commandId)) {
        return { ok: true, doc: ExchangeDoc.parse(row.doc), duplicate: true }
      }
      if (row.doc.rev !== expectedRev) {
        return { ok: false, code: 'stale_rev', message: 'this exchange changed elsewhere; reload it' }
      }

      const at = this.clock.now()
      const result = apply(ExchangeDoc.parse(row.doc), cmd, { now: at })
      if (!result.ok) return result

      const candidate = { ...result.doc, rev: row.doc.rev + 1 }
      const parsed = ExchangeDoc.safeParse(candidate)
      if (!parsed.success) {
        return { ok: false, code: 'invalid_doc', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
      }

      await this.db.docs.put({ id: docId, updatedAt: at, doc: parsed.data })
      await this.db.commands.add({ id: commandId, docId, at })
      return { ok: true, doc: parsed.data, duplicate: false }
    })
  }
}
