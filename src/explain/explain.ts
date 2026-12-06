/**
 * Deterministic explanation of a breakdown (tasks 0-A3, 3-A1).
 *
 * - Fixed template catalogue in Hindi and English: the same breakdown always gives the
 *   same words. No AI writes any of this text.
 * - Each line has `text` (for the screen) and `speech` (numbers as words, for C's read-aloud).
 * - An unavailable amount is never put into a sentence: its own template says it cannot be
 *   worked out, and why.
 * - Question selection: up to 3 questions for the family to ask the shop, in a fixed priority.
 *
 * Hindi wording NEEDS NATIVE-SPEAKER REVIEW (plan Q7).
 */
import type { ExchangeDoc } from '../store/types'
import { formatIndian, numberToWords } from '../screens/entry/numbers'
import type { Adjustment, Breakdown, Money, Purity, Reason } from '../engine/types'

export type Lang = 'hi' | 'en'
export type Mode = 'text' | 'speech'

export type TemplateId =
  | 'rate' | 'rate_unavailable'
  | 'old_deduction' | 'old_per_gram' | 'old_lump' | 'old_unavailable'
  | 'new_gold' | 'new_gold_shop_rate' | 'new_gold_unavailable' | 'wastage' | 'making' | 'making_unavailable'
  | 'gst_pct' | 'gst_billed' | 'gst_unavailable' | 'other_charge'
  | 'bill' | 'credit' | 'cash_pay' | 'cash_receive' | 'cash_zero' | 'total_unavailable'
  | 'cost' | 'cost_unavailable'
  | 'shop_match' | 'shop_rounding' | 'shop_differs' | 'shop_cannot_check'

export type QuestionId =
  | 'q_shop_differs' | 'q_purity_conflict' | 'q_gst_amount' | 'q_rate_ex_gst' | 'q_net_weight'
  | 'q_purity_proof' | 'q_non_gold' | 'q_huid' | 'q_implied_deduction' | 'q_deduction_why'

export interface Line { id: TemplateId; text: string; speech: string }
export interface Question { id: QuestionId; text: string; speech: string }
export interface Explanation { lines: Line[]; questions: Question[]; notices: string[] }

// ---------- saying numbers ----------

type Ok = Extract<Money, { status: 'ok' }>
function must(m: Money): Ok {
  if (m.status !== 'ok') throw new Error('template used with an unavailable amount')
  return m
}
const abs = (s: string) => s.replace(/^-/, '')

interface Say {
  /** Whole rupees of an available amount (magnitude; the sentence says the direction). */
  rs(m: Money): string
  /** A decimal input value with its unit. */
  n(dec: string, unit: 'grams' | 'pct' | 'ppt' | 'rupees'): string
}

function sayer(lang: Lang, mode: Mode): Say {
  if (mode === 'text') {
    return {
      rs: (m) => `₹${formatIndian(abs(must(m).rupees))}`,
      n: (d, u) => (u === 'rupees' ? `₹${formatIndian(d)}` : u === 'grams' ? `${formatIndian(d)} ${lang === 'hi' ? 'ग्राम' : 'g'}` : u === 'pct' ? `${d}%` : d),
    }
  }
  return {
    rs: (m) => numberToWords(abs(must(m).rupees), lang, 'rupees'),
    n: (d, u) => numberToWords(d, lang, u === 'ppt' ? 'none' : u),
  }
}

// ---------- reasons ----------

const REASON: Record<Reason, { en: string; hi: string }> = {
  unsupported_piece: { en: 'the piece has stones, lac or other non-gold parts, which Kasauti cannot check', hi: 'गहने में नग, लाख या अन्य गैर-सोना भाग है, जिसे कसौटी जाँच नहीं सकती' },
  no_purity_evidence: { en: 'there is no purity record', hi: 'शुद्धता का कोई रिकॉर्ड नहीं है' },
  conflicting_purity: { en: 'the purity records disagree', hi: 'शुद्धता के रिकॉर्ड आपस में मेल नहीं खाते' },
  net_weight_missing: { en: 'the terms use net weight, which was not given', hi: 'शर्तें शुद्ध वज़न पर हैं, जो दिया नहीं गया' },
  rate_missing: { en: 'the gold rate was not entered', hi: 'सोने का भाव नहीं भरा गया' },
  rate_includes_gst: { en: 'the rate includes GST, so the gold value before tax is not known', hi: 'भाव में जीएसटी शामिल है, इसलिए टैक्स से पहले का मूल्य पता नहीं' },
  gst_amount_unknown: { en: 'GST is included but its amount is not known', hi: 'जीएसटी शामिल है पर उसकी राशि पता नहीं' },
}
const RATE_REASONS: Reason[] = ['rate_missing', 'rate_includes_gst']
const SEE_RATE = { en: 'it needs the gold rate (see above)', hi: 'इसके लिए सोने का भाव चाहिए (ऊपर देखें)' }
/** Reasons in words. If the only problem is the rate, say so briefly: the rate line already explains it. */
function reasons(m: Money, lang: Lang, full = false): string {
  if (m.status !== 'unavailable') return ''
  if (!full && m.reasons.every((r) => RATE_REASONS.includes(r))) return SEE_RATE[lang]
  return m.reasons.map((r) => REASON[r][lang]).join('; ')
}

// ---------- piece names ----------

function names(doc: ExchangeDoc): Map<string, { en: string; hi: string }> {
  const count = { old: 0, new: 0 }
  const out = new Map<string, { en: string; hi: string }>()
  for (const p of doc.pieces) {
    const k = ++count[p.side]
    const d = p.description ? ` (${p.description})` : ''
    out.set(p.id, p.side === 'old' ? { en: `Old piece ${k}${d}`, hi: `पुराना गहना ${k}${d}` } : { en: `New piece ${k}${d}`, hi: `नया गहना ${k}${d}` })
  }
  return out
}

const purityText = (pu: Purity, s: Say, lang: Lang) =>
  pu.status === 'ok' ? (lang === 'hi' ? `शुद्धता ${s.n(pu.ppt, 'ppt')}` : `purity ${s.n(pu.ppt, 'ppt')}`) : ''

// ---------- the catalogue ----------

type Ctx = { b: Breakdown; doc: ExchangeDoc; name: Map<string, { en: string; hi: string }> }
type Tpl = (lang: Lang, s: Say) => string

function lines(c: Ctx): { id: TemplateId; t: Tpl }[] {
  const { b } = c
  const out: { id: TemplateId; t: Tpl }[] = []
  const nm = (id: string, lang: Lang) => c.name.get(id)?.[lang] ?? id

  const rt = b.rateText
  if (b.rate.status === 'ok') {
    out.push({ id: 'rate', t: (l, s) => l === 'hi'
      ? `भाव: ${s.n(rt.price, 'rupees')} प्रति ${s.n(rt.perGrams, 'grams')}, शुद्धता ${s.n(rt.purity, 'ppt')}। यानी शुद्ध सोने का ${s.rs(b.rate)} प्रति ग्राम।${rt.synthetic ? ' (नमूना भाव)' : ''}`
      : `Rate: ${s.n(rt.price, 'rupees')} per ${s.n(rt.perGrams, 'grams')} of purity ${s.n(rt.purity, 'ppt')}. That is ${s.rs(b.rate)} per gram of pure gold.${rt.synthetic ? ' (sample rate)' : ''}` })
  } else {
    out.push({ id: 'rate_unavailable', t: (l) => (l === 'hi' ? `सोने का भाव इस्तेमाल नहीं हो सकता: ${reasons(b.rate, l, true)}।` : `The gold rate cannot be used: ${reasons(b.rate, l, true)}.`) })
  }

  for (const o of b.old) {
    const who = (l: Lang) => (o.pieceIds.length === 1 ? nm(o.pieceIds[0]!, l) : l === 'hi' ? `${o.pieceIds.length} पुराने गहने` : `${o.pieceIds.length} old pieces`)
    if (o.credit.status !== 'ok') {
      out.push({ id: 'old_unavailable', t: (l) => (l === 'hi' ? `${who(l)}: मिलने वाली राशि निकाली नहीं जा सकती, क्योंकि ${reasons(o.credit, l)}।` : `${who(l)}: the credit cannot be worked out because ${reasons(o.credit, l)}.`) })
      continue
    }
    const fineKnown = o.fineValue.status === 'ok'
    if (o.form === 'fineness_deduction') {
      out.push({ id: 'old_deduction', t: (l, s) => l === 'hi'
        ? `${who(l)}: ${s.n(o.weightGrams!, 'grams')}, ${purityText(o.purity[0]!, s, l)}। इस भाव पर इसमें सोने का मूल्य ${s.rs(o.fineValue)} है। दुकान ${s.n(o.deductionPct!, 'pct')} (${s.rs(o.deduction)}) काटती है, आपको ${s.rs(o.credit)} मिलते हैं।`
        : `${who(l)}: ${s.n(o.weightGrams!, 'grams')} at ${purityText(o.purity[0]!, s, l)}. At this rate its gold is worth ${s.rs(o.fineValue)}. The shop deducts ${s.n(o.deductionPct!, 'pct')} (${s.rs(o.deduction)}), so you get ${s.rs(o.credit)}.` })
    } else {
      const head = (l: Lang, s: Say) => o.form === 'rate_per_gram'
        ? (l === 'hi'
          ? `${who(l)}: दुकान ${o.weightBasis === 'net' ? 'शुद्ध' : 'कुल'} वज़न ${s.n(o.weightGrams!, 'grams')} पर ${s.n(o.offerPerGram!, 'rupees')} प्रति ग्राम देती है = ${s.rs(o.credit)}।`
          : `${who(l)}: the shop pays ${s.n(o.offerPerGram!, 'rupees')} per gram on ${o.weightBasis} weight (${s.n(o.weightGrams!, 'grams')}) = ${s.rs(o.credit)}.`)
        : (l === 'hi' ? `${who(l)}: दुकान कुल ${s.rs(o.credit)} एकमुश्त देती है।` : `${who(l)}: the shop offers ${s.rs(o.credit)} in one total.`)
      out.push({ id: o.form === 'rate_per_gram' ? 'old_per_gram' : 'old_lump', t: (l, s) => {
        const many = o.pieceIds.length > 1
        if (!fineKnown) return head(l, s) + (l === 'hi' ? ` इस भाव पर ${many ? 'इनके' : 'इसके'} सोने का मूल्य निकाला नहीं जा सकता: ${reasons(o.fineValue, l)}।` : ` ${many ? 'Their' : 'Its'} gold value at this rate cannot be worked out: ${reasons(o.fineValue, l)}.`)
        const less = o.deduction.status === 'ok' && !o.deduction.q.n.toString().startsWith('-')
        return head(l, s) + (l === 'hi'
          ? ` इस भाव पर ${many ? 'इनके' : 'इसके'} सोने का मूल्य ${s.rs(o.fineValue)} है, यानी पेशकश ${s.rs(o.deduction)} ${less ? 'कम' : 'ज़्यादा'} है।`
          : ` At this rate ${many ? 'their' : 'its'} gold is worth ${s.rs(o.fineValue)}, so the offer is ${s.rs(o.deduction)} ${less ? 'less' : 'more'}.`)
      } })
    }
  }

  for (const n of b.new) {
    const who = (l: Lang) => nm(n.pieceId, l)
    if (n.goldValue.status !== 'ok') {
      out.push({ id: 'new_gold_unavailable', t: (l) => (l === 'hi' ? `${who(l)}: सोने का मूल्य निकाला नहीं जा सकता, क्योंकि ${reasons(n.goldValue, l)}।` : `${who(l)}: the gold value cannot be worked out because ${reasons(n.goldValue, l)}.`) })
    } else if (n.goldBasis === 'reference_rate') {
      out.push({ id: 'new_gold', t: (l, s) => (l === 'hi'
        ? `${who(l)}: ${s.n(n.weightGrams, 'grams')}, ${purityText(n.purity, s, l)}। सोने का मूल्य ${s.rs(n.goldValue)} है।`
        : `${who(l)}: ${s.n(n.weightGrams, 'grams')} at ${purityText(n.purity, s, l)}. Gold value ${s.rs(n.goldValue)}.`) })
    } else {
      out.push({ id: 'new_gold_shop_rate', t: (l, s) => {
        const base = l === 'hi' ? `${who(l)}: ${s.n(n.weightGrams, 'grams')}, दुकान के अपने प्रति ग्राम भाव पर सोने का मूल्य ${s.rs(n.goldValue)} है।` : `${who(l)}: ${s.n(n.weightGrams, 'grams')} at the shop's own per-gram price. Gold value ${s.rs(n.goldValue)}.`
        if (n.premium.status !== 'ok') return base + (l === 'hi' ? ` इसे भाव से मिलाया नहीं जा सकता: ${reasons(n.premium, l)}।` : ` It cannot be compared with the rate: ${reasons(n.premium, l)}.`)
        const more = !n.premium.q.n.toString().startsWith('-')
        return base + (l === 'hi' ? ` यह भाव के हिसाब से ${s.rs(n.premium)} ${more ? 'ज़्यादा' : 'कम'} है।` : ` That is ${s.rs(n.premium)} ${more ? 'more' : 'less'} than at the rate.`)
      } })
    }
    if (n.wastagePct !== null && n.wastage.status === 'ok') {
      out.push({ id: 'wastage', t: (l, s) => (l === 'hi' ? `${who(l)}: छीजत ${s.n(n.wastagePct!, 'pct')} = ${s.rs(n.wastage)}।` : `${who(l)}: wastage ${s.n(n.wastagePct!, 'pct')} = ${s.rs(n.wastage)}.`) })
    }
    if (n.making.status === 'ok') {
      out.push({ id: 'making', t: (l, s) => {
        const how = n.makingKind === 'pct_of_gold' ? (l === 'hi' ? `सोने के मूल्य का ${s.n(n.makingInput, 'pct')}` : `${s.n(n.makingInput, 'pct')} of the gold value`)
          : n.makingKind === 'per_gram' ? (l === 'hi' ? `${s.n(n.makingInput, 'rupees')} प्रति ग्राम` : `${s.n(n.makingInput, 'rupees')} per gram`)
            : (l === 'hi' ? 'कुल राशि' : 'a fixed amount')
        return l === 'hi' ? `${who(l)}: बनवाई ${how} = ${s.rs(n.making)}।` : `${who(l)}: making charge, ${how} = ${s.rs(n.making)}.`
      } })
    } else {
      out.push({ id: 'making_unavailable', t: (l) => (l === 'hi' ? `${who(l)}: बनवाई निकाली नहीं जा सकती, क्योंकि ${reasons(n.making, l)}।` : `${who(l)}: the making charge cannot be worked out because ${reasons(n.making, l)}.`) })
    }
  }

  if (b.gst.status === 'ok') {
    out.push(b.gstKind === 'pct'
      ? { id: 'gst_pct', t: (l, s) => (l === 'hi' ? `जीएसटी: सोना + छीजत + बनवाई पर ${s.n(b.gstPct!, 'pct')} = ${s.rs(b.gst)}।` : `GST: ${s.n(b.gstPct!, 'pct')} on gold + wastage + making = ${s.rs(b.gst)}.`) }
      : { id: 'gst_billed', t: (l, s) => (l === 'hi' ? `जीएसटी: बिल पर लिखी राशि ${s.rs(b.gst)}।` : `GST: the amount on the bill, ${s.rs(b.gst)}.`) })
  } else {
    out.push({ id: 'gst_unavailable', t: (l) => (l === 'hi' ? `जीएसटी की राशि पता नहीं: ${reasons(b.gst, l)}।` : `GST amount is not known: ${reasons(b.gst, l)}.`) })
  }

  for (const oc of b.otherCharges) {
    out.push({ id: 'other_charge', t: (l, s) => {
      const neg = oc.amount.status === 'ok' && oc.amount.q.n < 0n
      return l === 'hi' ? `${neg ? 'छूट' : 'अन्य शुल्क'} (${oc.label}): ${s.rs(oc.amount)}।` : `${neg ? 'Discount' : 'Other charge'} (${oc.label}): ${s.rs(oc.amount)}.`
    } })
  }

  const T = b.totals
  const total = (id: 'bill' | 'credit', m: Money, en: string, hi: string, hiNa: string) => {
    if (m.status === 'ok') out.push({ id, t: (l, s) => (l === 'hi' ? `${hi}: ${s.rs(m)}।` : `${en}: ${s.rs(m)}.`) })
    else out.push({ id: 'total_unavailable', t: (l) => (l === 'hi' ? `${hiNa}: ${reasons(m, l)}।` : `${en} cannot be worked out: ${reasons(m, l)}.`) })
  }
  total('bill', T.bill, 'New jewellery bill', 'नए गहनों का कुल बिल', 'नए गहनों का कुल बिल निकाला नहीं जा सकता')
  total('credit', T.credit, 'Total for your old gold', 'पुराने सोने की कुल राशि', 'पुराने सोने की कुल राशि निकाली नहीं जा सकती')
  if (T.cash.status === 'ok') {
    const c = T.cash
    if (c.q.n === 0n) out.push({ id: 'cash_zero', t: (l) => (l === 'hi' ? 'कोई नकद लेन-देन नहीं।' : 'No cash changes hands.') })
    else if (c.q.n > 0n) out.push({ id: 'cash_pay', t: (l, s) => (l === 'hi' ? `आपको दुकान को ${s.rs(c)} देने होंगे।` : `You pay the shop ${s.rs(c)}.`) })
    else out.push({ id: 'cash_receive', t: (l, s) => (l === 'hi' ? `दुकान आपको ${s.rs(c)} देगी।` : `The shop pays you ${s.rs(c)}.`) })
  } else {
    out.push({ id: 'total_unavailable', t: (l) => (l === 'hi' ? `नकद राशि निकाली नहीं जा सकती: ${reasons(T.cash, l)}।` : `The cash amount cannot be worked out: ${reasons(T.cash, l)}.`) })
  }

  const C = b.cost
  const CT = C.total
  if (CT.status === 'ok') {
    out.push({ id: 'cost', t: (l, s) => {
      const part = (m: Money, en: string, hi: string, enNeg = en, hiNeg = hi) =>
        m.status === 'ok' && m.q.n !== 0n ? `${m.q.n < 0n ? (l === 'hi' ? hiNeg : enNeg) : l === 'hi' ? hi : en} ${m.q.n < 0n ? '−' : ''}${s.rs(m)}` : null
      const parts = [part(C.deductions, 'old-gold deductions', 'पुराने सोने पर कटौती', 'old-gold offer above the rate', 'भाव से ऊपर पुराने सोने की पेशकश'), part(C.premium, 'shop gold price above the rate', 'भाव से ऊपर दुकान का दाम', 'shop gold price below the rate', 'भाव से नीचे दुकान का दाम'), part(C.wastage, 'wastage', 'छीजत'), part(C.making, 'making', 'बनवाई'), part(C.gst, 'GST', 'जीएसटी'), part(C.other, 'other charges', 'अन्य शुल्क', 'discounts', 'छूट')].filter(Boolean)
      return l === 'hi'
        ? `इस सौदे में भाव के ऊपर आपका कुल ख़र्च ${s.rs(CT)}${CT.q.n < 0n ? ' (बचत)' : ''}${parts.length ? `: ${parts.join(', ')}` : ''}।`
        : `This exchange costs you ${s.rs(CT)}${CT.q.n < 0n ? ' less than the rate' : ' over the rate'}${parts.length ? `: ${parts.join(', ')}` : ''}.`
    } })
  } else {
    out.push({ id: 'cost_unavailable', t: (l) => (l === 'hi' ? `कुल ख़र्च निकाला नहीं जा सकता: ${reasons(C.total, l)}।` : `The total cost cannot be worked out: ${reasons(C.total, l)}.`) })
  }

  for (const a of b.adjustments) out.push(adjLine(a))
  return out
}

const IDENT: Record<Adjustment['identity'], { en: string; hi: string }> = {
  billTotal: { en: 'bill total', hi: 'कुल बिल' },
  credit: { en: 'old-gold total', hi: 'पुराने सोने की राशि' },
  cash: { en: 'cash amount', hi: 'नकद राशि' },
}

function adjLine(a: Adjustment): { id: TemplateId; t: Tpl } {
  const what = (l: Lang) => IDENT[a.identity][l]
  if (a.verdict === 'cannot_check') return { id: 'shop_cannot_check', t: (l, s) => (l === 'hi' ? `दुकान का ${what(l)} ${s.n(a.shop, 'rupees')} जाँचा नहीं जा सकता।` : `The shop's ${what(l)} of ${s.n(a.shop, 'rupees')} cannot be checked.`) }
  if (a.verdict === 'match') return { id: 'shop_match', t: (l, s) => (l === 'hi' ? `दुकान का ${what(l)} ${s.n(a.shop, 'rupees')} हिसाब से पूरा मेल खाता है।` : `The shop's ${what(l)} of ${s.n(a.shop, 'rupees')} matches exactly.`) }
  if (a.verdict === 'rounding') return { id: 'shop_rounding', t: (l, s) => (l === 'hi' ? `दुकान का ${what(l)} ${s.n(a.shop, 'rupees')} है; फ़र्क़ केवल पैसों का (राउंडिंग) है।` : `The shop's ${what(l)} of ${s.n(a.shop, 'rupees')} differs only by paise (rounding).`) }
  const more = a.diff.status === 'ok' && a.diff.q.n > 0n
  return { id: 'shop_differs', t: (l, s) => (l === 'hi'
    ? `दुकान का ${what(l)} ${s.n(a.shop, 'rupees')} है, जो हिसाब से ${s.rs(a.diff)} ${more ? 'ज़्यादा' : 'कम'} है।`
    : `The shop's ${what(l)} of ${s.n(a.shop, 'rupees')} is ${s.rs(a.diff)} ${more ? 'more' : 'less'} than the calculation.`) }
}

// ---------- questions to ask the shop ----------

function questions(c: Ctx): { id: QuestionId; t: Tpl }[] {
  const { b } = c
  const nm = (id: string, l: Lang) => c.name.get(id)?.[l] ?? id
  const qs: { id: QuestionId; t: Tpl }[] = []
  const allMoney = [b.rate, b.gst, ...b.old.flatMap((o) => [o.credit, o.fineValue]), ...b.new.flatMap((n) => [n.goldValue, n.making])]
  const has = (r: Reason) => allMoney.some((m) => m.status === 'unavailable' && m.reasons.includes(r))

  const differs = b.adjustments.find((a) => a.verdict === 'differs')
  if (differs) qs.push({ id: 'q_shop_differs', t: (l) => (l === 'hi' ? `दुकान से पूछें: आपका ${IDENT[differs.identity].hi} हिसाब से अलग क्यों है? लिखकर दिखाइए।` : `Ask the shop: why is your ${IDENT[differs.identity].en} different from the calculation? Please show it in writing.`) })
  if (has('conflicting_purity')) qs.push({ id: 'q_purity_conflict', t: (l) => (l === 'hi' ? 'दुकान से पूछें: शुद्धता के दो रिकॉर्ड अलग हैं। किसकी जाँच से सही शुद्धता पता चलेगी?' : 'Ask the shop: the purity records disagree. Which test will settle the real purity?') })
  if (has('gst_amount_unknown')) qs.push({ id: 'q_gst_amount', t: (l) => (l === 'hi' ? 'दुकान से पूछें: बिल में जीएसटी कितना है? राशि अलग से लिखिए।' : 'Ask the shop: how much of the bill is GST? Please write the amount separately.') })
  if (has('rate_includes_gst')) qs.push({ id: 'q_rate_ex_gst', t: (l) => (l === 'hi' ? 'दुकान से पूछें: जीएसटी के बिना आज का भाव क्या है?' : "Ask the shop: what is today's rate without GST?") })
  if (has('net_weight_missing')) qs.push({ id: 'q_net_weight', t: (l) => (l === 'hi' ? 'दुकान से पूछें: शुद्ध वज़न कितना है? तराज़ू पर दिखाइए।' : 'Ask the shop: what is the net weight? Please show it on the scale.') })
  if (has('no_purity_evidence')) qs.push({ id: 'q_purity_proof', t: (l) => (l === 'hi' ? 'दुकान से पूछें: इस गहने की शुद्धता का प्रमाण (हॉलमार्क या HUID) दिखाइए।' : 'Ask the shop: please show proof of purity (hallmark or HUID) for this piece.') })
  if (has('unsupported_piece')) qs.push({ id: 'q_non_gold', t: (l) => (l === 'hi' ? 'दुकान से पूछें: नग या भराव हटाकर सोने का शुद्ध वज़न कितना है? लिखकर दीजिए।' : 'Ask the shop: without stones or filling, what is the gold weight? Please give it in writing.') })

  const shopOnly = [...b.old.flatMap((o) => o.pieceIds.map((id, i) => [id, o.purity[i]!] as const)), ...b.new.map((n) => [n.pieceId, n.purity] as const)]
    .find(([, p]) => p.status === 'ok' && p.sources.every((k) => k === 'shop_declared'))
  if (shopOnly) qs.push({ id: 'q_huid', t: (l) => (l === 'hi' ? `दुकान से पूछें: ${nm(shopOnly[0], l)} का HUID या हॉलमार्क रिकॉर्ड दिखाइए।` : `Ask the shop: please show the HUID or hallmark record for ${nm(shopOnly[0], l)}.`) })

  const implied = b.old.find((o) => o.deductionKind === 'implied' && o.deduction.status === 'ok' && o.deduction.q.n > 0n)
  if (implied) qs.push({ id: 'q_implied_deduction', t: (l, s) => (l === 'hi' ? `दुकान से पूछें: पेशकश भाव से ${s.rs(implied.deduction)} कम है। आपने कौन-सी शुद्धता मानी?` : `Ask the shop: the offer is ${s.rs(implied.deduction)} below the rate. What purity did you assume?`) })

  const stated = b.old.find((o) => o.deductionKind === 'stated' && o.deduction.status === 'ok' && o.deduction.q.n > 0n)
  if (stated) qs.push({ id: 'q_deduction_why', t: (l, s) => (l === 'hi' ? `दुकान से पूछें: ${s.n(stated.deductionPct!, 'pct')} कटौती क्यों? क्या यह बिल पर लिखी होगी?` : `Ask the shop: why the ${s.n(stated.deductionPct!, 'pct')} deduction? Will it be written on the bill?`) })

  return qs.slice(0, 3)
}

// ---------- notices ----------

const NOTICE: Record<Breakdown['notices'][number], { en: string; hi: string }> = {
  synthetic_rate: { en: 'This uses a sample rate, not today’s market rate.', hi: 'यह नमूना भाव है, आज का बाज़ार भाव नहीं।' },
  simulated_evidence: { en: 'Some purity records are simulated for the demo.', hi: 'कुछ शुद्धता रिकॉर्ड डेमो के लिए बनाए गए हैं।' },
  unsupported_pieces: { en: 'Kasauti checks plain gold only. Pieces with stones, lac or filling are not calculated.', hi: 'कसौटी केवल सादे सोने की जाँच करती है। नग, लाख या भराव वाले गहनों का हिसाब नहीं होता।' },
  purity_from_shop_only: { en: 'Purity is as the shop says; no independent record.', hi: 'शुद्धता केवल दुकान के कहने पर है; कोई अलग रिकॉर्ड नहीं।' },
  conflicting_purity: { en: 'Two purity records disagree; values that depend on them are not shown.', hi: 'शुद्धता के दो रिकॉर्ड अलग हैं; उन पर निर्भर राशियाँ नहीं दिखाई गईं।' },
}

// ---------- entry point ----------

export function explain(b: Breakdown, doc: ExchangeDoc, lang: Lang): Explanation {
  const ctx: Ctx = { b, doc, name: names(doc) }
  const render = <I>(xs: { id: I; t: Tpl }[]) => xs.map((x) => ({ id: x.id, text: x.t(lang, sayer(lang, 'text')), speech: x.t(lang, sayer(lang, 'speech')) }))
  return {
    lines: render(lines(ctx)),
    questions: render(questions(ctx)),
    notices: b.notices.map((n) => NOTICE[n][lang]),
  }
}
