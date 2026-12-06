/**
 * Turns proposed {candidateId, fieldId} pairs (from the rule mapper or from Lyzr) into drafts.
 *
 * The only place drafts are made. Values, units and spans come ONLY from C3's parse (INT-09): an assignment carries
 * no value, and anything else in it is ignored. Every draft is unconfirmed (INT-04).
 *
 * The mapper can only ever leave things out or make them safer, never make a claim safer by omission:
 * - every C3 number gets a deterministic "claim" (field from its words + full financial meaning + safety issues);
 * - a mapper may only choose the field the words point to (Lyzr may not move an old-gold rate into rate.price);
 * - each draft is checked against ALL claims for its field and the related fields, mapped or not
 *   (Astra C41-01/13, C410-01/03/04).
 * "ready" means "may be prefilled for the family to confirm" — never "may be calculated".
 */
import { Dec, type ParseResult, type Quantity, type Span } from '../numbers'
import { contextAt, contextOf, type Context, type Topic } from './context'
import { accept, isFieldKey, SUBJECT_KEYS, ZERO_FIELD, type FieldKey, type FieldUnit, type RefuseReason, type ValueKind } from './fields'
import { candidateId, ruleKeyFor, type NoFieldReason } from './rules'

export type DraftStatus =
  /** May be prefilled on the confirm screen. Still unconfirmed; never used for a calculation until confirmed. */
  | 'ready'
  /** Two or more claims (or a value and "not known"/"none") for one field. Shown side by side, never prefilled. */
  | 'conflict'
  /** Shown with its reason, never prefilled. */
  | 'review'

const BLOCKING = {
  // → conflict
  competing_values: 'conflict', // another claim for this field with a different meaning (value, unit, basis, side, direction…)
  several_statements: 'conflict', // a piece field said more than once: may be two pieces (C41-03)
  unresolved_evidence: 'conflict', // an ambiguous / approximate / bound value for this field elsewhere (C41-13)
  unreadable_value: 'conflict', // C3 refused a number for this field (C41-13)
  also_said_unknown: 'conflict', // INT-02
  also_said_none: 'conflict',
  // → review
  out_of_range: 'review', // INT-03
  past_value: 'review', // INT-08
  no_field_word: 'review', // no spoken word names this field (C41-02)
  side_unclear: 'review', // both "old" and "new" (C41-07, C410-05)
  weight_kind_unclear: 'review', // both "net" and "gross"
  net_more_than_gross: 'review', // D01 / C410-04
  hallmark_mismatch: 'review', // D02: 22K999
  not_verified: 'review', // "purity not verified" (R10-07)
  confirm_direction: 'review', // D04/05: cash to whom
  gst_inclusion_said: 'review', // D06: "GST included"
  percent_base_unclear: 'review', // "12% on labour", "of gold weight value"
  percent_base_unsupported: 'review', // making % of weight: B/A have no such making kind (C410-02)
} as const

export type DraftIssue =
  | keyof typeof BLOCKING
  // informational: the draft may still be ready; the screen must show these and get them confirmed
  | 'confirm_rate_basis' // INT-06: purity basis and GST inclusion are never guessed
  | 'confirm_percent_base' // what the % is of was not said
  | 'which_piece' // piece keys: the screen asks which piece
  | 'gross_assumed' // plain "वज़न 10 ग्राम": taken as gross weight
  | 'has_non_gold' // stones etc. in the same sentence: non-gold content must be confirmed
  | 'repeated' // the same claim said again; kept once

export interface Draft {
  /** Candidate id: "q<n>" for a C3 quantity, "z<n>" for a spoken "none". */
  id: string
  key: FieldKey
  /** Exact decimal string from C3. Never computed, rounded or converted here. */
  value: string
  unit: FieldUnit
  kind?: ValueKind
  basis?: { perGrams: string; finenessPpt: null; taxIncluded: null }
  /** For making / deduction percentages: what the % is of, only if spoken. */
  percentBase?: 'gold_value' | 'weight' | null
  /** For cash: who pays whom, only if spoken. */
  direction?: 'to_shop' | 'to_family' | null
  side: 'old' | 'new' | null
  /** The transcript words this value came from (INT-05), and where they are. */
  sourceText: string
  span: Span
  status: DraftStatus
  issues: DraftIssue[]
  origin: 'rules' | 'lyzr'
  confirmed: false
}

export type UnusedReason =
  | NoFieldReason | RefuseReason
  | 'not_stated' | 'unknown_candidate' | 'unknown_field' | 'assigned_twice' | 'not_mapped'
  | 'topic_mismatch' | 'side_mismatch' | 'weight_kind_mismatch' | 'possible_rate_basis' | 'disagrees_with_words'
export interface Unused { candidateId: string; text: string; span: Span; reason: UnusedReason; detail?: string }

/** Things the confirm screen must ask, because voice gave no usable value. */
export interface Ask { topic: string; reason: 'speaker_said_unknown' | 'karat_only' | 'no_value' }

/** C3 says a number may become a draft only if it was plainly stated. */
export function isEligible(q: Quantity): boolean {
  return q.status === 'stated' && !q.bare && !q.basisUnclear && !q.approximate && q.bound === undefined && q.value !== ''
}

/** Fields a spoken topic word allows. */
const TOPIC_KEYS: Record<Topic, FieldKey[]> = {
  ...(SUBJECT_KEYS as Record<'purity' | 'making' | 'deduction' | 'gst' | 'weight' | 'rate' | 'wastage', FieldKey[]>),
  total: ['quote.shop.billTotal'],
  cash: ['quote.shop.cash'],
  credit: ['quote.shop.credit'],
}

function notStatedDetail(q: Quantity): string {
  if (q.status !== 'stated') return q.ambiguity?.kind ?? q.status
  if (q.bare) return 'bare'
  if (q.basisUnclear) return 'basis_unclear'
  if (q.approximate) return 'approximate'
  if (q.bound !== undefined) return 'bound'
  return 'stated'
}

const isBlocking = (i: DraftIssue) => i in BLOCKING
function flag(d: Draft, issue: DraftIssue) {
  if (!d.issues.includes(issue)) d.issues.push(issue)
  const s = (BLOCKING as Record<string, 'conflict' | 'review'>)[issue]
  if (s === 'conflict' || (s === 'review' && d.status === 'ready')) d.status = s
}
const RANK: Record<DraftStatus, number> = { ready: 0, review: 1, conflict: 2 }

/** Fields where old/new matters. Cash, GST and shop totals are about the whole bill. */
const sideMatters = (k: FieldKey) => k.startsWith('piece.') || k.startsWith('quote.old') || k.startsWith('quote.new') || k === 'rate.price'

/** Everything a claim means, for comparing two claims (C410-01). Equal numbers can be different claims. */
interface Meaning { sig: string; ctx: Context }
const meaningOf = (d: Draft, ctx: Context): Meaning => ({
  ctx,
  sig: [d.value, d.unit, d.kind ?? '', d.basis?.perGrams ?? '', d.side ?? '', d.direction ?? '', d.percentBase ?? '', ctx.included ? 'incl' : ''].join('|'),
})

type Assessed = { draft: Draft; meaning: Meaning } | { refused: UnusedReason; detail?: string }

/**
 * Build one draft from one C3 quantity for one field, with every check that depends only on that number and its
 * words. Used for mapped candidates AND, with the field from its words, for every other number in the transcript.
 */
function assess(p: ParseResult, q: Quantity, field: FieldKey, origin: Draft['origin']): Assessed {
  const a = accept(field, q)
  if ('refused' in a) return { refused: a.refused }
  const c = contextOf(p, q)
  if (c.topic && !TOPIC_KEYS[c.topic].includes(field)) return { refused: 'topic_mismatch', detail: c.topic }
  const isWeight = field === 'piece.?.grossWeight' || field === 'piece.?.netWeight'
  if ((field === 'piece.?.grossWeight' && c.weightKind === 'net') || (field === 'piece.?.netWeight' && (c.weightKind === null || c.weightKind === 'gross'))) {
    return { refused: 'weight_kind_mismatch', detail: c.weightKind ?? 'unsaid' }
  }
  // "10 ग्राम सोना 62500 रुपये का": the grams may be the price basis, not a piece's weight.
  if (isWeight && c.topic !== 'weight' && c.sentenceUnits.includes('INR')) return { refused: 'possible_rate_basis' }
  const isOld = field.startsWith('quote.old'), isNew = field.startsWith('quote.new')
  if ((isOld && c.side === 'new') || (isNew && c.side === 'old')) return { refused: 'side_mismatch', detail: c.side ?? undefined }

  const d: Draft = {
    id: candidateId(q), key: field, value: q.value, unit: a.unit,
    ...(a.kind ? { kind: a.kind } : {}), ...(a.basis ? { basis: a.basis } : {}),
    side: isOld ? 'old' : isNew ? 'new' : c.side === 'mixed' ? null : c.side,
    sourceText: p.text.slice(q.span.start, q.span.end), span: q.span,
    status: 'ready', issues: [], origin, confirmed: false,
  }
  commonChecks(d, c, field)
  // C41-02: a field needs a spoken word that names it. Only "22K916" fineness and "₹ per gram" rates name themselves.
  const selfNamed = field === 'piece.?.evidence.?.fineness' || ((field === 'rate.price' || field === 'quote.old.?.rupeesPerGram') && q.per !== null)
  if (!c.topic && !selfNamed) flag(d, 'no_field_word')
  if (a.outOfRange) flag(d, 'out_of_range')
  if (a.basis) flag(d, 'confirm_rate_basis')
  if (isWeight) {
    if (c.weightKind === 'mixed') flag(d, 'weight_kind_unclear')
    if (field === 'piece.?.grossWeight' && c.weightKind === null) flag(d, 'gross_assumed')
    if (c.nonGold) flag(d, 'has_non_gold')
  }
  if (field === 'quote.shop.cash') {
    d.direction = c.direction === 'mixed' ? null : c.direction
    if (d.direction === null) flag(d, 'confirm_direction')
  }
  if (field === 'quote.gst' && c.included) flag(d, 'gst_inclusion_said')
  if (a.unit === 'pct' && (field === 'quote.new.?.making' || field === 'quote.old.?.deductionPct')) {
    d.percentBase = c.percentBase === 'unclear' ? null : c.percentBase
    if (c.percentBase === 'unclear') flag(d, 'percent_base_unclear')
    else if (c.percentBase === null) flag(d, 'confirm_percent_base')
    else if (field === 'quote.new.?.making' && c.percentBase === 'weight') {
      // C410-02: making "% of weight" is not B's pct_of_gold. Never give it a compatible-looking kind.
      delete d.kind
      flag(d, 'percent_base_unsupported')
    }
  }
  if (field === 'piece.?.evidence.?.fineness') {
    if (c.unverified) flag(d, 'not_verified')
    const k = q.hallmark !== undefined ? p.quantities.find((o) => o.id === q.hallmark) : undefined
    if (k && k.unit === 'karat') {
      // D02: karat × 1000 ≈ fineness × 24 (22K ↔ 916, 18K ↔ 750, 14K ↔ 585, 24K ↔ 999). Only a check; nothing is converted.
      const diff = Dec.parse(k.value)!.mul(Dec.of(1000)).sub(Dec.parse(q.value)!.mul(Dec.of(24)))
      const lim = Dec.of(360) // 15 ppt
      if (diff.cmp(lim) > 0 || diff.cmp(Dec.of(0).sub(lim)) < 0) flag(d, 'hallmark_mismatch')
    }
  }
  return { draft: d, meaning: meaningOf(d, c) }
}

/** Checks shared by numbers and spoken "none". */
function commonChecks(d: Draft, c: Context, field: FieldKey) {
  if (sideMatters(field) && c.side === 'mixed') flag(d, 'side_unclear')
  if (c.past) flag(d, 'past_value')
}

export function buildDrafts(
  p: ParseResult,
  proposed: readonly unknown[],
  origin: 'rules' | 'lyzr',
  noField: ReadonlyMap<string, NoFieldReason> = new Map(),
): { drafts: Draft[]; unused: Unused[]; asks: Ask[] } {
  const made: { draft: Draft; meaning: Meaning; q?: Quantity }[] = []
  const unused: Unused[] = []
  const asks: Ask[] = []
  const byId = new Map(p.quantities.map((q) => [candidateId(q), q]))
  const sourceOf = (s: Span) => p.text.slice(s.start, s.end)

  // Read only the two strings we need; ignore everything else an outside mapper may have sent.
  const pairs: { id: string; field: string }[] = []
  for (const a of proposed) {
    if (!a || typeof a !== 'object') continue
    const id = (a as Record<string, unknown>).candidateId
    const field = (a as Record<string, unknown>).fieldId
    if (typeof id === 'string' && typeof field === 'string') pairs.push({ id, field })
  }
  const count = new Map<string, number>()
  for (const x of pairs) count.set(x.id, (count.get(x.id) ?? 0) + 1)
  const reported = new Set<string>()
  const unusedAt = (id: string, span: Span | undefined, reason: UnusedReason, detail?: string) => {
    if (reported.has(id)) return
    reported.add(id)
    unused.push({ candidateId: id, text: span ? sourceOf(span) : '', span: span ?? { start: 0, end: 0, text: '' }, reason, ...(detail ? { detail } : {}) })
  }

  // ---- 0. a deterministic claim for every C3 number, mapped or not
  type Claim = { q: Quantity; key: FieldKey; a: Assessed }
  const claims: Claim[] = []
  const ruleKey = new Map<Quantity, FieldKey | null>()
  for (const q of p.quantities) {
    const k = ruleKeyFor(p, q)
    ruleKey.set(q, typeof k === 'string' ? k : null)
    if (typeof k !== 'string') continue
    if (q.status === 'superseded' || q.status === 'negated') continue // corrected or denied: not a competing claim
    claims.push({ q, key: k, a: assess(p, q, k, origin) })
  }

  // ---- 1. mapped numbers
  for (const { id, field } of pairs) {
    const q = byId.get(id)
    if (!q) { unusedAt(id, undefined, 'unknown_candidate'); continue }
    if (!isEligible(q)) { unusedAt(id, q.span, 'not_stated', notStatedDetail(q)); continue }
    if (!isFieldKey(field)) { unusedAt(id, q.span, 'unknown_field'); continue }
    if ((count.get(id) ?? 0) > 1) { unusedAt(id, q.span, 'assigned_twice'); continue }
    const r = assess(p, q, field, origin)
    if ('refused' in r) { unusedAt(id, q.span, r.refused, r.detail); continue }
    // C410-03: when the words point to a field, a mapper may not choose another one.
    const words = ruleKey.get(q)
    if (words && words !== field) { unusedAt(id, q.span, 'disagrees_with_words', words); continue }
    made.push({ ...r, q })
  }

  // ---- 2. spoken "none" for a charge → a 0 draft, with the same side / past checks (C41-05)
  p.zeros.forEach((z, i) => {
    const f = z.subject ? ZERO_FIELD[z.subject] : undefined
    if (!f) return
    const id = `z${i}`
    const c = contextAt(p, z.span, undefined, true)
    const isOld = f.key.startsWith('quote.old'), isNew = f.key.startsWith('quote.new')
    if ((isOld && c.side === 'new') || (isNew && c.side === 'old')) { unusedAt(id, z.span, 'side_mismatch', c.side ?? undefined); return }
    const d: Draft = {
      id, key: f.key, value: '0', unit: f.unit, ...(f.kind ? { kind: f.kind } : {}),
      side: isOld ? 'old' : isNew ? 'new' : null,
      sourceText: sourceOf(z.span), span: z.span, status: 'ready', issues: [], origin, confirmed: false,
    }
    commonChecks(d, c, f.key)
    if (z.conflict) flag(d, 'also_said_none')
    if (f.key.includes('?')) flag(d, 'which_piece')
    made.push({ draft: d, meaning: meaningOf(d, c) })
  })
  for (const m of made) if (m.draft.key.includes('?')) flag(m.draft, 'which_piece')

  // ---- 3. every draft against every other claim for its field, mapped or not (C41-01, C410-01/03)
  const drafted = new Set(made.map((m) => m.q).filter(Boolean))
  for (const m of made) {
    const d = m.draft
    for (const cl of claims) {
      if (cl.q === m.q || cl.key !== d.key) continue
      if (!isEligible(cl.q)) { flag(d, 'unresolved_evidence'); continue }
      if ('refused' in cl.a) continue // its own words say it is not this field
      if (drafted.has(cl.q)) continue // both drafted: compared when grouping below
      if (d.key.startsWith('piece.')) { flag(d, 'several_statements'); continue }
      if (cl.a.meaning.sig !== m.meaning.sig) { flag(d, d.id.startsWith('z') ? 'also_said_none' : 'competing_values'); continue }
      // Same claim said again: take over its blocking issues, so leaving it out cannot make the draft safer.
      flag(d, 'repeated')
      for (const i of cl.a.draft.issues) if (isBlocking(i)) flag(d, i)
    }
  }
  // C410-04: net heavier than gross, against every weight claim in the transcript.
  const weightClaims = [
    ...claims.filter((c) => isEligible(c.q) && !('refused' in c.a)).map((c) => ({ q: c.q, key: c.key, value: c.q.value })),
  ]
  for (const m of made) {
    const d = m.draft
    const other = d.key === 'piece.?.grossWeight' ? 'piece.?.netWeight' : d.key === 'piece.?.netWeight' ? 'piece.?.grossWeight' : null
    if (!other) continue
    for (const w of weightClaims) {
      if (w.key !== other || w.q === m.q) continue
      const net = Dec.parse(d.key === 'piece.?.netWeight' ? d.value : w.value)!
      const gross = Dec.parse(d.key === 'piece.?.grossWeight' ? d.value : w.value)!
      if (net.cmp(gross) > 0) flag(d, 'net_more_than_gross')
    }
  }
  // Numbers C3 refused to read block the field their words name (C41-13).
  for (const iss of p.issues) {
    const c = contextAt(p, iss.span, undefined, false)
    if (!c.topic) continue
    for (const m of made) if (TOPIC_KEYS[c.topic].includes(m.draft.key)) flag(m.draft, 'unreadable_value')
  }
  // INT-02: "not known" for a topic blocks every value for that topic.
  for (const u of p.unknowns) {
    if (!u.subject) continue
    asks.push({ topic: u.subject, reason: 'speaker_said_unknown' })
    for (const m of made) if ((SUBJECT_KEYS[u.subject] ?? []).includes(m.draft.key)) flag(m.draft, 'also_said_unknown')
  }

  // ---- 4. one field, several drafts
  const byKey = new Map<string, typeof made>()
  for (const m of made) byKey.set(m.draft.key, [...(byKey.get(m.draft.key) ?? []), m])
  const out: Draft[] = []
  for (const group of byKey.values()) {
    if (group.length === 1) { out.push(group[0]!.draft); continue }
    if (group[0]!.draft.key.startsWith('piece.')) {
      // Two weights may be two pieces, even when equal (C41-03). Keep every statement; the family assigns pieces.
      const differ = new Set(group.map((m) => m.draft.value)).size > 1
      for (const m of group) { flag(m.draft, differ ? 'competing_values' : 'several_statements'); out.push(m.draft) }
    } else if (new Set(group.map((m) => m.meaning.sig)).size > 1) {
      for (const m of group) { flag(m.draft, m.draft.value === '0' && m.draft.id.startsWith('z') ? 'also_said_none' : 'competing_values'); out.push(m.draft) }
    } else {
      // Same claim said again: keep one, with the most cautious status and every issue (order-independent, C41-04).
      const keep = group[0]!.draft
      for (const { draft: d } of group.slice(1)) {
        for (const i of d.issues) if (!keep.issues.includes(i)) keep.issues.push(i)
        if (RANK[d.status] > RANK[keep.status]) keep.status = d.status
      }
      flag(keep, 'repeated')
      out.push(keep)
    }
  }
  out.sort((a, b) => a.span.start - b.span.start || a.id.localeCompare(b.id))

  // ---- 5. everything not turned into a draft, with a reason (INT-05; R10-10: omitted numbers stay visible)
  for (const q of p.quantities) {
    const id = candidateId(q)
    if (reported.has(id) || out.some((d) => d.id === id)) continue
    if (!isEligible(q)) unusedAt(id, q.span, 'not_stated', notStatedDetail(q))
    else if (q.unit === 'karat') {
      if (q.hallmark !== undefined && out.some((d) => d.id === `q${q.hallmark}`)) continue
      unusedAt(id, q.span, 'karat_only')
      asks.push({ topic: 'purity', reason: 'karat_only' })
    } else if (ruleKey.get(q) && origin === 'lyzr') unusedAt(id, q.span, 'not_mapped', ruleKey.get(q)!)
    else unusedAt(id, q.span, noField.get(id) ?? 'no_topic')
  }
  return { drafts: out, unused, asks }
}
