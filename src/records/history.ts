/**
 * Calculating an accepted version from its seal.
 *
 * The engine's public entry (computeBreakdown) validates a CURRENT document, whose confirmations must name a
 * person and a time. A rebuilt historical snapshot may not know who confirmed (old terms/1 seals), so it is
 * calculated with the engine's build() after the same gates, checked against the sealed values:
 *  - nothing the breakdown needs is missing;
 *  - every material field of the snapshot has a sealed confirmation with exactly that value.
 */
import { build } from '../engine/compute'
import type { BreakdownResult } from '../engine/types'
import { materialFields, missingForBreakdown } from '../store/fields'
import type { AcceptedSnapshot } from './seal'

export function breakdownAt(snap: AcceptedSnapshot): BreakdownResult {
  const missing = missingForBreakdown(snap.doc)
  if (missing.length) return { status: 'not_ready', missing }
  const sealed = new Map(snap.confirmed.map((c) => [c.key, c.value]))
  const unconfirmed = materialFields(snap.doc).filter((f) => sealed.get(f.key) !== f.value).map((f) => f.key)
  if (unconfirmed.length) return { status: 'unconfirmed', keys: unconfirmed }
  return { status: 'ok', breakdown: build(snap.doc) }
}

/** "owner" / "helper" / "not recorded", for display. */
export function confirmerLabel(by: 'owner' | 'operator' | null, lang: 'hi' | 'en'): string {
  if (by === 'owner') return lang === 'hi' ? 'मालिक' : 'owner'
  if (by === 'operator') return lang === 'hi' ? 'सहायक' : 'helper'
  return lang === 'hi' ? 'दर्ज नहीं' : 'not recorded'
}
