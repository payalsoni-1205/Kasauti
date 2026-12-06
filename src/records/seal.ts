/**
 * Seal (termsHash) and export hash (tasks 2-B1, 2-B2).
 *
 * - Canonical JSON (RFC 8785 style for our data): object keys sorted, no spaces, strings JSON-escaped.
 *   Our documents hold only strings, booleans, null and small integers, so number formatting is exact.
 * - SHA-256 with Web Crypto (same in the browser and in Node 20+).
 * - The sealed terms are stored as the exact canonical text, so a seal can be checked later without
 *   re-deriving anything: hash(text) must equal termsHash, and the version's own terms must still match it.
 */
// Imports only store modules that do not import the reducer (the reducer imports this file).
import { confirmationState } from '../store/fields'
import type { ExchangeDoc, QuoteVersion } from '../store/types'

export const TERMS_FORMAT = 'kasauti-terms/2'
/** Recorded inside every seal: which calculation rules the family saw. */
/** Placeholder until A versions the engine; A should bump this whenever calculation rules change. */
export const ENGINE_ID = 'kasauti-engine/2026-12-06 (A: src/engine)'

export function canonical(v: unknown): string {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error('canonical: only safe integers are allowed (money is a string)')
    return String(v)
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  throw new Error(`canonical: unsupported value ${typeof v}`)
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const quotePart = (v: QuoteVersion) => ({ n: v.n, parentN: v.parentN, createdAt: v.createdAt, oldGold: v.oldGold, newPieces: v.newPieces, gst: v.gst, otherCharges: v.otherCharges, shopQuoted: v.shopQuoted })

/** Exactly what is sealed when version n is accepted: the terms, the pieces and rate they rest on, and every confirmation. */
export function termsText(doc: ExchangeDoc, n: number): string {
  const v = doc.versions.find((x) => x.n === n)
  if (!v) throw new Error(`no version ${n}`)
  return canonical({
    format: TERMS_FORMAT,
    engine: ENGINE_ID,
    exchangeId: doc.id,
    version: quotePart(v),
    pieces: doc.pieces,
    rate: doc.rate,
    // Who confirmed each value and when, not only the value.
    confirmed: confirmationState(doc).fields.map((f) => {
      const c = doc.confirmations.find((x) => x.key === f.key && x.value === f.value)
      return { key: f.key, value: f.value, by: c?.by ?? null, at: c?.at ?? null }
    }),
  })
}

/** Build the accept command's seal. Throws if the latest version is not n. */
export async function prepareSeal(doc: ExchangeDoc, n: number): Promise<{ terms: string; termsHash: string }> {
  if (doc.versions.at(-1)?.n !== n) throw new Error('only the latest version can be accepted')
  const terms = termsText(doc, n)
  return { terms, termsHash: await sha256(terms) }
}

export type SealCheck = { n: number; ok: true } | { n: number; ok: false; problem: 'hash_mismatch' | 'terms_changed' | 'missing_terms' }

/** INV-2: every accepted version still matches its seal. Run on load and before export/import. */
export async function checkSeals(doc: ExchangeDoc): Promise<SealCheck[]> {
  const out: SealCheck[] = []
  for (const v of doc.versions) {
    if (v.termsHash === null) continue
    if (!v.sealed) {
      out.push({ n: v.n, ok: false, problem: 'missing_terms' })
      continue
    }
    if ((await sha256(v.sealed.terms)) !== v.termsHash) {
      out.push({ n: v.n, ok: false, problem: 'hash_mismatch' })
      continue
    }
    let sealedQuote: unknown
    try {
      sealedQuote = (JSON.parse(v.sealed.terms) as { version: unknown }).version
    } catch {
      out.push({ n: v.n, ok: false, problem: 'hash_mismatch' })
      continue
    }
    if (canonical(sealedQuote) !== canonical(quotePart(v))) {
      out.push({ n: v.n, ok: false, problem: 'terms_changed' })
      continue
    }
    // While the accepted version is the latest, nothing it rests on may differ from the snapshot either.
    if (doc.versions.at(-1)?.n === v.n) {
      const t = JSON.parse(v.sealed.terms) as { format: string; pieces: unknown; rate: unknown; confirmed: { key: string; value: string; by?: unknown; at?: unknown }[] }
      const full = t.format !== 'kasauti-terms/1' // /1 sealed only key + value; /2 also who and when
      const now = confirmationState(doc).fields.map((f) => {
        const c = doc.confirmations.find((x) => x.key === f.key && x.value === f.value)
        // A missing confirmation is evidence too: it must fail, never be filled in from the field.
        return full ? { key: f.key, value: f.value, by: c?.by ?? null, at: c?.at ?? null } : { key: f.key, value: c ? c.value : null }
      })
      const then = t.confirmed.map((c) => (full ? { key: c.key, value: c.value, by: c.by ?? null, at: c.at ?? null } : { key: c.key, value: c.value }))
      if (canonical(t.pieces) !== canonical(doc.pieces) || canonical(t.rate) !== canonical(doc.rate) || canonical(then) !== canonical(now)) {
        out.push({ n: v.n, ok: false, problem: 'terms_changed' })
        continue
      }
    }
    out.push({ n: v.n, ok: true })
  }
  return out
}

/** First 4 + last 4 hex characters, for people to compare by eye ("a1b2…c3d4"). */
export const shortHash = (h: string) => `${h.slice(0, 4)}…${h.slice(-4)}`

/**
 * The exchange exactly as accepted in version n, rebuilt from its seal: its own pieces, rate and
 * confirmations. Use this to show or export an accepted version (never the current working data).
 */
export function docAtAcceptance(doc: ExchangeDoc, n: number): ExchangeDoc | null {
  const v = doc.versions.find((x) => x.n === n)
  if (!v?.sealed) return null
  const t = JSON.parse(v.sealed.terms) as { pieces: ExchangeDoc['pieces']; rate: ExchangeDoc['rate']; confirmed: { key: string; value: string; by: 'owner' | 'operator' | null; at: string | null }[] }
  return {
    ...doc,
    pieces: t.pieces,
    rate: t.rate,
    versions: doc.versions.filter((x) => x.n <= n),
    // Old (terms/1) seals did not record who or when: keep that as "not recorded", never guess.
    confirmations: t.confirmed.map((c) => ({ key: c.key, value: c.value, by: c.by ?? null, at: c.at ?? null })),
    events: doc.events,
  }
}
