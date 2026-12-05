/**
 * The list of "material" fields: every value that changes money and must be
 * confirmed by a person before the quote can be accepted.
 *
 * Each field has a stable key. The same keys are proposed to C as the names the
 * voice extraction maps its drafts onto (see README "Field keys").
 */
import type { ExchangeDoc, Piece } from './types'

export type FieldUnit = 'grams' | 'rupees' | 'ppt' | 'pct' | 'none'

export interface MaterialField {
  key: string
  /** Canonical string the confirmation is compared against. */
  value: string
  /** Decimal to show and read back in words, or null for non-numeric fields. */
  number: string | null
  unit: FieldUnit
  label: { en: string; hi: string }
  /** Extra text shown after the value (e.g. "per 10 g"). */
  note?: { en: string; hi: string }
  pieceId?: string
}

const EVIDENCE_LABEL: Record<string, { en: string; hi: string }> = {
  shop_declared: { en: 'shop says', hi: 'दुकान के अनुसार' },
  huid_record: { en: 'HUID record', hi: 'HUID रिकॉर्ड' },
  old_hallmark: { en: 'old hallmark', hi: 'पुराना हॉलमार्क' },
  invoice: { en: 'old invoice', hi: 'पुराना बिल' },
  lab_report: { en: 'lab report', hi: 'लैब रिपोर्ट' },
  family_statement: { en: 'family says', hi: 'परिवार के अनुसार' },
}

const SIDE = { old: { en: 'Old', hi: 'पुराना' }, new: { en: 'New', hi: 'नया' } }

const NON_GOLD: Record<Piece['nonGold'], { en: string; hi: string }> = {
  none: { en: 'Plain gold only', hi: 'केवल सादा सोना' },
  stones: { en: 'Has stones', hi: 'नग लगे हैं' },
  lac: { en: 'Has lac', hi: 'लाख भरी है' },
  filled: { en: 'Filled / hollow with filling', hi: 'अंदर भराव है' },
  other: { en: 'Other non-gold parts', hi: 'अन्य गैर-सोना भाग' },
}

function pieceName(p: Piece, index: number) {
  const n = index + 1
  return {
    en: `${SIDE[p.side].en} piece ${n}${p.description ? ` (${p.description})` : ''}`,
    hi: `${SIDE[p.side].hi} गहना ${n}${p.description ? ` (${p.description})` : ''}`,
  }
}

export function materialFields(doc: ExchangeDoc): MaterialField[] {
  const out: MaterialField[] = []
  const r = doc.rate
  if (r) {
    // Everything shown for the rate is part of the confirmed value, so changing any of it
    // (price, per-grams, purity basis, GST included or not, source, sample flag) needs a fresh confirmation.
    const gst = r.taxIncluded ? { en: 'includes GST', hi: 'जीएसटी सहित' } : { en: 'excludes GST', hi: 'जीएसटी अलग' }
    out.push({
      key: 'rate.price',
      value: `${r.price}/${r.weightBasisGrams}g@${r.finenessBasisPpt}|tax:${r.taxIncluded ? 'incl' : 'excl'}|src:${r.source}|synthetic:${r.synthetic}`,
      number: r.price,
      unit: 'rupees',
      label: { en: 'Gold rate', hi: 'सोने का भाव' },
      note: {
        en: `per ${r.weightBasisGrams} g of ${r.finenessBasisPpt} purity · ${gst.en} · source: ${r.source}${r.synthetic ? ' · sample rate' : ''}`,
        hi: `प्रति ${r.weightBasisGrams} ग्राम, शुद्धता ${r.finenessBasisPpt} · ${gst.hi} · स्रोत: ${r.source}${r.synthetic ? ' · नमूना भाव' : ''}`,
      },
    })
  }

  const counters = { old: 0, new: 0 }
  const names = new Map<string, { en: string; hi: string }>()
  for (const p of doc.pieces) {
    const name = pieceName(p, counters[p.side]++)
    names.set(p.id, name)
    out.push({ key: `piece.${p.id}.grossWeight`, value: p.grossWeight.value, number: p.grossWeight.value, unit: 'grams', label: { en: `${name.en}: gross weight`, hi: `${name.hi}: कुल वज़न` }, pieceId: p.id })
    if (p.netWeight) {
      out.push({ key: `piece.${p.id}.netWeight`, value: p.netWeight.value, number: p.netWeight.value, unit: 'grams', label: { en: `${name.en}: net weight`, hi: `${name.hi}: शुद्ध वज़न` }, pieceId: p.id })
    }
    out.push({ key: `piece.${p.id}.nonGold`, value: p.nonGold, number: null, unit: 'none', label: { en: `${name.en}: what it is made of`, hi: `${name.hi}: किस चीज़ का बना है` }, note: NON_GOLD[p.nonGold], pieceId: p.id })
    p.evidence.forEach((e, i) => {
      if (e.finenessPpt === null) return
      out.push({
        key: `piece.${p.id}.evidence.${e.id}.fineness`,
        value: `${e.finenessPpt}|${e.kind}`,
        number: e.finenessPpt,
        unit: 'ppt',
        label: { en: `${name.en}: purity${i ? ` (record ${i + 1})` : ''}`, hi: `${name.hi}: शुद्धता${i ? ` (रिकॉर्ड ${i + 1})` : ''}` },
        note: { en: `source: ${EVIDENCE_LABEL[e.kind]?.en ?? e.kind}`, hi: `स्रोत: ${EVIDENCE_LABEL[e.kind]?.hi ?? e.kind}` },
        pieceId: p.id,
      })
    })
  }

  const v = doc.versions[doc.versions.length - 1]
  if (!v) return out

  v.oldGold.forEach((q, i) => {
    if (q.kind === 'fineness_deduction') {
      out.push({ key: `quote.old.${q.pieceId}.deductionPct`, value: `${q.deductionPct}|${q.deductionBase}`, number: q.deductionPct, unit: 'pct', label: { en: `${names.get(q.pieceId)?.en ?? 'Old gold'}: deduction`, hi: `${names.get(q.pieceId)?.hi ?? 'पुराना सोना'}: कटौती` }, note: { en: `of ${q.deductionBase}`, hi: q.deductionBase === 'value' ? 'मूल्य पर' : 'वज़न पर' }, pieceId: q.pieceId })
    } else if (q.kind === 'rate_per_gram') {
      out.push({ key: `quote.old.${q.pieceId}.rupeesPerGram`, value: `${q.rupeesPerGram}|${q.appliesTo}`, number: q.rupeesPerGram, unit: 'rupees', label: { en: `${names.get(q.pieceId)?.en ?? 'Old gold'}: rate per gram`, hi: `${names.get(q.pieceId)?.hi ?? 'पुराना सोना'}: प्रति ग्राम भाव` }, note: { en: `on ${q.appliesTo} weight`, hi: q.appliesTo === 'gross' ? 'कुल वज़न पर' : 'शुद्ध वज़न पर' }, pieceId: q.pieceId })
    } else {
      out.push({ key: `quote.old.lump.${i}`, value: `${q.rupees}|${[...q.pieceIds].sort().join(',')}`, number: q.rupees, unit: 'rupees', label: { en: 'Old gold: one total credit', hi: 'पुराना सोना: कुल एकमुश्त राशि' }, note: { en: `for ${q.pieceIds.length} piece(s)`, hi: `${q.pieceIds.length} गहनों के लिए` } })
    }
  })

  for (const q of v.newPieces) {
    const m = q.making
    const makingVal = m.kind === 'pct_of_gold' ? m.pct : m.rupees
    out.push({
      key: `quote.new.${q.pieceId}.making`,
      value: `${m.kind}:${makingVal}`,
      number: makingVal,
      unit: m.kind === 'pct_of_gold' ? 'pct' : 'rupees',
      label: { en: `${names.get(q.pieceId)?.en ?? 'New piece'}: making charge`, hi: `${names.get(q.pieceId)?.hi ?? 'नया गहना'}: बनवाई` },
      note: { en: m.kind === 'pct_of_gold' ? 'of gold value' : m.kind === 'per_gram' ? 'per gram' : 'total', hi: m.kind === 'pct_of_gold' ? 'सोने के मूल्य का' : m.kind === 'per_gram' ? 'प्रति ग्राम' : 'कुल' },
      pieceId: q.pieceId,
    })
    if (q.wastagePctOfWeight !== null) {
      out.push({ key: `quote.new.${q.pieceId}.wastagePct`, value: q.wastagePctOfWeight, number: q.wastagePctOfWeight, unit: 'pct', label: { en: `${names.get(q.pieceId)?.en ?? 'New piece'}: wastage`, hi: `${names.get(q.pieceId)?.hi ?? 'नया गहना'}: छीजत` }, note: { en: 'of weight', hi: 'वज़न का' }, pieceId: q.pieceId })
    }
    if (q.goldRupeesPerGram !== null) {
      out.push({ key: `quote.new.${q.pieceId}.goldRate`, value: q.goldRupeesPerGram, number: q.goldRupeesPerGram, unit: 'rupees', label: { en: `${names.get(q.pieceId)?.en ?? 'New piece'}: gold rate per gram`, hi: `${names.get(q.pieceId)?.hi ?? 'नया गहना'}: प्रति ग्राम सोने का भाव` }, pieceId: q.pieceId })
    }
  }

  const gst = v.gst
  out.push(
    gst.kind === 'pct'
      ? { key: 'quote.gst', value: `pct:${gst.pct}`, number: gst.pct, unit: 'pct', label: { en: 'GST', hi: 'जीएसटी' }, note: { en: 'on gold + making', hi: 'सोना + बनवाई पर' } }
      : gst.kind === 'billed_amount'
        ? { key: 'quote.gst', value: `amount:${gst.rupees}`, number: gst.rupees, unit: 'rupees', label: { en: 'GST', hi: 'जीएसटी' }, note: { en: 'amount on bill', hi: 'बिल पर राशि' } }
        : { key: 'quote.gst', value: 'included_unknown', number: null, unit: 'none', label: { en: 'GST', hi: 'जीएसटी' }, note: { en: 'Included, amount not known', hi: 'शामिल है, राशि पता नहीं' } },
  )

  v.otherCharges.forEach((c, i) => {
    out.push({ key: `quote.other.${i}`, value: `${c.label}|${c.rupees}`, number: c.rupees, unit: 'rupees', label: { en: `Other charge: ${c.label}`, hi: `अन्य शुल्क: ${c.label}` } })
  })

  const sq = v.shopQuoted
  const shop = [
    ['billTotal', 'Shop says: bill total', 'दुकान के अनुसार: कुल बिल'],
    ['credit', 'Shop says: old-gold credit', 'दुकान के अनुसार: पुराने सोने की राशि'],
    ['cash', 'Shop says: cash to pay', 'दुकान के अनुसार: देने की नकद राशि'],
  ] as const
  for (const [k, en, hi] of shop) {
    const val = sq[k]
    if (val !== undefined) out.push({ key: `quote.shop.${k}`, value: val, number: val, unit: 'rupees', label: { en, hi } })
  }
  return out
}

export type ConfirmState = 'confirmed' | 'unconfirmed'

export function confirmationState(doc: ExchangeDoc): { fields: (MaterialField & { state: ConfirmState })[]; all: boolean; count: number } {
  const ok = new Map(doc.confirmations.map((c) => [c.key, c.value]))
  const fields = materialFields(doc).map((f) => ({ ...f, state: (ok.get(f.key) === f.value ? 'confirmed' : 'unconfirmed') as ConfirmState }))
  const count = fields.filter((f) => f.state === 'confirmed').length
  return { fields, all: fields.length > 0 && count === fields.length, count }
}

/** Minimum data before a breakdown makes sense: a rate, an old piece and a new piece. */
export function missingForBreakdown(doc: ExchangeDoc): { en: string; hi: string }[] {
  const miss: { en: string; hi: string }[] = []
  if (!doc.rate) miss.push({ en: 'gold rate', hi: 'सोने का भाव' })
  if (!doc.pieces.some((p) => p.side === 'old')) miss.push({ en: 'an old piece', hi: 'पुराना गहना' })
  if (!doc.pieces.some((p) => p.side === 'new')) miss.push({ en: 'a new piece', hi: 'नया गहना' })
  const v = doc.versions[doc.versions.length - 1]
  const quotedOld = new Set(v?.oldGold.flatMap((q) => (q.kind === 'lump_credit' ? q.pieceIds : [q.pieceId])) ?? [])
  if (doc.pieces.some((p) => p.side === 'old' && !quotedOld.has(p.id))) miss.push({ en: 'the shop\'s old-gold terms', hi: 'पुराने सोने की दुकान की शर्तें' })
  const quotedNew = new Set(v?.newPieces.map((q) => q.pieceId) ?? [])
  if (doc.pieces.some((p) => p.side === 'new' && !quotedNew.has(p.id))) miss.push({ en: 'making charge for each new piece', hi: 'हर नए गहने की बनवाई' })
  return miss
}
