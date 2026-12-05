import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { apply, compareDec, FinenessPpt, Grams, Pct, PositiveRupees, Rupees, ExchangeDoc, ExchangeRepo, KasautiDB, newCommandId, newExchangeDoc, type Command, type Piece } from './index'

const clock = { now: () => '2026-12-05T10:00:00.000Z' }

const piece = (side: 'old' | 'new', gross = '10.000', net: string | null = null, fineness: string | null = null): Piece => ({
  id: ulid(),
  side,
  description: 'piece',
  grossWeight: { value: gross, unit: 'g' },
  netWeight: net === null ? null : { value: net, unit: 'g', basis: 'shop_stated' },
  nonGold: 'none',
  evidence:
    fineness === null
      ? []
      : [{ id: ulid(), kind: 'shop_declared', finenessPpt: fineness, date: null, method: null, source: 'shop', simulated: false, enteredBy: 'jeweller' }],
})

const docWith = (...pieces: Piece[]) => ({ ...newExchangeDoc(clock), pieces })
const valid = (d: unknown) => ExchangeDoc.safeParse(d).success

describe('decimal strings', () => {
  it.each([
    ['30.000', true],
    ['0.5', true],
    ['916', true],
    ['10', true],
    ['0', false], // weight must be > 0
    ['0.000', false],
    ['-5', false],
    ['010', false], // leading zero: same value must have one spelling
    ['10.', false],
    ['.5', false],
    ['1e3', false],
    ['+10', false],
    [' 10', false],
    ['10,5', false],
    ['1,000', false],
    ['१०', false], // Devanagari digits: the entry screen converts these first
    ['NaN', false],
    ['Infinity', false],
    ['', false],
    ['10.0001', false], // grams: at most 3 decimals
  ])('gross weight %j valid = %s', (v, ok) => {
    expect(valid(docWith(piece('old', v)))).toBe(ok)
  })

  it('rejects a JS number where a decimal string is required', () => {
    const p = { ...piece('old'), grossWeight: { value: 10, unit: 'g' } }
    expect(valid(docWith(p as unknown as Piece))).toBe(false)
  })

  it.each([
    ['1', '2', -1],
    ['2', '10', -1], // string comparison would get this wrong
    ['10.50', '10.5', 0],
    ['-1', '0', -1],
    ['1000', '999.9', 1],
    ['0.001', '0.0009', 1],
    ['123456789012345678901234567890', '123456789012345678901234567891', -1], // beyond float precision
  ])('compareDec(%s, %s) = %i', (a, b, r) => {
    expect(compareDec(a, b)).toBe(r)
  })
})

describe('domain limits', () => {
  it.each([
    ['916', true],
    ['999.9', true],
    ['1000', true],
    ['1000.1', false],
    ['1500', false],
    ['0', false],
    ['916.55', false],
  ])('fineness %s valid = %s', (f, ok) => {
    expect(valid(docWith(piece('old', '10', null, f)))).toBe(ok)
  })

  it.each([
    ['10', '9.5', true],
    ['10', '10', true],
    ['10', '10.000', true],
    ['10', '10.001', false],
    ['9.5', '10', false],
  ])('gross %s / net %s valid = %s', (g, n, ok) => {
    expect(valid(docWith(piece('old', g, n)))).toBe(ok)
  })

  const quote = (pct: string) => {
    const p = piece('old')
    const r = apply(docWith(p), {
      type: 'editQuote',
      n: 1,
      patch: { oldGold: [{ kind: 'fineness_deduction', pieceId: p.id, deductionPct: pct, deductionBase: 'value' }] },
    })
    return r.ok && valid(r.doc)
  }
  it.each([
    ['0', true],
    ['2.5', true],
    ['100', true],
    ['100.01', false],
    ['150', false],
    ['-5', false],
    ['2.555', false],
  ])('deduction %s%% valid = %s', (pct, ok) => {
    expect(quote(pct)).toBe(ok)
  })

  it('cash may be negative (family receives money), other charges may be a discount', () => {
    const d = newExchangeDoc(clock)
    const r = apply(d, { type: 'editQuote', n: 1, patch: { shopQuoted: { cash: '-1250.50' }, otherCharges: [{ label: 'discount', rupees: '-500' }] } })
    expect(r.ok && valid(r.doc)).toBe(true)
  })

  it('rupees allow at most 2 decimals', () => {
    const r = apply(newExchangeDoc(clock), { type: 'editQuote', n: 1, patch: { shopQuoted: { cash: '10.005' } } })
    expect(r.ok && valid(r.doc)).toBe(false)
  })
})

describe('review finding 3: malformed strings fail validation, never throw', () => {
  const bad = ['22K', 'abc', '', '1e3', '१०', '10,5', ' 10', 'NaN', '--5', '5-', '.5']
  const schemas = { FinenessPpt, Pct, Grams, PositiveRupees, Rupees }
  for (const [name, schema] of Object.entries(schemas)) {
    it.each(bad)(`${name}.safeParse(%j) returns failure without throwing`, (v) => {
      expect(() => schema.safeParse(v)).not.toThrow()
      expect(schema.safeParse(v).success).toBe(false)
    })
  }

  it('a whole doc with malformed values fails validation without throwing', () => {
    const p = { ...piece('old', '22K', 'abc', '22K') }
    expect(() => ExchangeDoc.safeParse(docWith(p))).not.toThrow()
    expect(valid(docWith(p))).toBe(false)
  })

  it('compareDec itself refuses malformed input with a clear error', () => {
    expect(() => compareDec('22K', '1000')).toThrow(TypeError)
  })

  it('repository returns invalid_doc and leaves doc and rev unchanged', async () => {
    const repo = new ExchangeRepo(new KasautiDB(`bad-${ulid()}`), clock)
    const doc = await repo.create()
    const before = await repo.get(doc.id)
    const cases: Command[] = [
      { type: 'addPiece', piece: piece('old', '30', null, '22K') },
      { type: 'addPiece', piece: piece('old', 'abc') },
      { type: 'addPiece', piece: piece('old', '30', 'x') },
      { type: 'setRate', rate: { price: '₹14100', weightBasisGrams: '1', finenessBasisPpt: '24K', taxIncluded: false, source: 's', observedAt: clock.now(), synthetic: false } },
    ]
    for (const c of cases) {
      const r = await repo.dispatch(doc.id, 0, newCommandId(), c)
      expect(r).toMatchObject({ ok: false, code: 'invalid_doc' })
    }
    const p = piece('old')
    const add = await repo.dispatch(doc.id, 0, newCommandId(), { type: 'addPiece', piece: p })
    if (!add.ok) throw new Error(add.message)
    const q = await repo.dispatch(doc.id, 1, newCommandId(), {
      type: 'editQuote',
      n: 1,
      patch: { oldGold: [{ kind: 'fineness_deduction', pieceId: p.id, deductionPct: 'abc', deductionBase: 'value' }] },
    })
    expect(q).toMatchObject({ ok: false, code: 'invalid_doc' })
    const after = await repo.get(doc.id)
    expect(after?.rev).toBe(1)
    expect(after?.pieces).toHaveLength(1)
    expect({ ...after, pieces: [], rev: 0 }).toEqual({ ...before, pieces: [], rev: 0 })
  })
})

describe('double counting', () => {
  it('rejects one old piece priced by two quotes', () => {
    const p = piece('old')
    const r = apply(docWith(p), {
      type: 'editQuote',
      n: 1,
      patch: {
        oldGold: [
          { kind: 'rate_per_gram', pieceId: p.id, rupeesPerGram: '11800', appliesTo: 'gross' },
          { kind: 'lump_credit', pieceIds: [p.id], rupees: '5000' },
        ],
      },
    })
    expect(r).toMatchObject({ ok: false, code: 'duplicate_piece_quote' })
  })

  it('rejects the same piece twice inside one lump credit', () => {
    const p = piece('old')
    const r = apply(docWith(p), { type: 'editQuote', n: 1, patch: { oldGold: [{ kind: 'lump_credit', pieceIds: [p.id, p.id], rupees: '5000' }] } })
    expect(r).toMatchObject({ ok: false, code: 'duplicate_piece_quote' })
  })

  it('rejects one new piece priced twice', () => {
    const p = piece('new')
    const nq = { pieceId: p.id, goldRupeesPerGram: null, making: { kind: 'pct_of_gold' as const, pct: '12' }, wastagePctOfWeight: null }
    expect(apply(docWith(p), { type: 'editQuote', n: 1, patch: { newPieces: [nq, nq] } })).toMatchObject({ ok: false, code: 'duplicate_piece_quote' })
  })

  it('allows one lump credit covering two different pieces', () => {
    const a = piece('old')
    const b = piece('old')
    const r = apply(docWith(a, b), { type: 'editQuote', n: 1, patch: { oldGold: [{ kind: 'lump_credit', pieceIds: [a.id, b.id], rupees: '90000' }] } })
    expect(r.ok && valid(r.doc)).toBe(true)
  })

  it('switching a quoted old piece to "new" is rejected', () => {
    const p = piece('old')
    const q = apply(docWith(p), { type: 'editQuote', n: 1, patch: { oldGold: [{ kind: 'lump_credit', pieceIds: [p.id], rupees: '5000' }] } })
    if (!q.ok) throw new Error(q.message)
    expect(apply(q.doc, { type: 'updatePiece', piece: { ...p, side: 'new' } })).toMatchObject({ ok: false, code: 'bad_reference' })
  })
})

describe('randomised command sequences (2,000 commands)', () => {
  it('keeps every invariant whatever the order of commands', async () => {
    // Deterministic pseudo-random so a failure can be reproduced.
    let seed = 42
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!

    const repo = new ExchangeRepo(new KasautiDB(`fuzz-${ulid()}`), clock)
    const doc = await repo.create()
    let rev = 0
    const usedIds: string[] = []
    const weights = ['10', '30.000', '0', '-1', '010', '5.5', '1e3']

    for (let i = 0; i < 2000; i++) {
      const current = (await repo.get(doc.id))!
      const old = current.pieces.filter((p) => p.side === 'old')
      const cmds: Command[] = [
        { type: 'addPiece', piece: piece(pick(['old', 'new']), pick(weights)) },
        { type: 'removePiece', pieceId: pick([...current.pieces.map((p) => p.id), ulid()]) },
        { type: 'setLang', lang: pick(['hi', 'en']) },
        {
          type: 'editQuote',
          n: 1,
          patch: { oldGold: old.length ? [{ kind: 'lump_credit', pieceIds: [pick(old).id], rupees: pick(['5000', '-1', '0']) }] : [] },
        },
        { type: 'editQuote', n: 1, patch: { oldGold: [] } },
      ]
      // Mix of fresh IDs, replayed IDs (double tap) and stale revs (second tab).
      const cmdId = usedIds.length && rnd() < 0.15 ? pick(usedIds) : newCommandId()
      const expected = rnd() < 0.1 ? rev - 1 : rev
      const before = current.rev

      const r = await repo.dispatch(doc.id, expected, cmdId, pick(cmds))
      const after = (await repo.get(doc.id))!

      // INV: stored doc is always valid (get() would throw otherwise) …
      expect(valid(after)).toBe(true)
      if (r.ok && !r.duplicate) {
        // … rev goes up by exactly one per accepted write
        expect(after.rev).toBe(before + 1)
        usedIds.push(cmdId)
        rev = after.rev
      } else {
        // … and nothing changes on a rejection or a duplicate
        expect(after).toEqual(current)
      }
      // INV: every piece a quote names exists, and is priced only once
      const named = after.versions[0]!.oldGold.flatMap((q) => (q.kind === 'lump_credit' ? q.pieceIds : [q.pieceId]))
      expect(new Set(named).size).toBe(named.length)
      for (const id of named) expect(after.pieces.some((p) => p.id === id && p.side === 'old')).toBe(true)
    }
    expect(rev).toBeGreaterThan(100)
  }, 60_000)
})
