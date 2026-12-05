/**
 * Typed-number handling for the entry screen.
 *
 * TEMPORARY OWNER NOTE: the plan gives the typed-number parser to A (`numbers`).
 * Until A's parser lands, the entry screen uses this one. If A's differs, keep the
 * test cases in numbers.test.ts and point the imports at A's version.
 *
 * Rules:
 *  - Accepts Latin (0-9) and Devanagari (०-९) digits, "₹", "%", Indian (1,24,093) or
 *    international (124,093) comma grouping, and a dot for decimals.
 *  - Never rounds. Too many decimals is an error the person must fix.
 *  - Never uses JS numbers: output is a normalised decimal string ("010" -> "10", ".5" -> "0.5").
 *  - Ambiguous input ("10,5", "1,2,3") is refused rather than guessed.
 */

export type Unit = 'grams' | 'rupees' | 'ppt' | 'pct' | 'none'

export type ParseResult = { ok: true; value: string } | { ok: false; error: { en: string; hi: string }; suggestion?: string }

export interface ParseOptions {
  /** What the field holds. "₹" is accepted only for rupees, "%" only for percent; anything else is refused. */
  unit: Unit
  maxDecimals: number
  allowNegative?: boolean
  /** Fineness fields: recognise "22K" and suggest 916 instead of accepting it. */
  fineness?: boolean
}

const DEVANAGARI = '०१२३४५६७८९'

/** Karat → the usual hallmark fineness. Only a suggestion; the person must confirm. */
export const KARAT_TO_PPT: Record<string, string> = { '24': '999', '23': '958', '22': '916', '20': '833', '18': '750', '14': '585' }

const fail = (en: string, hi: string, suggestion?: string): ParseResult =>
  suggestion === undefined ? { ok: false, error: { en, hi } } : { ok: false, error: { en, hi }, suggestion }

const UNIT_NAME: Record<Unit, { en: string; hi: string }> = {
  grams: { en: 'grams', hi: 'ग्राम' },
  rupees: { en: 'rupees', hi: 'रुपये' },
  ppt: { en: 'fineness', hi: 'शुद्धता' },
  pct: { en: 'percent', hi: 'प्रतिशत' },
  none: { en: 'a plain number', hi: 'सादी संख्या' },
}

function wrongUnit(unit: Unit, symbol: string): ParseResult {
  return fail(
    `This box is in ${UNIT_NAME[unit].en}; "${symbol}" does not belong here. Type only the number.`,
    `यह खाना ${UNIT_NAME[unit].hi} में है; "${symbol}" यहाँ नहीं लगेगा। केवल संख्या लिखें।`,
  )
}

export function toLatinDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)))
}

export function parseUserNumber(raw: string, opts: ParseOptions): ParseResult {
  let s = toLatinDigits(raw.normalize('NFC')).trim()
  // A leading minus may come before or after "₹": "-₹500" and "₹-500" are the same.
  s = s.replace(/^[−–]/, '-')
  const leadingMinus = s.startsWith('-')
  if (leadingMinus) s = s.slice(1).trim()

  // Unit symbols: allowed only where they match the field, never silently dropped.
  const rupeeSign = /^(₹|rs\.?)\s*/i
  const pctSign = /\s*%$/
  if (rupeeSign.test(s)) {
    if (opts.unit !== 'rupees') return wrongUnit(opts.unit, '₹')
    s = s.replace(rupeeSign, '')
  }
  if (pctSign.test(s)) {
    if (opts.unit !== 'pct') return wrongUnit(opts.unit, '%')
    s = s.replace(pctSign, '')
  }
  s = s.trim()
  s = s.replace(/^[−–]/, '-') // unicode minus / en dash typed by some keyboards
  if (leadingMinus) {
    if (s.startsWith('-')) return fail('Only one minus sign', 'ऋण चिह्न एक ही बार')
    s = '-' + s
  }

  if (s === '') return fail('Enter a number', 'संख्या लिखें')

  if (opts.fineness) {
    const k = /^(\d{2})\s*(k|kt|karat|carat|कैरेट|कैरट)$/i.exec(s)
    if (k) {
      const ppt = KARAT_TO_PPT[k[1]!]
      return fail(
        `Purity must be a fineness number like 916, not ${k[1]}K. Ask the shop for the number stamped or tested.`,
        `शुद्धता ${k[1]} कैरेट नहीं, 916 जैसी संख्या में लिखें। दुकान से अंक पूछें।`,
        ppt,
      )
    }
  }

  const negative = s.startsWith('-')
  if (negative) {
    if (!opts.allowNegative) return fail('Cannot be negative here', 'यहाँ ऋण संख्या नहीं हो सकती')
    s = s.slice(1)
  }

  const dot = s.indexOf('.')
  if (dot !== s.lastIndexOf('.')) return fail('Only one decimal point allowed', 'दशमलव एक ही बार')
  let int = dot < 0 ? s : s.slice(0, dot)
  let frac = dot < 0 ? '' : s.slice(dot + 1)

  if (frac.includes(',')) return fail('Use a dot for decimals, e.g. 10.5', 'दशमलव के लिए बिंदु लगाएँ, जैसे 10.5')
  if (int.includes(',')) {
    const indian = /^\d{1,2}(,\d{2})*,\d{3}$/.test(int)
    const intl = /^\d{1,3}(,\d{3})+$/.test(int)
    if (!indian && !intl) {
      return fail('Commas only between digit groups, e.g. 1,24,093. For decimals use a dot.', 'अल्पविराम केवल समूहों के बीच, जैसे 1,24,093। दशमलव के लिए बिंदु।')
    }
    int = int.replace(/,/g, '')
  }

  if (!/^\d*$/.test(int) || !/^\d*$/.test(frac) || (int === '' && frac === '')) {
    return fail('Only digits, one dot and commas are allowed', 'केवल अंक, एक बिंदु और अल्पविराम')
  }
  if (frac.length > opts.maxDecimals) {
    return opts.maxDecimals === 0
      ? fail('Whole number only', 'केवल पूर्ण संख्या')
      : fail(`At most ${opts.maxDecimals} digits after the dot`, `बिंदु के बाद अधिकतम ${opts.maxDecimals} अंक`)
  }

  int = int.replace(/^0+(?=\d)/, '')
  if (int === '') int = '0'
  const value = (negative && /[1-9]/.test(int + frac) ? '-' : '') + int + (frac ? '.' + frac : '')
  return { ok: true, value }
}

/** Indian digit grouping on a decimal string, without converting to a JS number. "-124093.5" -> "-1,24,093.5" */
export function formatIndian(dec: string): string {
  const neg = dec.startsWith('-')
  const [i = '0', f] = (neg ? dec.slice(1) : dec).split('.')
  const last3 = i.slice(-3)
  const rest = i.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')
  const grouped = rest ? `${rest},${last3}` : last3
  return (neg ? '-' : '') + grouped + (f !== undefined ? '.' + f : '')
}

// ---------- read-back in words ----------

const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** 0–99 in Hindi are irregular, so they are listed. NEEDS NATIVE-SPEAKER REVIEW (plan Q7). */
const HI_0_99 = (
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस ' +
  'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस ' +
  'तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस ' +
  'चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास ' +
  'पचास इक्यावन बावन तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ ' +
  'साठ इकसठ बासठ तिरेसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर ' +
  'सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी ' +
  'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी ' +
  'नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे'
).split(' ')

const WORDS = {
  en: { hundred: 'hundred', thousand: 'thousand', lakh: 'lakh', crore: 'crore', point: 'point', minus: 'minus' },
  hi: { hundred: 'सौ', thousand: 'हज़ार', lakh: 'लाख', crore: 'करोड़', point: 'दशमलव', minus: 'ऋण' },
}

function under100(n: number, lang: 'en' | 'hi'): string {
  if (lang === 'hi') return HI_0_99[n]!
  if (n < 20) return EN_ONES[n]!
  const t = EN_TENS[Math.floor(n / 10)]!
  return n % 10 ? `${t}-${EN_ONES[n % 10]}` : t
}

/** Integer words for a digit string (Indian system). Works on strings so crore-scale values stay exact. */
function intWords(digits: string, lang: 'en' | 'hi'): string {
  const w = WORDS[lang]
  digits = digits.replace(/^0+(?=\d)/, '')
  if (digits === '0') return under100(0, lang)
  const parts: string[] = []
  if (digits.length > 7) {
    parts.push(intWords(digits.slice(0, -7), lang), w.crore)
    digits = digits.slice(-7)
  }
  const n = Number(digits) // ≤ 9,999,999: exact in a JS number; used only for word lookup, never for money
  const lakh = Math.floor(n / 100000)
  const thousand = Math.floor((n % 100000) / 1000)
  const hundred = Math.floor((n % 1000) / 100)
  const rest = n % 100
  if (lakh) parts.push(under100(lakh, lang), w.lakh)
  if (thousand) parts.push(under100(thousand, lang), w.thousand)
  if (hundred) parts.push(under100(hundred, lang), w.hundred)
  if (rest) parts.push(under100(rest, lang))
  return parts.join(' ')
}

const UNIT_WORD: Record<Unit, { en: string; hi: string }> = {
  grams: { en: 'grams', hi: 'ग्राम' },
  rupees: { en: 'rupees', hi: 'रुपये' },
  ppt: { en: 'parts per thousand', hi: 'प्रति हज़ार' },
  pct: { en: 'percent', hi: 'प्रतिशत' },
  none: { en: '', hi: '' },
}

/** "124093.5" -> "one lakh twenty-four thousand ninety-three point five rupees". Decimals are read digit by digit. */
export function numberToWords(dec: string, lang: 'en' | 'hi', unit: Unit = 'none'): string {
  const w = WORDS[lang]
  const neg = dec.startsWith('-') && /[1-9]/.test(dec)
  const [i = '0', f = ''] = dec.replace(/^-/, '').split('.')
  const parts = [neg ? w.minus : '', intWords(i, lang)]
  if (f) parts.push(w.point, ...f.split('').map((d) => under100(Number(d), lang)))
  parts.push(UNIT_WORD[unit][lang])
  return parts.filter(Boolean).join(' ')
}

// ---------- form helpers ----------

export type Lang = 'hi' | 'en'

/** Parse a raw field for saving. Returns the decimal, null for an empty optional field, or an error. */
export function readNumber(raw: string, opts: ParseOptions, optional = false): { ok: true; value: string | null } | { ok: false } {
  if (raw.trim() === '') return optional ? { ok: true, value: null } : { ok: false }
  const r = parseUserNumber(raw, opts)
  return r.ok ? { ok: true, value: r.value } : { ok: false }
}

export const GRAMS: ParseOptions = { unit: 'grams', maxDecimals: 3 }
export const RUPEES: ParseOptions = { unit: 'rupees', maxDecimals: 2 }
export const RUPEES_SIGNED: ParseOptions = { unit: 'rupees', maxDecimals: 2, allowNegative: true }
export const PCT: ParseOptions = { unit: 'pct', maxDecimals: 2 }
export const FINENESS: ParseOptions = { unit: 'ppt', maxDecimals: 1, fineness: true }
