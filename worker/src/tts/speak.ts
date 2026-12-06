/**
 * C6.1 — numbers to words for read-aloud, so TTS never has to guess how to say "62500" or "12.05".
 *
 * Indian grouping (करोड़ / लाख / हज़ार / सौ), plain words only (no साढ़े / सवा), digits after the point read one by
 * one ("बारह दशमलव शून्य पाँच"). Every phrase is checked by reading it back with C3's parser (round-trip tests).
 * Input is an exact decimal string (as in drafts and confirmed values); nothing is rounded.
 */
import { Dec } from '../numbers'

const HI = [
  'शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
  'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस',
  'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस',
  'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चौवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास',
  'पचास', 'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ',
  'साठ', 'इकसठ', 'बासठ', 'तिरेसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर',
  'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उन्यासी',
  'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी',
  'नब्बे', 'इक्यानबे', 'बानबे', 'तिरानबे', 'चौरानबे', 'पचानबे', 'छियानबे', 'सत्तानबे', 'अट्ठानबे', 'निन्यानबे',
]
const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

export type Lang = 'hi' | 'en'
/** Largest whole part we read aloud: 99,99,99,999 (just under 100 crore). Bigger is not a real quote. */
export const MAX_WHOLE = 999_999_999n

const en99 = (n: number) => (n < 20 ? EN_ONES[n]! : EN_TENS[Math.floor(n / 10)]! + (n % 10 ? '-' + EN_ONES[n % 10]! : ''))

function whole(n: bigint, lang: Lang): string {
  if (n === 0n) return lang === 'hi' ? HI[0]! : 'zero'
  const parts: string[] = []
  const say = (k: number) => (lang === 'hi' ? HI[k]! : en99(k))
  const crore = n / 10_000_000n, lakh = (n / 100_000n) % 100n, thousand = (n / 1000n) % 100n, hundred = (n / 100n) % 10n, rest = Number(n % 100n)
  if (crore) parts.push(say(Number(crore)), lang === 'hi' ? 'करोड़' : 'crore')
  if (lakh) parts.push(say(Number(lakh)), lang === 'hi' ? 'लाख' : 'lakh')
  if (thousand) parts.push(say(Number(thousand)), lang === 'hi' ? 'हज़ार' : 'thousand')
  if (hundred) parts.push(say(Number(hundred)), lang === 'hi' ? 'सौ' : 'hundred')
  if (rest) parts.push(say(rest))
  return parts.join(' ')
}

/**
 * "62500" → "बासठ हज़ार पाँच सौ"; "12.05" → "बारह दशमलव शून्य पाँच". Null for anything that is not a plain decimal, is
 * too big, or has decimals after a whole that ends in हज़ार / लाख / करोड़ ("31000.5").
 */
export function speakNumber(value: string, lang: Lang): string | null {
  if (!Dec.parse(value)) return null
  const [w, f = ''] = value.split('.')
  const n = BigInt(w!)
  if (n > MAX_WHOLE) return null
  const digits = f.replace(/0+$/, '')
  const head = whole(n, lang)
  if (!digits) return head
  // C3 (correctly) refuses "इकतीस हज़ार दशमलव एक": a point right after हज़ार / लाख / करोड़ is ambiguous when heard.
  // We never speak what our own parser would refuse; the screen shows the digits instead.
  if (n >= 1000n && n % 1000n === 0n) return null
  const tail = [...digits].map((d) => (lang === 'hi' ? HI[Number(d)]! : EN_ONES[Number(d)]!)).join(' ')
  return `${head} ${lang === 'hi' ? 'दशमलव' : 'point'} ${tail}`
}

export type SpeakUnit = 'rupees' | 'grams' | 'pct' | 'ppt'

/**
 * A value with its unit, as the confirm screen reads it back: "बासठ हज़ार पाँच सौ रुपये प्रति दस ग्राम".
 * `perGrams` is the rate basis (only for rupees).
 */
export function speakValue(value: string, unit: SpeakUnit, lang: Lang, perGrams?: string): string | null {
  const n = speakNumber(value, lang)
  if (n === null) return null
  const one = value === '1'
  let s: string
  switch (unit) {
    case 'rupees': s = lang === 'hi' ? `${n} ${one ? 'रुपया' : 'रुपये'}` : `${n} ${one ? 'rupee' : 'rupees'}`; break
    case 'grams': s = lang === 'hi' ? `${n} ग्राम` : `${n} ${one ? 'gram' : 'grams'}`; break
    case 'pct': s = lang === 'hi' ? `${n} प्रतिशत` : `${n} percent`; break
    case 'ppt': s = lang === 'hi' ? `शुद्धता ${n}` : `purity ${n}`; break
  }
  if (perGrams !== undefined) {
    if (unit !== 'rupees') return null
    const g = speakNumber(perGrams, lang)
    if (g === null || Dec.parse(perGrams)!.isZero()) return null
    s += lang === 'hi' ? ` प्रति ${g} ग्राम` : ` per ${g} ${perGrams === '1' ? 'gram' : 'grams'}`
  }
  return s
}
