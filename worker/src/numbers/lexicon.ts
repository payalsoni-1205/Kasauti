/**
 * Word lists for C3. Every lookup goes through `key()`, which folds spelling variants Sarvam produces
 * (nukta, chandrabindu vs anusvara, visarga, case) so "पाँच"/"पांच" and "हज़ार"/"हजार" match the same entry.
 */
export function key(word: string): string {
  return word
    .normalize('NFC')
    .toLowerCase()
    .replace(/़/g, '') // nukta: ज़ → ज, ड़ → ड
    .replace(/ँ/g, 'ं') // chandrabindu → anusvara
    .replace(/ः/g, '') // visarga (छः)
    .replace(/[‌‍]/g, '') // ZWNJ/ZWJ
    .replace(/\.$/, '')
}

const HI_0_99: [number, string[]][] = [
  [0, ['शून्य']],
  [1, ['एक']], [2, ['दो']], [3, ['तीन']], [4, ['चार']], [5, ['पाँच', 'पांच']], [6, ['छह', 'छः', 'छे', 'छै']], [7, ['सात']], [8, ['आठ']], [9, ['नौ']], [10, ['दस']],
  [11, ['ग्यारह']], [12, ['बारह']], [13, ['तेरह']], [14, ['चौदह']], [15, ['पंद्रह', 'पन्द्रह']], [16, ['सोलह']], [17, ['सत्रह']], [18, ['अठारह']], [19, ['उन्नीस']], [20, ['बीस']],
  [21, ['इक्कीस']], [22, ['बाईस']], [23, ['तेईस']], [24, ['चौबीस']], [25, ['पच्चीस']], [26, ['छब्बीस']], [27, ['सत्ताईस']], [28, ['अट्ठाईस', 'अठाईस']], [29, ['उनतीस']], [30, ['तीस']],
  [31, ['इकतीस', 'इकत्तीस']], [32, ['बत्तीस']], [33, ['तैंतीस', 'तेंतीस']], [34, ['चौंतीस']], [35, ['पैंतीस']], [36, ['छत्तीस']], [37, ['सैंतीस']], [38, ['अड़तीस']], [39, ['उनतालीस', 'उन्तालीस']], [40, ['चालीस']],
  [41, ['इकतालीस']], [42, ['बयालीस', 'बयालिस']], [43, ['तैंतालीस', 'तेंतालीस']], [44, ['चवालीस', 'चौवालीस']], [45, ['पैंतालीस']], [46, ['छियालीस']], [47, ['सैंतालीस']], [48, ['अड़तालीस']], [49, ['उनचास']], [50, ['पचास']],
  [51, ['इक्यावन']], [52, ['बावन']], [53, ['तिरपन', 'तिरेपन']], [54, ['चौवन']], [55, ['पचपन']], [56, ['छप्पन']], [57, ['सत्तावन']], [58, ['अट्ठावन', 'अठावन']], [59, ['उनसठ']], [60, ['साठ']],
  [61, ['इकसठ']], [62, ['बासठ']], [63, ['तिरसठ', 'तिरेसठ']], [64, ['चौंसठ', 'चौसठ']], [65, ['पैंसठ']], [66, ['छियासठ']], [67, ['सड़सठ', 'सरसठ']], [68, ['अड़सठ']], [69, ['उनहत्तर']], [70, ['सत्तर']],
  [71, ['इकहत्तर']], [72, ['बहत्तर']], [73, ['तिहत्तर']], [74, ['चौहत्तर']], [75, ['पचहत्तर']], [76, ['छिहत्तर']], [77, ['सतहत्तर']], [78, ['अठहत्तर']], [79, ['उनासी', 'उन्यासी', 'उनयासी']], [80, ['अस्सी']],
  [81, ['इक्यासी']], [82, ['बयासी']], [83, ['तिरासी']], [84, ['चौरासी']], [85, ['पचासी']], [86, ['छियासी']], [87, ['सत्तासी']], [88, ['अट्ठासी', 'अठासी']], [89, ['नवासी', 'नवासी']], [90, ['नब्बे']],
  [91, ['इक्यानवे', 'इक्यानबे']], [92, ['बानवे', 'बानबे']], [93, ['तिरानवे', 'तिरानबे']], [94, ['चौरानवे', 'चौरानबे']], [95, ['पचानवे', 'पचानबे']], [96, ['छियानवे', 'छियानबे']], [97, ['सत्तानवे', 'सत्तानबे']], [98, ['अट्ठानवे', 'अट्ठानबे']], [99, ['निन्यानवे', 'निन्यानबे']],
]

const EN_0_19 = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

export type Lang = 'hi' | 'en'
export interface SmallWord { value: number; lang: Lang; tens: boolean }

export const SMALL = new Map<string, SmallWord>()
for (const [v, words] of HI_0_99) for (const w of words) SMALL.set(key(w), { value: v, lang: 'hi', tens: false })
EN_0_19.forEach((w, v) => SMALL.set(w, { value: v, lang: 'en', tens: false }))
EN_TENS.forEach((w, i) => w && SMALL.set(w, { value: i * 10, lang: 'en', tens: true }))
SMALL.set('fourty', { value: 40, lang: 'en', tens: true })

/** Multipliers. 100 is special (can be followed by a value < 100). */
export const MULT = new Map<string, number>([
  [key('सौ'), 100], ['hundred', 100],
  [key('हज़ार'), 1000], [key('हजार'), 1000], ['thousand', 1000],
  [key('लाख'), 100_000], ['lakh', 100_000], ['lakhs', 100_000], ['lac', 100_000], ['lacs', 100_000],
  [key('करोड़'), 10_000_000], ['crore', 10_000_000], ['crores', 10_000_000],
])

/** Fraction prefixes applied to the next number: साढ़े बारह = 12.5, सवा दस = 10.25, पौने बारह = 11.75. */
export const FRAC_PREFIX = new Map<string, 'plus_half' | 'plus_quarter' | 'minus_quarter'>([
  [key('साढ़े'), 'plus_half'], [key('साढे'), 'plus_half'],
  [key('सवा'), 'plus_quarter'],
  [key('पौने'), 'minus_quarter'], [key('पौना'), 'minus_quarter'],
])

/** Fraction words that are numbers on their own: डेढ़ = 1.5, ढाई = 2.5, आधा = 0.5. */
export const FRAC_WORD = new Map<string, string>([
  [key('डेढ़'), '1.5'], [key('डेढ'), '1.5'], [key('ढाई'), '2.5'], [key('अढ़ाई'), '2.5'], [key('आधा'), '0.5'], ['half', '0.5'],
])

export const DECIMAL_POINT = new Set([key('दशमलव'), key('पॉइंट'), key('पॉईंट'), key('प्वाइंट'), 'point'])

export type Unit = 'INR' | 'g' | 'tola' | 'percent' | 'karat' | 'ppt'

export const UNIT_AFTER = new Map<string, Unit>([
  [key('रुपये'), 'INR'], [key('रुपए'), 'INR'], [key('रुपया'), 'INR'], [key('रुपयों'), 'INR'], [key('रूपये'), 'INR'], [key('रूपए'), 'INR'], ['rupees', 'INR'], ['rupee', 'INR'], ['rs', 'INR'], ['inr', 'INR'], ['₹', 'INR'],
  [key('ग्राम'), 'g'], ['gram', 'g'], ['grams', 'g'], ['gramme', 'g'], ['grammes', 'g'], ['g', 'g'], ['gm', 'g'], ['gms', 'g'], ['gr', 'g'],
  [key('तोला'), 'tola'], [key('तोले'), 'tola'], ['tola', 'tola'], ['tolas', 'tola'],
  ['%', 'percent'], [key('प्रतिशत'), 'percent'], [key('परसेंट'), 'percent'], [key('पर्सेंट'), 'percent'], ['percent', 'percent'], ['pc', 'percent'],
  ['ppt', 'ppt'], ['fineness', 'ppt'], [key('फाइननेस'), 'ppt'],
  [key('कैरेट'), 'karat'], [key('कैरट'), 'karat'], [key('कैरेट्स'), 'karat'], ['karat', 'karat'], ['carat', 'karat'], ['kt', 'karat'], ['ct', 'karat'], ['k', 'karat'],
])
/** Single letters are only units when glued to the number ("22k", "12g"), never as separate words. */
export const ATTACHED_ONLY = new Set(['g', 'k', 'kt', 'ct', 'gm', 'gms', 'gr', 'pc'])

export const UNIT_BEFORE = new Map<string, Unit>([['₹', 'INR'], ['rs', 'INR'], ['inr', 'INR'], [key('रु'), 'INR']])

export const PER = new Set(['per', key('प्रति'), '/'])
export const POSSESSIVE = new Set([key('का'), key('के'), key('की')])

export const NEGATION = new Set([key('नहीं'), key('नही'), 'not', 'nahi', 'nahin'])
export const OR = new Set([key('या'), key('अथवा'), 'or'])
export const RANGE = new Set(['-', '–', '—', 'to', key('से')])
export const APPROX = new Set([key('लगभग'), key('करीब'), key('क़रीब'), key('तकरीबन'), key('तक़रीबन'), 'about', 'around', 'approx', 'approximately', 'roughly'])

export type Subject = 'purity' | 'making' | 'deduction' | 'gst' | 'weight' | 'rate' | 'wastage'
export const SUBJECT = new Map<string, Subject>([
  [key('प्योरिटी'), 'purity'], [key('शुद्धता'), 'purity'], ['purity', 'purity'], [key('हॉलमार्क'), 'purity'], ['hallmark', 'purity'], [key('कैरेट'), 'purity'], ['karat', 'purity'], ['carat', 'purity'],
  [key('मेकिंग'), 'making'], ['making', 'making'], [key('मजदूरी'), 'making'], [key('मज़दूरी'), 'making'], [key('बनवाई'), 'making'], [key('घड़ाई'), 'making'],
  [key('कटौती'), 'deduction'], ['deduction', 'deduction'], [key('डिडक्शन'), 'deduction'],
  [key('जीएसटी'), 'gst'], ['gst', 'gst'], [key('टैक्स'), 'gst'], ['tax', 'gst'],
  [key('वज़न'), 'weight'], [key('वजन'), 'weight'], ['weight', 'weight'], [key('वेट'), 'weight'],
  [key('रेट'), 'rate'], [key('भाव'), 'rate'], ['rate', 'rate'], [key('दाम'), 'rate'],
  [key('वेस्टेज'), 'wastage'], ['wastage', 'wastage'], [key('घटत'), 'wastage'],
])

/** "पता नहीं", "नहीं पता", "मालूम नहीं", "don't know", "not sure", "unknown". Matched on keys. */
export const UNKNOWN_PHRASES: string[][] = [
  [key('पता'), key('नहीं')], [key('नहीं'), key('पता')], [key('पता'), key('नही')], [key('नही'), key('पता')],
  [key('मालूम'), key('नहीं')], [key('नहीं'), key('मालूम')], [key('पक्का'), key('नहीं')],
  ["don't", 'know'], ['dont', 'know'], ['do', 'not', 'know'], ['not', 'sure'], ['not', 'known'], ['unknown'],
]

/** Words that make a following subject explicitly zero: "no making charge", "बिना मजदूरी". */
export const ZERO_BEFORE = new Set(['no', 'without', key('बिना'), key('बगैर'), key('बग़ैर')])
/** Words after a subject that mean zero: "making free", "मजदूरी माफ़". */
export const ZERO_AFTER = new Set(['free', key('फ्री'), key('माफ'), key('माफ़')])
export const KOI = key('कोई')

// ---- review 05 additions
/** "not 10 grams but 12 grams", "10 नहीं बल्कि 12" */
export const BUT = new Set(['but', key('बल्कि'), 'balki', 'instead', 'rather'])
/** Spoken minus signs. A minus is never silently dropped. */
export const MINUS_WORDS = new Set(['minus', 'negative', key('माइनस'), key('ऋण')])
/** "no purity information", "making charge details नहीं" → unknown, not zero. */
export const INFO_WORDS = new Set(['information', 'info', 'details', 'detail', 'idea', 'data', 'record', key('जानकारी'), key('डिटेल')])
/** Only charges can be "zero". Purity, weight and rate can only be unknown, never zero. */
export const ZERO_ALLOWED = new Set<Subject>(['making', 'deduction', 'gst', 'wastage'])
/** After "10 ग्राम का", these words mean it was a rate basis ("…का भाव है"). Any other noun ("…का हार") means it was not. */
export const BASIS_FOLLOW = new Set([key('है'), key('हैं'), key('था'), key('थी'), key('होगा'), key('चल'), key('रहा'), key('रेट'), key('भाव'), key('दाम'), key('रुपये'), 'rate', 'price', 'is', 'hai'])
/** Karat values a spoken "k"/"K" may stand for. Anything else ("5k") may mean thousand → flagged. */
export const KARAT_VALUES = new Set(['9', '10', '12', '14', '18', '20', '21', '22', '23', '24'])
export const HALF_WORDS = new Set(['half'])
export const UNSUPPORTED_FRACTION_WORDS = new Set(['quarter', 'quarters', 'third', 'thirds'])
/** Units we do not convert. A number followed by one is flagged, never returned without its unit. */
export const UNSUPPORTED_UNITS = new Set([key('मिली'), 'milli', key('किलो'), 'kilo', 'kilos', 'kg', 'kgs', key('मिलीग्राम'), 'mg', 'milligram', 'milligrams', key('रत्ती'), 'ratti', 'rati', key('माशा'), key('मासा'), 'masha', 'mashas', key('आना'), 'ounce', 'ounces', 'oz', 'pound', 'pounds', 'lb', 'lbs', 'dollar', 'dollars', '$', 'usd'])

// ---- review 06 additions: words around a number that change its meaning
const K = (s: string) => s.split(' ').map(key)
/** Bounds written before the number. Longest phrases first. */
export const BOUND_BEFORE: [string[], 'min' | 'max' | 'gt' | 'lt'][] = [
  [K('not more than'), 'max'], [K('no more than'), 'max'], [K('not less than'), 'min'], [K('no less than'), 'min'],
  [K('कम से कम'), 'min'], [K('ज़्यादा से ज़्यादा'), 'max'], [K('ज्यादा से ज्यादा'), 'max'], [K('अधिक से अधिक'), 'max'],
  [K('at least'), 'min'], [K('at most'), 'max'], [K('more than'), 'gt'], [K('greater than'), 'gt'], [K('less than'), 'lt'], [K('fewer than'), 'lt'],
  [K('up to'), 'max'], [K('minimum'), 'min'], [K('min'), 'min'], [K('maximum'), 'max'], [K('max'), 'max'], [K('upto'), 'max'],
  [K('over'), 'gt'], [K('above'), 'gt'], [K('exceeds'), 'gt'], [K('exceed'), 'gt'], [K('exceeding'), 'gt'], [K('beyond'), 'gt'], [K('under'), 'lt'], [K('below'), 'lt'], [K('within'), 'max'], [K('न्यूनतम'), 'min'], [K('अधिकतम'), 'max'],
]
/** Bounds written after the number (and its unit). */
export const BOUND_AFTER: [string[], 'min' | 'max' | 'gt' | 'lt'][] = [
  [K('से थोड़ा ज़्यादा'), 'gt'], [K('से थोड़ा अधिक'), 'gt'], [K('से थोड़ा कम'), 'lt'], [K('से कुछ ज़्यादा'), 'gt'], [K('से कुछ कम'), 'lt'],
  [K('से ज़्यादा'), 'gt'], [K('से अधिक'), 'gt'], [K('से ऊपर'), 'gt'], [K('से कम'), 'lt'], [K('से नीचे'), 'lt'],
  [K('or more'), 'min'], [K('or above'), 'min'], [K('or less'), 'max'], [K('or below'), 'max'], [K('and above'), 'min'], [K('and below'), 'max'],
  [K('minimum'), 'min'], [K('maximum'), 'max'], [K('max'), 'max'], [K('तक'), 'max'], [K('plus'), 'min'],
]
/** Approximation, before or after the number. */
export const APPROX_BEFORE: string[][] = [K('लगभग'), K('करीब'), K('क़रीब'), K('तकरीबन'), K('तक़रीबन'), K('about'), K('around'), K('approx'), K('approximately'), K('roughly'), K('nearly'), K('almost'), K('close to'), K('कोई')]
export const APPROX_AFTER: string[][] = [K('के आसपास'), K('के करीब'), K('के लगभग'), K('or so'), K('or thereabouts'), K('around'), K('approx'), K('approximately'), K('roughly'), K('about'), K('ish'), K('odd')]
/** Hedges: the speaker is not sure. */
export const HEDGE_BEFORE: string[][] = [K('maybe'), K('perhaps'), K('probably'), K('possibly'), K('शायद'), K('हो सकता है'), K('हो सकता'), K('not exactly'), K('not quite'), K('not even'), K('लगता है'),
  // conditional / hypothetical values ("if 22 karat", "अगर वजन दस ग्राम हो", "suppose the weight is 12 grams")
  K('if'), K('unless'), K('suppose'), K('supposing'), K('assume'), K('assuming'), K('अगर'), K('यदि'), K('मान लो'), K('मान लीजिए')]
export const HEDGE_AFTER: string[][] = [K('मान लो'), K('मान लीजिए'), K('हो तो'), K('होगा तो'), K('हो सकता है'), K('शायद'), K('maybe'), K('probably'), K('i think'), K('लगता है'), K('पक्का नहीं'), K('not sure'), K('not final'), K('not confirmed'), K('not correct'), K('not right'), K('सही नहीं'), K('फाइनल नहीं')]
/** Words that may sit between two numbers given as alternatives ("₹500 or maybe ₹700"). */
export const BETWEEN_FILLER = new Set(['maybe', 'perhaps', 'probably', 'possibly', 'approximately', 'about', 'around', 'roughly', 'nearly', 'even', 'just', key('शायद'), key('फिर'), key('लगभग'), key('करीब'), key('तो')])
export const BETWEEN_WORD = new Set(['between', key('बीच'), key('दरमियान')])
export const AND = new Set(['and', key('और'), key('एवं')])
/** "GST not included", "making charge बताया नहीं": the amount was simply not given → unknown, never zero. */
export const NOT_GIVEN_WORDS = new Set(['included', 'include', 'including', 'mentioned', 'told', 'given', 'specified', 'stated', 'said', 'quoted', key('शामिल'), key('बताया'), key('बताई'), key('बताए'), key('दिया'), key('लिखा'), key('पता'), key('मालूम')])
/** "मेकिंग चार्ज नहीं लगेगा", "GST not applicable", "will not be charged": no charge applies → zero. */
export const NOT_CHARGED_WORDS = new Set(['charged', 'charge', 'applicable', 'apply', 'applies', 'levied', 'taken', key('लगेगा'), key('लगेगी'), key('लगेंगे'), key('लगता'), key('लगती'), key('लगते'), key('लगाया'), key('लगाएंगे'), key('लेंगे'), key('लिया'), key('लागू')])
export const WAIVE_WORDS = new Set(['free', 'waived', 'waive', 'nil', key('फ्री'), key('माफ'), key('माफ़')])
/** Unit-like words we never convert (word forms that end in gram/ग्राम but are not gram, plus others). */
export function unsupportedUnitWord(k: string): boolean {
  if (UNSUPPORTED_UNITS.has(k)) return true
  if (/grams?$|grammes?$/.test(k) && !/^(gram|grams|gramme|grammes)$/.test(k)) return true
  if (k.endsWith(key('ग्राम')) && k !== key('ग्राम')) return true
  return ['quintal', 'quintals', 'ton', 'tons', 'tonne', 'tonnes', 'litre', 'litres', 'liter', 'liters', 'ml', 'carats?'].includes(k) || k === key('क्विंटल') || k === key('टन')
}

// ---- review 07 additions (bounded safety pass)
/** Words a qualifier may reach across inside one clause: subject words, linking verbs, articles ("लगभग वजन 10", "10 grams is not correct"). */
export const SCOPE_SKIP = new Set([',', 'exactly', 'precisely', key('बिल्कुल'), key('ठीक'), 'is', 'was', 'are', 'be', 'been', 'the', 'a', 'an', 'total', 'it', 'its', 'of', key('कुल'), key('है'), key('हैं'), key('था'), key('थी'), key('का'), key('के'), key('की'), key('ही'), key('तो')])
/** Extra words that may be skipped AFTER a number before its qualifier ("22 कैरेट बताया है, लेकिन पक्का नहीं"). */
export const SCOPE_SKIP_AFTER = new Set(['but', 'told', 'said', key('बताया'), key('बताई'), key('बताए'), key('कहा'), key('लेकिन'), key('पर'), key('मगर')])
/** A zero claim inside a clause with any of these is uncertain, conditional, partial or a question → never a zero. */
export const ZERO_BLOCKERS = new Set([
  'maybe', 'perhaps', 'possibly', 'probably', 'should', 'could', 'would', 'may', 'might', 'can', 'if', 'unless', 'only', 'except', 'till', 'until',
  'above', 'over', 'exceeds', 'exceed', 'exceeding', 'beyond', 'when', 'provided', 'partly', 'partially', 'fully', 'half', 'yet', 'separately', 'extra', 'not', 'sure',
  key('शायद'), key('चाहिए'), key('अगर'), key('यदि'), key('जब'), key('सिर्फ'), key('केवल'), key('सिवाय'), key('तक'), key('अभी'), key('अलग'), key('एक्स्ट्रा'), key('क्या'), key('आधा'), key('पक्का'),
])
/** Correction connectors that span two words ("₹500 के बजाय ₹700"). */
export const INSTEAD = [[key('के'), key('बजाय')], [key('की'), key('जगह')], ['instead', 'of']] as const
export const RANGE_WORDS = new Set(['to', 'till', 'until', key('से'), key('तक'), 'up'])
export const PLUS_WORDS = new Set(['plus', '+', key('प्लस'), key('जमा')])
/** Stones: after "22ct" these mean diamond carat (a weight), not gold karat. */
export const STONE_WORDS = new Set(['diamond', 'diamonds', 'stone', 'stones', 'gem', 'gems', 'ruby', 'emerald', 'solitaire', key('हीरा'), key('हीरे'), key('नग'), key('पत्थर'), key('स्टोन')])
