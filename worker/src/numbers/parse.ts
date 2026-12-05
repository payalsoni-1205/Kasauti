/**
 * C3 — reads every number in a transcript, exactly, with its unit, rate basis and where it came from.
 * It never decides which field a number belongs to (C4) and never confirms anything (C9): every result has
 * `confirmed: false`. When something cannot be read safely it returns an issue or a non-'stated' status —
 * it never drops a sign, a decimal digit, a negation or a modifier and returns a usable-looking value instead.
 */
import { Dec, HALF, QUARTER } from './decimal'
import { parseDigits } from './digits'
import {
  AND, APPROX_AFTER, APPROX_BEFORE, ATTACHED_ONLY, BASIS_FOLLOW, BETWEEN_FILLER, BETWEEN_WORD, BOUND_AFTER, BOUND_BEFORE, BUT,
  DECIMAL_POINT, FRAC_PREFIX, FRAC_WORD, HALF_WORDS, HEDGE_AFTER, HEDGE_BEFORE, INFO_WORDS, KARAT_VALUES, KOI, MINUS_WORDS, MULT,
  NEGATION, NOT_CHARGED_WORDS, NOT_GIVEN_WORDS, OR, PER, POSSESSIVE, RANGE, SMALL, SUBJECT, UNIT_AFTER, UNIT_BEFORE, UNKNOWN_PHRASES,
  UNSUPPORTED_FRACTION_WORDS, WAIVE_WORDS, ZERO_ALLOWED, ZERO_BEFORE, key, unsupportedUnitWord,
  INSTEAD, PLUS_WORDS, RANGE_WORDS, SCOPE_SKIP, SCOPE_SKIP_AFTER, STONE_WORDS, ZERO_BLOCKERS,
  type Subject, type Unit,
} from './lexicon'

/** Offsets into the ORIGINAL transcript (not a normalised copy). */
export interface Span { start: number; end: number; text: string }

export interface Quantity {
  id: number
  /** Exact decimal string, e.g. "62500", "12.5". Never a float, never negative. */
  value: string
  unit: Unit | null
  /** True when the unit/basis was copied from a linked number ("10 नहीं 12 ग्राम", "10 or 12 grams"). */
  unitInferred: boolean
  /** Rate basis for money: ₹62,500 per 10 g → { value: "10", unit: "g" }. */
  per: { value: string; unit: 'g' | 'tola' } | null
  span: Span
  source: 'digits' | 'words' | 'mixed'
  /**
   * stated: usable after confirmation · superseded: replaced by a spoken correction · ambiguous: alternatives,
   * range, unclear correction, or conflicts with "not known" · negated: the speaker said it is NOT this value.
   * Only 'stated' values may be offered as drafts.
   */
  status: 'stated' | 'superseded' | 'ambiguous' | 'negated'
  supersededBy?: number
  corrects?: number
  ambiguity?: {
    kind: 'or' | 'range' | 'adjacent' | 'arithmetic' | 'unclear_correction' | 'conflicts_with_unknown' | 'conflicts_with_zero' | 'bound' | 'approximate' | 'hedged' | 'basis_unclear' | 'stone_carat'
    with: number[]
  }
  /** "कम से कम 10", "at most 12", "10 से ज़्यादा": a limit, never an exact value. */
  bound?: 'min' | 'max' | 'gt' | 'lt'
  /** The other half of a compact hallmark ("22K916"). Both always share one status. */
  hallmark?: number
  /** Money followed by a weight without a clear "का"/"per" ("62,500 रुपये 10 ग्राम", "₹500 10 ग्राम का हार"). */
  basisUnclear?: { quantity: number }
  /** "लगभग", "about" before the number. */
  approximate: boolean
  /** A single small number word with no unit ("दो"): may not be a quantity at all (e.g. the verb "दो"). */
  bare: boolean
}

export interface Mention {
  subject: Subject | null
  span: Span
  /** A number for the same subject in the same clause contradicts this mention ("making free but ₹500 making"). */
  conflict?: boolean
}
export type IssueCode = 'invalid_number' | 'negative_number' | 'invalid_fraction' | 'invalid_basis' | 'unclear_unit' | 'unsupported_expression'
export interface Issue { code: IssueCode; message: string; span: Span }

export interface ParseResult {
  /** The transcript exactly as given; all spans index into it. */
  text: string
  quantities: Quantity[]
  /** The speaker said a value is not known ("शुद्धता पता नहीं", "weight not measured"). Never fill these in. */
  unknowns: Mention[]
  /** The speaker said a charge is explicitly none ("कोई making charge नहीं"). Not the same as missing. */
  zeros: Mention[]
  /** Text that looked like a number but could not be read safely. No value is returned for it. */
  issues: Issue[]
  /** Parsing never confirms. Every value must be confirmed by a person (C9). */
  confirmed: false
}

interface Tok { kind: 'num' | 'word' | 'punct'; text: string; k: string; start: number; end: number; attached: boolean }

const SENTENCE_END = new Set(['.', '।', '॥', '?', '!', ';'])
const MINUS_SIGNS = new Set(['-', '−', '–', '—'])
const CHARGE_WORDS = new Set(['charge', 'charges', key('चार्ज'), key('चार्जेस')])

/** Tokenises the ORIGINAL text (no normalisation), so offsets stay true to the transcript. */
export function tokenize(text: string): Tok[] {
  // digits with any run of separators between digit groups, so "1,,000" and "1..5" stay ONE (invalid) token
  const re = /([0-9०-९]+(?:[.,]+[0-9०-९]+)*)|([\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)?)|(\S)/gu
  const out: Tok[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const start = m.index
    const end = start + m[0].length
    const prev = out[out.length - 1]
    out.push({
      kind: m[1] ? 'num' : m[2] ? 'word' : 'punct',
      text: m[0],
      k: key(m[0].replace('’', "'")),
      start,
      end,
      attached: prev !== undefined && prev.end === start,
    })
  }
  return out
}

class Invalid {
  constructor(readonly code: IssueCode, readonly message: string, readonly next: number) {}
}

type Value = { t: 'value'; v: Dec; next: number; digit: boolean; comma: boolean; lang: 'hi' | 'en' | 'digit'; tens: boolean; small: number | null; whole: boolean }
type Term = Value | { t: 'hundred'; next: number } | { t: 'big'; mult: number; next: number } | { t: 'point'; next: number } | { t: 'and'; next: number } | { t: 'a'; next: number }

const ONE = Dec.of(1)
const isWhole = (d: Dec) => !d.toString().includes('.')

function readTerm(toks: Tok[], j: number): Term | Invalid | null {
  const tok = toks[j]
  if (!tok) return null
  if (tok.kind === 'num') {
    const d = parseDigits(tok.text)
    if (!d.ok) return new Invalid('invalid_number', d.error, j + 1)
    const v = Dec.parse(d.value)!
    return { t: 'value', v, next: j + 1, digit: true, comma: tok.text.includes(','), lang: 'digit', tens: false, small: null, whole: isWhole(v) }
  }
  if (tok.kind !== 'word') return null
  const fp = FRAC_PREFIX.get(tok.k)
  if (fp) {
    const nextTok = toks[j + 1]
    if (nextTok && (FRAC_PREFIX.has(nextTok.k) || FRAC_WORD.has(nextTok.k))) {
      const inner = readTerm(toks, j + 1)
      return new Invalid('invalid_fraction', 'Two fraction words cannot be combined', inner && 'next' in inner ? inner.next : j + 2)
    }
    const nx = readTerm(toks, j + 1)
    if (nx instanceof Invalid) return nx
    // "सवा लाख" = 1.25 lakh, "सवा सौ" = 125, "पौने सौ" = 75: the fraction applies to "one" of the multiplier
    if (nx && (nx.t === 'hundred' || nx.t === 'big')) {
      const v = fp === 'plus_half' ? ONE.add(HALF) : fp === 'plus_quarter' ? ONE.add(QUARTER) : ONE.sub(QUARTER)
      return { t: 'value', v, next: j + 1, digit: false, comma: false, lang: 'hi', tens: false, small: null, whole: false }
    }
    if (!nx || nx.t !== 'value') return null // a fraction word with no number after it is just a word
    if (nx.comma || !nx.whole || nx.v.cmp(ONE) < 0) {
      return new Invalid('invalid_fraction', 'A fraction word needs a whole number of at least 1 after it', nx.next)
    }
    const v = fp === 'plus_half' ? nx.v.add(HALF) : fp === 'plus_quarter' ? nx.v.add(QUARTER) : nx.v.sub(QUARTER)
    return { ...nx, v, small: null, tens: false, whole: false }
  }
  const fw = FRAC_WORD.get(tok.k)
  if (fw) return { t: 'value', v: Dec.parse(fw)!, next: j + 1, digit: false, comma: false, lang: 'hi', tens: false, small: null, whole: false }
  const sw = SMALL.get(tok.k)
  if (sw) return { t: 'value', v: Dec.of(sw.value), next: j + 1, digit: false, comma: false, lang: sw.lang, tens: sw.tens, small: sw.value, whole: true }
  const mult = MULT.get(tok.k)
  if (mult === 100) return { t: 'hundred', next: j + 1 }
  if (mult) return { t: 'big', mult, next: j + 1 }
  if (DECIMAL_POINT.has(tok.k)) return { t: 'point', next: j + 1 }
  if (tok.k === 'and' || tok.k === key('और')) return { t: 'and', next: j + 1 }
  if (tok.k === 'a') return { t: 'a', next: j + 1 }
  return null
}

/** Digits after a spoken decimal point, kept EXACTLY (leading zeros matter: "one point 05" = 1.05). */
function readFractionDigits(toks: Tok[], k: number): { digits: string; next: number } | Invalid | null {
  const first = toks[k]
  if (first?.kind === 'num') {
    if (!/^[0-9]+$|^[०-९]+$/.test(first.text)) return new Invalid('invalid_number', 'Digits after a decimal point must be plain digits', k + 1)
    return { digits: first.text.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d))), next: k + 1 }
  }
  let fr = ''
  for (;;) {
    const w = toks[k]
    const sw = w?.kind === 'word' ? SMALL.get(w.k) : undefined
    if (!sw) break
    if (sw.value <= 9) { fr += String(sw.value); k++; continue }
    if (fr === '') { fr = String(sw.value); k++ }
    break
  }
  return fr ? { digits: fr, next: k } : null
}

interface Core { value: Dec; next: number; digits: number; words: number }

/** Reads one number phrase starting at token j: "बासठ हज़ार पाँच सौ", "1 लाख 20 हज़ार", "sixty-two thousand five hundred". */
function readCore(toks: Tok[], j: number): Core | Invalid | null {
  let total = Dec.of(0)
  let current: Dec | null = null
  let hasHundred = false
  let lastWasValue = false
  let lastTens = false
  let lastBig = Infinity
  let closed = false // after a decimal part or "and a half": nothing more may be added except a multiplier
  let noAdd = false // after "साढ़े सात सौ" / "डेढ़ हज़ार": a further "पचास" is not idiomatic → ends the phrase (flagged as adjacent)
  let used = 0
  let digits = 0
  let words = 0
  let i = j
  let curStart = -1
  let curDigits = 0
  let curWords = 0
  const fractional = () => current !== null && !isWhole(current)
  for (;;) {
    if (lastTens && toks[i]?.text === '-') {
      const nx = readTerm(toks, i + 1)
      if (nx && !(nx instanceof Invalid) && nx.t === 'value' && nx.lang === 'en' && !nx.tens && nx.small !== null && nx.small >= 1 && nx.small <= 9) { i++; continue }
    }
    const t = readTerm(toks, i)
    if (!t) break
    if (t instanceof Invalid) {
      if (used === 0) return t
      // a malformed part inside a number phrase makes the whole phrase unreadable
      return new Invalid(t.code, t.message, t.next)
    }
    if (t.t === 'and') {
      const n1 = toks[t.next]?.k
      const n2 = toks[t.next + 1]?.k
      // "one and a half", "two and half"
      const halfAt = n1 && HALF_WORDS.has(n1) ? t.next + 1 : n1 === 'a' && n2 && HALF_WORDS.has(n2) ? t.next + 2 : -1
      const unsupported = (n1 && UNSUPPORTED_FRACTION_WORDS.has(n1)) || (n1 === 'a' && n2 && UNSUPPORTED_FRACTION_WORDS.has(n2)) || (n1 && SMALL.get(n1) && n2 && UNSUPPORTED_FRACTION_WORDS.has(n2))
      if (current !== null && lastWasValue && (halfAt >= 0 || unsupported)) {
        if (unsupported) return new Invalid('unsupported_expression', 'Only "and a half" is supported after a number', t.next + 2)
        if (closed || fractional()) return new Invalid('invalid_fraction', '"and a half" after a decimal', halfAt)
        current = current.add(HALF)
        closed = true
        lastWasValue = false
        words++
        used++
        i = halfAt
        continue
      }
      const nx = readTerm(toks, t.next)
      // "one hundred and five", "one lakh and five", "एक लाख और पाँच हज़ार"
      const afterScale = (hasHundred && !lastWasValue) || (current === null && lastBig !== Infinity)
      if (afterScale && nx && !(nx instanceof Invalid) && nx.t === 'value' && !nx.digit) { i = t.next; continue }
      break
    }
    if (t.t === 'a') {
      const nx = readTerm(toks, t.next)
      if (used === 0 && nx && !(nx instanceof Invalid) && (nx.t === 'hundred' || nx.t === 'big')) { current = ONE; lastWasValue = true; used++; words++; i = t.next; continue }
      break
    }
    if (t.t === 'value') {
      if (closed || noAdd) break
      if (t.comma) {
        if (used > 0) break
        current = t.v
        digits++
        used++
        i = t.next
        break // a comma-grouped number is complete on its own
      }
      if (current === null) {
        current = t.v
        curStart = i
        curDigits = curWords = 0
      } else if (lastWasValue) {
        if (lastTens && t.lang === 'en' && !t.tens && t.small !== null && t.small >= 1 && t.small <= 9) current = current.add(t.v)
        else break
      } else if (hasHundred && t.v.cmp(Dec.of(100)) < 0) {
        current = current.add(t.v)
      } else break
      lastWasValue = true
      lastTens = t.tens && t.lang === 'en'
      if (t.digit) { digits++; curDigits++ } else { words++; curWords++ }
      used++
      i = t.next
      continue
    }
    if (t.t === 'hundred') {
      if (hasHundred || closed || noAdd || (current !== null && !lastWasValue)) break
      if (current !== null && !isWhole(current)) noAdd = true
      current = (current ?? ONE).mul(Dec.of(100))
      hasHundred = true
      lastWasValue = false
      lastTens = false
      words++
      used++
      i = t.next
      continue
    }
    if (t.t === 'big') {
      if (noAdd && current === null) break
      if (t.mult >= lastBig) {
        // "बीस हज़ार एक लाख": the trailing "एक" belongs to the next phrase ("एक लाख")
        if (current !== null && curStart >= 0 && lastBig !== Infinity && !hasHundred && !closed) {
          return { value: total, next: curStart, digits: digits - curDigits, words: words - curWords }
        }
        break
      }
      if (current !== null && !isWhole(current)) noAdd = true
      total = total.add((current ?? ONE).mul(Dec.of(t.mult)))
      current = null
      hasHundred = false
      lastWasValue = false
      lastTens = false
      lastBig = t.mult
      closed = false
      words++
      used++
      i = t.next
      continue
    }
    if (t.t === 'point') {
      const fr = readFractionDigits(toks, t.next)
      if (fr instanceof Invalid) return fr
      if (!fr) {
        if (used === 0) return null // the word "point" with no digits after it is just a word
        return new Invalid('invalid_number', 'Decimal point with no digits after it ("एक दशमलव …")', t.next) // never the whole part alone
      }
      if (current === null) return new Invalid('invalid_number', 'Decimal point without a whole number before it', fr.next)
      if (closed || fractional()) return new Invalid('invalid_number', 'More than one decimal point', fr.next)
      if (!(lastWasValue || hasHundred)) return new Invalid('invalid_number', 'Decimal point in an unexpected place', fr.next)
      current = current.add(Dec.parse('0.' + fr.digits)!)
      closed = true
      lastWasValue = false
      words++
      used++
      i = fr.next
      continue
    }
    break
  }
  if (used === 0) return null
  return { value: total.add(current ?? Dec.of(0)), next: i, digits, words }
}

interface Pending extends Omit<Quantity, 'id'> { startTok: number; endTok: number }

/** Short forms may stand apart from the number only when they come right after it ("10 g", "22 K"). */
const SPACED_OK = new Set(['g', 'gm', 'gms', 'gr', 'k', 'kt', 'ct'])
const K_LETTERS = new Set(['k', 'kt', 'ct'])

function unitAt(toks: Tok[], i: number, rightAfterNumber: boolean): { unit: Unit; next: number; letter: boolean } | null {
  const tok = toks[i]
  if (!tok) return null
  if (tok.k === 'per' && toks[i + 1]?.k === 'cent') return { unit: 'percent', next: i + 2, letter: false }
  const u = UNIT_AFTER.get(tok.k)
  if (!u) return null
  if (ATTACHED_ONLY.has(tok.k) && !tok.attached && !(rightAfterNumber && SPACED_OK.has(tok.k))) return null
  return { unit: u, next: i + 1, letter: K_LETTERS.has(tok.k) }
}

type Read = Pending | Invalid | null

function readQuantity(toks: Tok[], i: number): Read {
  let j = i
  let unit: Unit | null = null
  const pre = toks[j]
  if (pre && UNIT_BEFORE.has(pre.k)) {
    const after = pre.k === 'rs' && toks[j + 1]?.text === '.' && toks[j + 1]!.attached ? j + 2 : j + 1 // "Rs. 500"
    const probe = readCore(toks, after)
    if (probe instanceof Invalid) return probe
    if (probe) { unit = 'INR'; j = after }
  }
  const core = readCore(toks, j)
  if (!core || core instanceof Invalid) return core
  let k = core.next
  const nextTok = toks[k]
  if (nextTok && unsupportedUnitWord(nextTok.k)) return new Invalid('unsupported_expression', `Unit "${nextTok.text}" is not supported; enter grams instead`, k + 1)
  // letters glued to a number that are not a unit ("1e3", "12abc", "2x"): unsupported notation, never two numbers
  if (nextTok?.kind === 'word' && nextTok.attached && !UNIT_AFTER.has(nextTok.k)) {
    const tail = toks[k + 1]?.kind === 'num' && toks[k + 1]!.attached ? k + 2 : k + 1
    return new Invalid('unsupported_expression', `"${toks[j]!.text}${nextTok.text}…" is not a number format we read`, tail)
  }
  const u = unitAt(toks, k, true)
  // "₹500 grams", "₹500 percent", "Rs 10 grams": two different units on one number → never pick one
  if (u && unit !== null && u.unit !== unit) return new Invalid('unclear_unit', `"${toks[i]!.text}" and "${toks[k]!.text}" give one number two different units`, u.next)
  if (u && (unit === null || u.unit === unit)) {
    // "22 K" is karat; "5k" may mean 5 thousand → never guess
    if (u.letter && !KARAT_VALUES.has(core.value.toString())) return new Invalid('unclear_unit', `"${toks[k]!.text}" after ${core.value} may mean karat or thousand`, u.next)
    unit = u.unit
    k = u.next
    // digits glued after a unit ("22K9160", "10g5"): only a 3-digit hallmark fineness ("22K916") is read
    const glued = toks[k]
    if (glued?.kind === 'num' && glued.attached && !(unit === 'karat' && /^\d{3}$/.test(glued.text))) {
      return new Invalid('unsupported_expression', `"${toks[j]!.text}${toks[k - 1]!.text}${glued.text}" is not a format we read`, k + 1)
    }
  }
  let per: Pending['per'] = null
  if (unit === 'INR') {
    const r = readBasis(toks, k)
    if (r instanceof Invalid) return r
    if (r) { per = r.per; k = r.next }
  }
  const source = core.digits && core.words ? 'mixed' : core.digits ? 'digits' : 'words'
  return {
    value: core.value.toString(),
    unit,
    unitInferred: false,
    per,
    span: { start: 0, end: 0, text: '' },
    source,
    status: 'stated',
    approximate: false,
    bare: source === 'words' && unit === null && core.words === 1 && core.value.cmp(Dec.of(100)) < 0,
    startTok: i,
    endTok: k - 1,
  }
}

function readBasis(toks: Tok[], k: number): { per: NonNullable<Pending['per']>; next: number } | Invalid | null {
  const weight = (i: number, rightAfterNumber: boolean) => {
    const u = unitAt(toks, i, rightAfterNumber)
    return u && (u.unit === 'g' || u.unit === 'tola') ? { unit: u.unit as 'g' | 'tola', next: u.next } : null
  }
  const amount = (i: number) => {
    const c = readCore(toks, i)
    return c && !(c instanceof Invalid) ? c : null
  }
  const possessive = (i: number) => (toks[i] && POSSESSIVE.has(toks[i]!.k) ? i + 1 : null)
  /** "…10 ग्राम का" must end the phrase, or be followed by "है"/"भाव"/"rate": "…10 ग्राम का हार" is a necklace, not a basis */
  const endsAsBasis = (i: number) => { const t = toks[i]; return !t || t.kind === 'punct' || BASIS_FOLLOW.has(t.k) }
  const zero = (a: Core | null, end: number) => (a && a.value.isZero() ? new Invalid('invalid_basis', 'A rate basis of zero is not possible', end) : null)

  if (toks[k] && PER.has(toks[k]!.k)) {
    // after an explicit "per"/"प्रति"/"/" the basis MUST be a positive amount of grams or tola, otherwise the money is not usable
    const signTok = toks[k + 1]
    if (signTok && (MINUS_SIGNS.has(signTok.text) || MINUS_WORDS.has(signTok.k) || signTok.text === '+')) {
      return new Invalid('invalid_basis', 'A rate basis cannot be negative or signed', basisTail(toks, k + 1))
    }
    const a = amount(k + 1)
    const after = a ? a.next : k + 1
    if (toks[after] && unsupportedUnitWord(toks[after]!.k)) return new Invalid('invalid_basis', `Rate basis in "${toks[after]!.text}" is not supported`, after + 1)
    const w = weight(after, true)
    if (w) {
      const end = possessive(w.next) ?? w.next
      // "per 10 grams per day": a compound basis is not supported
      if (toks[end] && PER.has(toks[end]!.k)) return new Invalid('invalid_basis', 'A compound rate basis ("per 10 grams per day") is not supported', basisTail(toks, end + 1))
      return zero(a, end) ?? { per: { value: a ? a.value.toString() : '1', unit: w.unit }, next: end }
    }
    // the rest of the malformed basis ("10-12 grams", "1 / 2 gram", "about 10 grams") is part of the refused expression
    return new Invalid('invalid_basis', 'The rate basis needs one positive weight in grams or tola ("per 10 gram")', basisTail(toks, k + 1))
  }
  const a = amount(k)
  if (a) {
    if (toks[a.next] && unsupportedUnitWord(toks[a.next]!.k)) return new Invalid('invalid_basis', `Rate basis in "${toks[a.next]!.text}" is not supported`, a.next + 1)
    // "500 रुपये 10 का": an amount + "का" with no weight unit is an incomplete basis
    if (possessive(a.next) !== null) return new Invalid('invalid_basis', 'The rate basis needs a weight in grams or tola', a.next + 1)
    const w = weight(a.next, true)
    const end = w ? possessive(w.next) : null
    if (w && end !== null && endsAsBasis(end)) return zero(a, end) ?? { per: { value: a.value.toString(), unit: w.unit }, next: end }
    return null
  }
  const w = weight(k, false)
  const end = w ? possessive(w.next) : null
  if (w && end !== null && endsAsBasis(end)) return { per: { value: '1', unit: w.unit }, next: end }
  return null
}

/**
 * End of a refused rate-basis expression: numbers, number words, signs, "/", "-", ranges, approximations and
 * weight words that follow, inside the clause. None of them may escape as a separate quantity.
 */
function basisTail(toks: Tok[], i: number): number {
  let n = 0
  while (i < toks.length && n < 8) {
    const t = toks[i]!
    if (SENTENCE_END.has(t.text) || t.text === ',') break
    const isNumberish = t.kind === 'num' || readTerm(toks, i) !== null || ['-', '–', '—', '−', '/', '+', '.'].includes(t.text)
    const isUnitish = UNIT_AFTER.has(t.k) || unsupportedUnitWord(t.k) || PER.has(t.k) || POSSESSIVE.has(t.k)
    const isQualifier = BETWEEN_FILLER.has(t.k) || RANGE_WORDS.has(t.k) || OR.has(t.k) || ['day', 'month', 'piece', 'pieces', 'item', 'approximately'].includes(t.k)
    if (!isNumberish && !isUnitish && !isQualifier) break
    i++
    n++
  }
  return i
}

/** Index just after a number phrase starting at i (used to cover a refused basis in the issue span). */
let skipNumberToks: Tok[] = []
function skipNumber(i: number): number {
  const c = readCore(skipNumberToks, i)
  if (!c || c instanceof Invalid) return i + 1
  const u = unitAt(skipNumberToks, c.next, true)
  return u ? u.next : c.next
}

const SUBJECT_UNITS: Record<Subject, (q: Pending) => boolean> = {
  purity: (q) => q.unit === 'karat' || q.unit === 'ppt',
  weight: (q) => (q.unit === 'g' || q.unit === 'tola') && !q.per,
  rate: (q) => q.unit === 'INR' && q.per !== null,
  making: () => false,
  deduction: () => false,
  gst: () => false,
  wastage: () => false,
}

export function parseQuantities(input: string): ParseResult {
  const text = input
  const toks = tokenize(text)
  skipNumberToks = toks
  const span = (a: number, b: number): Span => ({ start: toks[a]!.start, end: toks[b]!.end, text: text.slice(toks[a]!.start, toks[b]!.end) })
  const pend: Pending[] = []
  const issues: Issue[] = []
  const issue = (code: IssueCode, message: string, a: number, b: number) => issues.push({ code, message, span: span(a, Math.max(a, Math.min(b, toks.length - 1))) })

  for (let i = 0; i < toks.length; ) {
    const t = toks[i]!
    const lastEnd = pend.length ? pend[pend.length - 1]!.endTok : -2
    // a minus sign glued to a number, or a spoken "minus", is never dropped
    // a dash right after a number is a range ("10-12", "10 ग्राम - 12 ग्राम"); anywhere else before a number it may be a minus
    const startsNumber = (x: number) => { const c = toks[x] ? readCore(toks, x) : null; return c !== null }
    const signed = (MINUS_SIGNS.has(t.text) && startsNumber(i + 1) && lastEnd !== i - 1 && toks[i - 1]?.kind !== 'num')
      || (MINUS_WORDS.has(t.k) && toks[i + 1] !== undefined)
    if (signed) {
      const after = readQuantity(toks, i + 1)
      const end = after && !(after instanceof Invalid) ? after.endTok : after instanceof Invalid ? after.next - 1 : i + 1
      if (after) { issue('negative_number', 'A negative amount is not possible here', i, end); i = end + 1; continue }
    }
    // "+500", "₹+500": a sign is never dropped silently
    // ("10 g + 2 g" right after a number is arithmetic and is handled as linked numbers below)
    if (t.text === '+' && startsNumber(i + 1) && lastEnd !== i - 1) {
      const after = readQuantity(toks, i + 1)
      const end = after && !(after instanceof Invalid) ? after.endTok : i + 1
      issue('invalid_number', 'A signed number ("+") is not read; say the amount without a sign', toks[i - 1] && UNIT_BEFORE.has(toks[i - 1]!.k) ? i - 1 : i, end)
      i = end + 1
      continue
    }
    // "1/2 gram", "3/4": written fractions are not read (never as two numbers)
    if (t.kind === 'num' && toks[i + 1]?.text === '/' && toks[i + 2]?.kind === 'num') {
      const u = unitAt(toks, i + 3, true)
      issue('unsupported_expression', 'Written fractions like "1/2" are not read; say "आधा" or "0.5"', i, u ? u.next - 1 : i + 2)
      i = (u ? u.next : i + 3)
      continue
    }
    // "$500", "USD 500": a unit we do not handle, written before the number
    if (unsupportedUnitWord(t.k) && toks[i + 1]) {
      const after = readQuantity(toks, i + 1)
      if (after && !(after instanceof Invalid)) { issue('unsupported_expression', `Unit "${t.text}" is not supported`, i, after.endTok); i = after.endTok + 1; continue }
    }
    // ".5", "₹.5": a number that starts with a decimal point
    if (t.text === '.' && toks[i + 1]?.kind === 'num' && toks[i + 1]!.attached && toks[i - 1]?.kind !== 'num') {
      const after = readQuantity(toks, i + 1)
      const end = after && !(after instanceof Invalid) ? after.endTok : i + 1
      issue('invalid_number', 'Number starts with a decimal point', i, end)
      i = end + 1
      continue
    }
    const q = readQuantity(toks, i)
    if (!q) { i++; continue }
    if (q instanceof Invalid) {
      let end = q.next - 1
      // "12 kg 500 g": a number right after a refused unit is part of the same measurement
      if (q.code === 'unsupported_expression' && toks[q.next] && startsNumber(q.next)) {
        const nx = readQuantity(toks, q.next)
        if (nx && !(nx instanceof Invalid)) end = nx.endTok
      }
      issue(q.code, q.message, i, end)
      i = Math.max(end + 1, i + 1)
      continue
    }
    q.span = span(q.startTok, q.endTok)
    pend.push(q)
    i = q.endTok + 1
    const nx = toks[i]
    // hallmark "22K916" → also a fineness of 916 parts per thousand
    if (q.unit === 'karat' && nx?.kind === 'num' && nx.attached && /^\d{3}$/.test(nx.text)) {
      pend.push({ ...q, value: String(Number(nx.text)), unit: 'ppt', source: 'digits', bare: false, span: span(i, i), startTok: i, endTok: i })
      i++
    }
  }

  // hallmark halves know each other
  for (let x = 0; x < pend.length; x++) {
    const q = pend[x]!
    if (q.unit === 'ppt' && x > 0 && pend[x - 1]!.unit === 'karat' && pend[x - 1]!.endTok + 1 === q.startTok && toks[q.startTok]!.attached) {
      q.hallmark = x - 1
      pend[x - 1]!.hallmark = x
    }
  }
  const qTokens = new Set(pend.flatMap((q) => Array.from({ length: q.endTok - q.startTok + 1 }, (_, d) => q.startTok + d)))
  const qStarts = new Set(pend.map((q) => q.startTok))
  const isClauseEnd = (t: Tok | undefined) => !t || SENTENCE_END.has(t.text) || t.text === ','
  const phraseAt = (i: number, ph: string[]) => ph.every((w, d) => toks[i + d]?.k === w)
  const phraseEndingAt = (end: number, ph: string[]) => end - ph.length + 1 >= 0 && phraseAt(end - ph.length + 1, ph)

  // ---- "not known", "explicitly none"
  const used = new Set<number>()
  const unknowns: Mention[] = []
  const zeros: Mention[] = []
  // one mention per place it was said (the same subject in two sentences is two mentions: each can conflict on its own)
  const addUnknown = (subject: Subject | null, a: number, b: number) => {
    const sp = span(a, b)
    if (!unknowns.some((u) => u.subject === subject && u.span.start === sp.start)) unknowns.push({ subject, span: sp })
  }
  const addZero = (subject: Subject, a: number, b: number) => {
    if (!ZERO_ALLOWED.has(subject)) return addUnknown(subject, a, b) // purity/weight/rate can only be unknown
    const sp = span(a, b)
    if (!zeros.some((z) => z.subject === subject && z.span.start === sp.start)) zeros.push({ subject, span: sp })
  }
  for (let i = 0; i < toks.length; i++) {
    for (const ph of UNKNOWN_PHRASES) {
      if (phraseAt(i, ph)) {
        addUnknown(findSubject(toks, i - 1, -1, 4) ?? findSubject(toks, i + ph.length, 1, 3), i, i + ph.length - 1)
        for (let d = 0; d < ph.length; d++) used.add(i + d)
        break
      }
    }
  }
  /** Tokens of the clause after a subject (stops at "," / sentence end / a number), at most n. */
  const clauseAfter = (i: number, n: number) => {
    const out: number[] = []
    for (let x = i + 1; x < toks.length && out.length < n; x++) {
      if (isClauseEnd(toks[x]) || qTokens.has(x)) break
      out.push(x)
    }
    return out
  }
  const has = (idx: number[], set: Set<string>) => idx.some((x) => set.has(toks[x]!.k))
  /** The whole clause around token i (between commas / sentence ends), including a closing "?". */
  const clauseOf = (i: number) => {
    let a = i
    while (a > 0 && !isClauseEnd(toks[a - 1])) a--
    let b = i
    while (b + 1 < toks.length && !isClauseEnd(toks[b + 1])) b++
    return { a, b, question: toks[b + 1]?.text === '?' }
  }
  /** A zero only for a plain assertion: no hedge, condition, partial word or question anywhere in its clause. */
  const addZeroIfPlain = (subject: Subject, i: number, a: number, b: number, negAllowedAt?: number) => {
    const c = clauseOf(i)
    const blocked = c.question || Array.from({ length: c.b - c.a + 1 }, (_, d) => c.a + d)
      .some((x) => x !== negAllowedAt && (ZERO_BLOCKERS.has(toks[x]!.k) || toks[x]!.text === '?') && !(toks[x]!.k === 'not' && x === negAllowedAt))
    if (blocked) addUnknown(subject, a, b) // uncertain / conditional / partial: the amount is not established
    else addZero(subject, a, b)
  }
  for (let i = 0; i < toks.length; i++) {
    const subj = SUBJECT.get(toks[i]!.k)
    if (!subj || used.has(i) || qTokens.has(i)) continue // "22 कैरेट नहीं": कैरेट is the number's unit, not a subject
    const rest = clauseAfter(i, 5)
    const notGiven = has(rest, NOT_GIVEN_WORDS) || has(rest, INFO_WORDS)
    const before = toks[i - 1]?.k
    const before2 = toks[i - 2]?.k
    const negIdx = rest.find((x) => NEGATION.has(toks[x]!.k) && !used.has(x))
    const waiveIdx = rest.find((x) => WAIVE_WORDS.has(toks[x]!.k))
    // 1. "no X", "without X", "बिना X", "कोई X नहीं" — unless "…mentioned/included/information"
    const noBefore = (before && ZERO_BEFORE.has(before)) || (before2 && ZERO_BEFORE.has(before2) && toks[i - 1]?.kind === 'word' && !SUBJECT.has(before!))
    if (noBefore || before === KOI) {
      const startTok = noBefore ? (before && ZERO_BEFORE.has(before) ? i - 1 : i - 2) : i - 1
      if (notGiven) addUnknown(subj, startTok, rest[rest.length - 1] ?? i)
      else if (before === KOI && negIdx === undefined) continue // "कोई X" without "नहीं"
      else addZeroIfPlain(subj, i, startTok, negIdx ?? i)
      continue
    }
    // 2. "X free", "X माफ़", "X waived" — but "not free", "माफ़ नहीं", "is not waived" mean the charge exists
    if (waiveIdx !== undefined) {
      const negNear = [waiveIdx - 1, waiveIdx + 1, waiveIdx - 2].some((x) => x > i && toks[x] && NEGATION.has(toks[x]!.k))
      if (!negNear) addZeroIfPlain(subj, i, i, waiveIdx)
      continue
    }
    if (negIdx === undefined) continue
    // "making charge 500 नहीं 400": a correction — only a number in the same clause counts
    const soon: number[] = []
    for (let x = negIdx + 1; x <= negIdx + 3 && x < toks.length && !isClauseEnd(toks[x]); x++) soon.push(x)
    if (soon.some((x) => qStarts.has(x))) continue
    // 3. "X नहीं लगेगा", "X not applicable", "X will not be charged": no charge applies
    const afterNeg = [negIdx + 1, negIdx + 2].filter((x) => toks[x] && !isClauseEnd(toks[x]))
    const beforeNeg = rest.filter((x) => x < negIdx)
    if (!notGiven && (has(afterNeg, NOT_CHARGED_WORDS) || has(beforeNeg.slice(-2), new Set([key('लागू')])))) { addZeroIfPlain(subj, i, i, afterNeg[afterNeg.length - 1] ?? negIdx, negIdx); continue }
    // 4. any other negation ("GST नहीं", "GST not included", "weight not measured"): the amount is not known
    addUnknown(subj, i, negIdx)
  }

  // ---- links between consecutive numbers
  const groups = new Map<number, Set<number>>()
  const link = (a: number, b: number) => {
    const g = new Set([...(groups.get(a) ?? [a]), ...(groups.get(b) ?? [b])])
    for (const x of g) groups.set(x, g)
  }
  const setAmbiguous = (q: Pending, kind: NonNullable<Quantity['ambiguity']>['kind']) => {
    if (q.status === 'superseded' || q.status === 'negated') return
    q.status = 'ambiguous'
    q.ambiguity = { kind, with: q.ambiguity?.with ?? [] }
  }
  const markAmbiguous = (a: number, b: number, kind: NonNullable<Quantity['ambiguity']>['kind']) => {
    setAmbiguous(pend[a]!, kind)
    setAmbiguous(pend[b]!, kind)
    link(a, b)
  }
  for (let a = 0; a + 1 < pend.length; a++) {
    const qa = pend[a]!
    if (qa.hallmark !== undefined && qa.hallmark < a) continue // the pair was compared through its first half
    let bIdx = a + 1
    if (qa.hallmark === a + 1) { if (a + 2 >= pend.length) break; bIdx = a + 2 } // compare the pair with what follows it
    const qb = pend[bIdx]!
    const lastOfA = qa.hallmark === a + 1 ? pend[a + 1]! : qa
    const between = toks.slice(lastOfA.endTok + 1, qb.startTok)
    if (between.some((t) => SENTENCE_END.has(t.text))) continue
    const words = between.filter((t) => t.text !== ',')
    const allKs = words.map((w) => w.k)
    const ks = allKs.filter((k) => !BETWEEN_FILLER.has(k)) // "10 to about 12", "10 नहीं लगभग 12", "not 10 but maybe 12"
    const firstOfA = qa
    let back = firstOfA.startTok - 1
    while (back >= 0 && BETWEEN_FILLER.has(toks[back]!.k)) back-- // "between roughly 10 and 12"
    const prevNot = toks[back]?.k === 'not'
    const prevInstead = toks[back - 1]?.k === 'instead' && toks[back]?.k === 'of'
    const is = (...sets: Set<string>[]) => ks.length === sets.length && sets.every((st, d) => st.has(ks[d]!))
    const hindiNeg = is(NEGATION) && ks[0] !== 'not'
    const instead = INSTEAD.some((ph) => ks.length === ph.length && ph.every((w, d) => ks[d] === w)) || (prevInstead && ks.length === 0)
    if (hindiNeg || is(NEGATION, BUT) || (prevNot && (ks.length === 0 || is(BUT))) || instead) {
      if (!compatible(qa, qb)) { markAmbiguous(a, bIdx, 'unclear_correction'); continue } // "10 grams नहीं 12 karat" is not a replacement
      qa.status = 'superseded'
      qa.supersededBy = bIdx
      qb.corrects = a
      link(a, bIdx)
      continue
    }
    if (is(NEGATION) && ks[0] === 'not') { markAmbiguous(a, bIdx, 'unclear_correction'); continue }
    // "10 g + 2 g", "10 grams plus 2 grams": arithmetic, not two separate facts
    if (ks.length === 1 && PLUS_WORDS.has(ks[0]!)) { markAmbiguous(a, bIdx, 'arithmetic'); continue }
    // ranges, with or without fillers: "10 to about 12", "10 से करीब 12", "from 10 up to 12"
    if (ks.length >= 1 && ks.length <= 2 && ks.every((k) => RANGE_WORDS.has(k) || RANGE.has(k))) { markAmbiguous(a, bIdx, 'range'); continue }
    // alternatives: "or" anywhere between them, with only filler words around it ("or maybe", "या फिर", "or approximately")
    if (allKs.some((k) => OR.has(k)) && allKs.every((k) => OR.has(k) || BETWEEN_FILLER.has(k) || NEGATION.has(k))) { markAmbiguous(a, bIdx, 'or'); continue }
    if (is(RANGE)) { markAmbiguous(a, bIdx, 'range'); continue }
    // "between 10 and 12 grams", "10 और 12 ग्राम के बीच"
    const afterB = [toks[qb.endTok + 1]?.k, toks[qb.endTok + 2]?.k]
    if (ks.length === 1 && AND.has(ks[0]!) && (BETWEEN_WORD.has(toks[back]?.k ?? '') || afterB.some((k) => k && BETWEEN_WORD.has(k)))) { markAmbiguous(a, bIdx, 'range'); continue }
    if (!compatible(qa, qb)) continue
    if (between.length === 0) { markAmbiguous(a, bIdx, 'adjacent'); continue }
    if (words.length === 0) { markAmbiguous(a, bIdx, 'or'); continue }
  }
  for (let changed = true; changed; ) {
    changed = false
    for (const g of new Set(groups.values())) {
      const list = [...g].sort((x, y) => x - y)
      for (const x of list) for (const y of list) if (x !== y && shareUnit(pend[x]!, pend[y]!)) changed = true
    }
  }
  for (const g of new Set(groups.values())) {
    const list = [...g].sort((x, y) => x - y)
    for (const x of list) { const q = pend[x]!; if (q.ambiguity) q.ambiguity.with = list.filter((y) => y !== x) }
  }

  // ---- words right around each number that change its meaning
  for (let x = 0; x < pend.length; x++) {
    const q = pend[x]!
    const first = q.hallmark !== undefined && q.hallmark < x ? pend[q.hallmark]! : q
    const last = q.hallmark !== undefined && q.hallmark > x ? pend[q.hallmark]! : q
    const s0 = first.startTok
    const e0 = last.endTok
    // positions a qualifier may END at before the number / START at after it, skipping subject words, linking verbs and
    // commas (max 4 skipped words, never past a sentence end or another number)
    const beforeEnds: number[] = [s0 - 1]
    for (let x = s0 - 1, skipped = 0; x >= 0 && skipped < 4; x--) {
      const t = toks[x]!
      if (SENTENCE_END.has(t.text) || qTokens.has(x)) break
      if (!(SCOPE_SKIP.has(t.k) || SUBJECT.has(t.k) || CHARGE_WORDS.has(t.k))) break
      if (t.text !== ',') skipped++ // commas do not count towards the 4 skipped words
      beforeEnds.push(x - 1)
    }
    const afterStarts: number[] = [e0 + 1]
    for (let x = e0 + 1, skipped = 0; x < toks.length && skipped < 4; x++) {
      const t = toks[x]!
      if (SENTENCE_END.has(t.text) || qTokens.has(x)) break
      if (!(SCOPE_SKIP.has(t.k) || SCOPE_SKIP_AFTER.has(t.k) || SUBJECT.has(t.k) || CHARGE_WORDS.has(t.k))) break
      if (t.text !== ',') skipped++
      afterStarts.push(x + 1)
    }
    const beforeHas = (ph: string[]) => beforeEnds.some((p) => phraseEndingAt(p, ph))
    const after = (ph: string[]) => afterStarts.some((p) => phraseAt(p, ph) || (toks[p]?.text === '-' && phraseAt(p + 1, ph)))
    // a bound ("कम से कम", "at most", "से ज़्यादा", "तक", "or more")
    const bb = BOUND_BEFORE.find(([ph]) => beforeHas(ph))
    const ba = BOUND_AFTER.find(([ph]) => after(ph) && !(ph[0] === key('से') && qStarts.has(e0 + 2)))
    if (bb || ba) {
      q.bound = (bb ?? ba)![1]
      setAmbiguous(q, 'bound')
      continue
    }
    // "22ct diamond": carat of a stone is a weight, not gold karat
    if (q.unit === 'karat' && afterStarts.concat([e0 + 2]).some((p) => toks[p] && STONE_WORDS.has(toks[p]!.k))) { setAmbiguous(q, 'stone_carat'); continue }
    // hedges ("maybe", "शायद", "not exactly", "हो सकता है") before negation, so "not exactly" is a hedge
    const hedged = HEDGE_BEFORE.some((ph) => beforeHas(ph)) || HEDGE_AFTER.some((ph) => after(ph))
    if (hedged) { setAmbiguous(q, 'hedged'); continue }
    // approximation ("लगभग", "about", "के आसपास", "or so")
    if (APPROX_BEFORE.some((ph) => (ph[0] === KOI ? phraseEndingAt(s0 - 1, ph) : beforeHas(ph))) || APPROX_AFTER.some((ph) => after(ph))) {
      q.approximate = true
      setAmbiguous(q, 'approximate')
      continue
    }
    // negation ("not 22 karat", "22 कैरेट नहीं है", "10 grams is not …"), also for a value that corrected another one
    if (q.status === 'stated') {
      const negAfter = afterStarts.some((p) => toks[p] && NEGATION.has(toks[p]!.k) && !used.has(p) && !(toks[p]!.k === 'not' && qStarts.has(p + 1)))
      if (toks[s0 - 1]?.k === 'not' || negAfter) q.status = 'negated'
    }
  }

  for (let a = 0; a + 1 < pend.length; a++) {
    const qa = pend[a]!
    const qb = pend[a + 1]!
    const mid = toks.slice(qa.endTok + 1, qb.startTok).map((t) => t.k)
    const kind = qa.ambiguity?.kind
    if (mid.length === 1 && AND.has(mid[0]!) && compatible(qa, qb) && qb.status === 'stated' && (kind === 'hedged' || kind === 'approximate')) {
      setAmbiguous(qb, kind)
      qb.approximate = qa.approximate
    }
  }

  // ---- "…10 ग्राम है, पक्का नहीं": an unknown with no subject word takes its subject from the number it follows
  const unitSubject = (q: Pending): Subject | null =>
    q.unit === 'g' || q.unit === 'tola' ? 'weight' : q.unit === 'karat' || q.unit === 'ppt' ? 'purity' : q.unit === 'INR' && q.per ? 'rate' : null
  for (const u of unknowns) {
    if (u.subject !== null) continue
    const ui = toks.findIndex((t) => t.start === u.span.start)
    for (let x = pend.length - 1; x >= 0; x--) {
      const q = pend[x]!
      if (q.endTok >= ui) continue
      if (toks.slice(q.endTok + 1, ui).some((t) => SENTENCE_END.has(t.text))) break
      u.subject = unitSubject(q)
      break
    }
  }

  // ---- a number that contradicts "not known" / "none" for the same thing in the same clause
  const sameClause = (a: number, b: number) => {
    const [lo, hi] = a < b ? [a, b] : [b, a]
    for (let x = lo; x <= hi; x++) if (SENTENCE_END.has(toks[x]?.text ?? '')) return false
    return true
  }
  /** A subject word for this number in its own clause (stops at "," and sentence ends), up to 4 words away. */
  const subjectNear = (q: Pending, subject: Subject) => {
    for (const step of [-1, 1]) {
      for (let d = 1, x = step < 0 ? q.startTok - 1 : q.endTok + 1; d <= 4 && x >= 0 && x < toks.length; d++, x += step) {
        if (isClauseEnd(toks[x]) || (qTokens.has(x) && step > 0)) break
        if (SUBJECT.get(toks[x]!.k) === subject && !used.has(x)) return true
      }
    }
    return false
  }
  const tokIndexAt = (offset: number) => toks.findIndex((t) => t.start === offset)
  for (const [list, kind] of [[unknowns, 'conflicts_with_unknown'], [zeros, 'conflicts_with_zero']] as const) {
    for (const m of list) {
      if (!m.subject) continue
      const mi = tokIndexAt(m.span.start)
      for (const q of pend) {
        if (q.status !== 'stated' || (kind === 'conflicts_with_zero' && q.value === '0')) continue
        if (!sameClause(mi, q.startTok)) continue // only within one sentence
        if (SUBJECT_UNITS[m.subject](q) || subjectNear(q, m.subject)) { setAmbiguous(q, kind); m.conflict = true }
      }
    }
  }

  // ---- a hallmark is one claim: both halves take the stricter status
  const rank = { stated: 0, ambiguous: 1, negated: 2, superseded: 3 } as const
  for (const q of pend) {
    if (q.hallmark === undefined) continue
    const o = pend[q.hallmark]!
    if (rank[o.status] > rank[q.status]) { q.status = o.status; q.ambiguity = o.ambiguity; q.bound = o.bound; q.approximate = o.approximate }
  }
  // ---- money followed (directly, or across an approximation word) by a weight that was not taken as its basis:
  //      the weight may be the basis or a separate weight → neither is usable as stated
  for (let a = 0; a + 1 < pend.length; a++) {
    const q = pend[a]!
    const w = pend[a + 1]!
    const mid = toks.slice(q.endTok + 1, w.startTok)
    const near = mid.every((t) => BETWEEN_FILLER.has(t.k) || APPROX_BEFORE.some((ph) => ph.length === 1 && ph[0] === t.k))
    if (q.unit === 'INR' && !q.per && (w.unit === 'g' || w.unit === 'tola') && near) {
      q.basisUnclear = { quantity: a + 1 }
      setAmbiguous(q, 'basis_unclear')
      setAmbiguous(w, 'basis_unclear')
    }
  }
  for (const q of pend) if (q.unit !== null) q.bare = false

  const quantities: Quantity[] = pend.map(({ startTok: _s, endTok: _e, ...q }, id) => ({ id, ...q }))
  return { text, quantities, unknowns, zeros, issues, confirmed: false }
}

function compatible(a: Pending, b: Pending): boolean {
  return a.unit === null || b.unit === null || a.unit === b.unit
}

/** Fills a missing unit/basis from a linked number. Returns true if something changed. */
function shareUnit(to: Pending, from: Pending): boolean {
  let changed = false
  if (to.unit === null && from.unit !== null) {
    to.unit = from.unit
    to.unitInferred = true
    to.bare = false
    changed = true
  }
  if (to.unit === 'INR' && from.unit === 'INR' && !to.per && from.per) {
    to.per = from.per
    to.unitInferred = true
    changed = true
  }
  return changed
}

function findSubject(toks: Tok[], from: number, step: 1 | -1, max: number): Subject | null {
  for (let d = 0, i = from; d < max && i >= 0 && i < toks.length; d++, i += step) {
    if (SENTENCE_END.has(toks[i]!.text)) break
    if (CHARGE_WORDS.has(toks[i]!.k)) continue
    const s = SUBJECT.get(toks[i]!.k)
    if (s) return s
  }
  return null
}
