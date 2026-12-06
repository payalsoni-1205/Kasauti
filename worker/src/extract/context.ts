/**
 * Words around a number (or a spoken "none"), used by the rule mapper to pick a field and by the validator to
 * check that the field fits what was actually said. A window never crosses a sentence end or another number.
 *
 * - before:    from the sentence start (or the previous number) up to the number
 * - afterNear: after the number, up to the next comma / "और" / "and" / number / sentence end — words that
 *              describe THIS number ("9 ग्राम नेट", "12 percent of gold", "₹5,000 मिलेंगे")
 */
import type { ParseResult } from '../numbers'
import { key, SUBJECT } from '../numbers/lexicon'

export type Topic = 'purity' | 'making' | 'deduction' | 'gst' | 'weight' | 'rate' | 'wastage' | 'total' | 'cash' | 'credit'
type Two<T extends string> = T | 'mixed' | null

const K = (ws: string[]) => new Set(ws.map(key))

const EXTRA_TOPIC = new Map<string, Topic>([
  ...[...K(['बिल', 'bill', 'टोटल', 'total', 'invoice'])].map((k) => [k, 'total'] as [string, Topic]),
  ...[...K(['कैश', 'cash', 'नकद', 'नगद', 'naqad'])].map((k) => [k, 'cash'] as [string, Topic]),
  ...[...K(['क्रेडिट', 'credit'])].map((k) => [k, 'credit'] as [string, Topic]),
])
export const NET_WORDS = K(['नेट', 'net', 'शुद्ध'])
export const GROSS_WORDS = K(['ग्रॉस', 'ग्रोस', 'gross', 'कुल'])
export const OLD_WORDS = K(['पुराना', 'पुराने', 'पुरानी', 'old'])
export const NEW_WORDS = K(['नया', 'नए', 'नये', 'नई', 'नयी', 'new'])
/** Past or earlier values (INT-08). "पहले" can also mean "first": treated as past, which only makes it safer. */
export const PAST_AFTER = K(['था', 'थी', 'थे', 'was', 'were', 'used'])
export const PAST_BEFORE = K(['पहले', 'earlier', 'previously', 'pichle', 'पिछले', 'पिछली', 'पिछला', 'last', 'was', 'were', 'था', 'थी', 'थे'])
const TO_SHOP = K(['देने', 'देना', 'देनी', 'देंगे', 'दीजिए', 'pay', 'payable', 'give', 'dena', 'dene'])
const TO_FAMILY = K(['मिलेंगे', 'मिलेगा', 'मिलेगी', 'मिलना', 'मिलने', 'वापस', 'get', 'receive', 'return', 'refund', 'milenge'])
const INCLUDED = K(['included', 'inclusive', 'including', 'incl', 'शामिल', 'सहित', 'समेत', 'इंक्लूडेड'])
const BASE_VALUE = K(['value', 'मूल्य', 'कीमत', 'price', 'दाम', 'amount'])
const BASE_GOLD = K(['gold', 'सोने', 'सोना'])
const BASE_WEIGHT = K(['वजन', 'वज़न', 'weight', 'वेट'])
const BASE_LINK = K(['on', 'of', 'पर'])
const NON_GOLD = K(['नग', 'स्टोन', 'stone', 'stones', 'मोती', 'pearl', 'pearls', 'कुंदन', 'kundan', 'lac', 'मीना', 'beads', 'diamond', 'हीरा', 'हीरे'])
const UNVERIFIED = K(['unverified', 'unchecked', 'untested'])
const VERIFY = K(['verified', 'verify', 'checked', 'tested', 'confirmed', 'जाँच', 'जांच', 'जाँचा', 'जांचा', 'चेक', 'टेस्ट', 'प्रमाणित'])
const NEG = K(['not', 'नहीं', 'नही', 'nahi', 'no', 'बिना', 'without'])
const NEAR_STOP = /[,،;]|\s(?:और|and|तथा|but|लेकिन)(?=\s|$)/u

const WORD_RE = /[\p{L}\p{M}]+/gu
const words = (s: string) => [...s.matchAll(WORD_RE)].map((m) => key(m[0]))
const topicOf = (k: string): Topic | null => (SUBJECT.get(k) as Topic | undefined) ?? EXTRA_TOPIC.get(k) ?? null
const has = (ws: string[], set: Set<string>) => ws.some((w) => set.has(w))
const two = <T extends string>(a: boolean, b: boolean, A: T, B: T): Two<T> => (a && b ? 'mixed' : a ? A : b ? B : null)

/** Sentence ends: । ? ! ; newline, and "." unless it is a decimal point between digits. */
function isEnd(t: string, i: number): boolean {
  const c = t[i]
  if (c === '।' || c === '?' || c === '!' || c === ';' || c === '\n' || c === '॥') return true
  if (c === '.') return !(/[0-9०-९]/.test(t[i - 1] ?? '') && /[0-9०-९]/.test(t[i + 1] ?? ''))
  return false
}

export interface Context {
  before: string[]
  afterNear: string[]
  /** Nearest topic word: last one before, else first one just after. Net/gross words count as "weight". */
  topic: Topic | null
  side: Two<'old' | 'new'>
  weightKind: Two<'net' | 'gross'>
  past: boolean
  direction: Two<'to_shop' | 'to_family'>
  included: boolean
  /** What a percentage is of: said right after it ("12% of gold", "5 प्रतिशत वजन पर"). 'unclear' = "on <something else>". */
  percentBase: 'gold_value' | 'weight' | 'unclear' | null
  nonGold: boolean
  /** "not verified", "unverified", "जाँच नहीं" in the same sentence. */
  unverified: boolean
  /** Units of the other numbers in the same sentence. */
  sentenceUnits: (string | null)[]
}

/** Context of any span: a C3 quantity (selfId) or a "none"/issue span (inner words count too). */
export function contextAt(p: ParseResult, span: { start: number; end: number }, selfId?: number, innerWords = false, pairId?: number): Context {
  const t = p.text
  const others = p.quantities.filter((o) => o.id !== selfId && o.id !== pairId && !(o.span.start >= span.start && o.span.end <= span.end))
  let sStart = 0
  for (let i = span.start - 1; i >= 0; i--) if (isEnd(t, i)) { sStart = i + 1; break }
  let sEnd = t.length
  for (let i = span.end; i < t.length; i++) if (isEnd(t, i)) { sEnd = i; break }
  let lo = sStart
  for (const o of others) if (o.span.end <= span.start && o.span.end > lo) lo = o.span.end
  let hi = sEnd
  for (const o of others) if (o.span.start >= span.end && o.span.start < hi) hi = o.span.start
  const tail = t.slice(span.end, hi)
  const stop = tail.search(NEAR_STOP)
  const inner = innerWords ? words(t.slice(span.start, span.end)) : []
  // When another number comes earlier in the sentence, words before the last comma/"और" still describe THAT
  // number ("₹80,000 क्रेडिट, बाकी 70,000 कैश"), so they are left out.
  let head = t.slice(lo, span.start)
  if (lo > sStart) {
    const seps = [...head.matchAll(new RegExp(NEAR_STOP.source, 'gu'))]
    const last = seps[seps.length - 1]
    if (last) head = head.slice(last.index! + last[0].length)
  }
  const before = [...words(head), ...inner]
  const afterNear = words(stop >= 0 ? tail.slice(0, stop) : tail)
  const near = [...before, ...afterNear]

  let topic: Topic | null = null
  for (let i = before.length - 1; i >= 0 && !topic; i--) topic = topicOf(before[i]!)
  for (let i = 0; i < afterNear.length && !topic; i++) topic = topicOf(afterNear[i]!)
  const net = has(near, NET_WORDS)
  const gross = has(near, GROSS_WORDS) && !has(near, K(['बिल', 'bill']))
  if (!topic && (net || gross)) topic = 'weight'

  const sentence = words(t.slice(sStart, sEnd))
  let percentBase: Context['percentBase'] = null
  // "of gold weight" is weight; "of gold value" / "of gold" is value; weight AND value words → unclear.
  const bw = has(afterNear, BASE_WEIGHT), bv = has(afterNear, BASE_VALUE), bg = has(afterNear, BASE_GOLD)
  if (bw && bv) percentBase = 'unclear'
  else if (bw) percentBase = 'weight'
  else if (bv || bg) percentBase = 'gold_value'
  else if (has(afterNear, BASE_LINK)) percentBase = 'unclear'

  return {
    before, afterNear, topic,
    side: two(has(near, OLD_WORDS), has(near, NEW_WORDS), 'old', 'new'),
    weightKind: two(net, gross, 'net', 'gross'),
    past: has(afterNear, PAST_AFTER) || has(before, PAST_BEFORE),
    direction: two(has(near, TO_SHOP), has(near, TO_FAMILY), 'to_shop', 'to_family'),
    included: has(near, INCLUDED),
    percentBase,
    nonGold: has(sentence, NON_GOLD),
    unverified: has(sentence, UNVERIFIED) || (has(sentence, VERIFY) && has(sentence, NEG)),
    sentenceUnits: p.quantities.filter((o) => o.id !== selfId && o.span.start >= sStart && o.span.end <= sEnd).map((o) => o.unit),
  }
}

/** A hallmark half ("22K" + "916") is read with its pair: words before "22K" also describe "916". */
export const contextOf = (p: ParseResult, q: { id: number; span: { start: number; end: number }; hallmark?: number }) => {
  const pair = q.hallmark !== undefined ? p.quantities.find((o) => o.id === q.hallmark) : undefined
  const span = pair ? { start: Math.min(q.span.start, pair.span.start), end: Math.max(q.span.end, pair.span.end) } : q.span
  return contextAt(p, span, q.id, false, pair?.id)
}
