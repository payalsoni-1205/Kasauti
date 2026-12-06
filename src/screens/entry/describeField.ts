import type { MaterialField } from '../../store'
import { formatIndian, type Lang } from './numbers'

const T = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)

/** A field as the person reads it: value with unit, sign spelled out for cash, plus its basis note. */
export function describeField(f: MaterialField, lang: Lang): string {
  const n = f.number
  if (n === null) return f.note?.[lang] ?? f.value
  if (f.key === 'quote.shop.cash') {
    const neg = n.startsWith('-')
    const amt = `₹${formatIndian(n.replace(/^-/, ''))}`
    return neg ? T(lang, `family receives ${amt}`, `परिवार को ${amt} मिलेंगे`) : T(lang, `family pays ${amt}`, `परिवार ${amt} देगा`)
  }
  const v = f.unit === 'rupees' ? `₹${formatIndian(n)}` : `${formatIndian(n)}${f.unit === 'grams' ? ' g' : f.unit === 'pct' ? '%' : ''}`
  return f.note ? `${v} (${f.note[lang]})` : v
}

