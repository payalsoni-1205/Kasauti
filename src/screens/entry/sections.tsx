import { useState } from 'react'
import { ulid } from 'ulid'
import { latestVersion, type Command, type ExchangeDoc, type Evidence, type NewPieceQuote, type OldGoldQuote, type Piece } from '../../store'
import { NumberField } from './NumberField'
import { FINENESS, GRAMS, PCT, readNumber, RUPEES, RUPEES_SIGNED, type Lang } from './numbers'
import type { SendResult } from './useExchange'

type Send = (cmd: Command) => Promise<SendResult>
const tr = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)

function SaveRow({ lang, busy, error, onSave, label }: { lang: Lang; busy: boolean; error: string | null; onSave: () => void; label?: string }) {
  return (
    <div className="save-row">
      {error && <p className="error">{error}</p>}
      <button type="button" className="primary" disabled={busy} onClick={onSave}>
        {busy ? tr(lang, 'Saving…', 'सहेज रहे हैं…') : (label ?? tr(lang, 'Save', 'सहेजें'))}
      </button>
    </div>
  )
}

const FIX_FIELDS = (lang: Lang) => tr(lang, 'Fix the fields marked in red first.', 'पहले लाल निशान वाले खाने ठीक करें।')

// ---------------------------------------------------------------- Rate

export function RateSection({ doc, send, busy, lang }: { doc: ExchangeDoc; send: Send; busy: boolean; lang: Lang }) {
  const r = doc.rate
  const [price, setPrice] = useState(r?.price ?? '')
  const [per, setPer] = useState(r?.weightBasisGrams ?? '10')
  const [basis, setBasis] = useState(r?.finenessBasisPpt ?? '999')
  const [taxIncluded, setTaxIncluded] = useState(r?.taxIncluded ?? false)
  const [source, setSource] = useState(r?.source ?? '')
  const [synthetic, setSynthetic] = useState(r?.synthetic ?? false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const p = readNumber(price, RUPEES)
    if (!p.ok || p.value === null) return setError(FIX_FIELDS(lang))
    const res = await send({
      type: 'setRate',
      rate: { price: p.value, weightBasisGrams: per, finenessBasisPpt: basis, taxIncluded, source: source.trim() || 'not stated', observedAt: new Date().toISOString(), synthetic },
    })
    setError(res.ok ? null : res.message)
  }

  return (
    <section className="card">
      <h3>{tr(lang, 'Gold rate', 'सोने का भाव')}</h3>
      <NumberField label={tr(lang, 'Rate (₹)', 'भाव (₹)')} raw={price} onRaw={setPrice} opts={RUPEES} unit="rupees" lang={lang} testId="rate-price" />
      <div className="row2">
        <label className="field">
          {tr(lang, 'For', 'कितने वज़न का')}
          <select value={per} onChange={(e) => setPer(e.target.value)} data-testid="rate-per">
            <option value="1">1 g</option>
            <option value="10">10 g</option>
          </select>
        </label>
        <label className="field">
          {tr(lang, 'Of purity', 'शुद्धता')}
          <select value={basis} onChange={(e) => setBasis(e.target.value)} data-testid="rate-basis">
            <option value="999">999 (24K)</option>
            <option value="995">995</option>
            <option value="1000">1000 (pure)</option>
            <option value="916">916 (22K)</option>
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={taxIncluded} onChange={(e) => setTaxIncluded(e.target.checked)} /> {tr(lang, 'Rate includes GST', 'भाव में जीएसटी शामिल है')}
      </label>
      <label className="field">
        {tr(lang, 'Where is this rate from?', 'यह भाव कहाँ से है?')}
        <input value={source} onChange={(e) => setSource(e.target.value)} placeholder={tr(lang, 'e.g. shop board, IBJA, newspaper', 'जैसे दुकान का बोर्ड, अख़बार')} />
      </label>
      <label className="check">
        <input type="checkbox" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} /> {tr(lang, 'Sample rate (not today’s real rate)', 'नमूना भाव (आज का असली भाव नहीं)')}
      </label>
      <SaveRow lang={lang} busy={busy} error={error} onSave={() => void save()} />
    </section>
  )
}

// ---------------------------------------------------------------- Pieces

const NON_GOLD_OPTIONS: { v: Piece['nonGold']; en: string; hi: string }[] = [
  { v: 'none', en: 'Plain gold only', hi: 'केवल सादा सोना' },
  { v: 'stones', en: 'Has stones', hi: 'नग लगे हैं' },
  { v: 'lac', en: 'Has lac', hi: 'लाख भरी है' },
  { v: 'filled', en: 'Filled inside', hi: 'अंदर भराव है' },
  { v: 'other', en: 'Other non-gold parts', hi: 'अन्य गैर-सोना भाग' },
]

const EVIDENCE_OPTIONS: { v: Evidence['kind']; en: string; hi: string }[] = [
  { v: 'shop_declared', en: 'Shop says', hi: 'दुकान के अनुसार' },
  { v: 'huid_record', en: 'HUID record', hi: 'HUID रिकॉर्ड' },
  { v: 'old_hallmark', en: 'Old hallmark', hi: 'पुराना हॉलमार्क' },
  { v: 'invoice', en: 'Old invoice', hi: 'पुराना बिल' },
  { v: 'lab_report', en: 'Lab report', hi: 'लैब रिपोर्ट' },
  { v: 'family_statement', en: 'Family says', hi: 'परिवार के अनुसार' },
]

function PieceForm({ side, initial, send, busy, lang, onDone }: { side: Piece['side']; initial?: Piece; send: Send; busy: boolean; lang: Lang; onDone: () => void }) {
  const ev0 = initial?.evidence[0]
  const [description, setDescription] = useState(initial?.description ?? '')
  const [gross, setGross] = useState(initial?.grossWeight.value ?? '')
  const [net, setNet] = useState(initial?.netWeight?.value ?? '')
  const [nonGold, setNonGold] = useState<Piece['nonGold']>(initial?.nonGold ?? 'none')
  const [fineness, setFineness] = useState(ev0?.finenessPpt ?? '')
  const [evKind, setEvKind] = useState<Evidence['kind']>(ev0?.kind ?? 'shop_declared')
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const g = readNumber(gross, GRAMS)
    const n = readNumber(net, GRAMS, true)
    const f = readNumber(fineness, FINENESS, true)
    if (!g.ok || g.value === null || !n.ok || !f.ok) return setError(FIX_FIELDS(lang))
    const evidence: Evidence[] =
      f.value === null
        ? (initial?.evidence.slice(1) ?? [])
        : [
            { id: ev0?.id ?? ulid(), kind: evKind, finenessPpt: f.value, date: ev0?.date ?? null, method: ev0?.method ?? null, source: ev0?.source ?? (evKind === 'shop_declared' ? 'shop' : 'family'), simulated: false, enteredBy: 'operator' },
            ...(initial?.evidence.slice(1) ?? []),
          ]
    const piece: Piece = {
      id: initial?.id ?? ulid(),
      side,
      description: description.trim(),
      grossWeight: { value: g.value, unit: 'g' },
      netWeight: n.value === null ? null : { value: n.value, unit: 'g', basis: 'shop_stated' },
      nonGold,
      evidence,
    }
    const res = await send(initial ? { type: 'updatePiece', piece } : { type: 'addPiece', piece })
    if (res.ok) onDone()
    else setError(res.message)
  }

  return (
    <div className="piece-form" data-testid={`piece-form-${side}`}>
      <label className="field">
        {tr(lang, 'What is it?', 'क्या गहना है?')}
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr(lang, 'e.g. bangles', 'जैसे कंगन')} data-testid="piece-desc" />
      </label>
      <NumberField label={tr(lang, 'Gross weight (g)', 'कुल वज़न (ग्राम)')} raw={gross} onRaw={setGross} opts={GRAMS} unit="grams" lang={lang} testId="piece-gross" />
      <NumberField label={tr(lang, 'Net weight if the shop states it (g)', 'शुद्ध वज़न, अगर दुकान बताए (ग्राम)')} raw={net} onRaw={setNet} opts={GRAMS} unit="grams" lang={lang} optional testId="piece-net" />
      <label className="field">
        {tr(lang, 'Made of', 'किस चीज़ का')}
        <select value={nonGold} onChange={(e) => setNonGold(e.target.value as Piece['nonGold'])} data-testid="piece-nongold">
          {NON_GOLD_OPTIONS.map((o) => (
            <option key={o.v} value={o.v}>
              {lang === 'hi' ? o.hi : o.en}
            </option>
          ))}
        </select>
      </label>
      {nonGold !== 'none' && <p className="warn">{tr(lang, 'Pieces with non-gold parts cannot be valued here; they will be shown as not supported.', 'गैर-सोना भाग वाले गहनों का हिसाब यहाँ नहीं होगा; वे अलग दिखाए जाएँगे।')}</p>}
      <NumberField label={tr(lang, 'Purity (fineness, e.g. 916)', 'शुद्धता (जैसे 916)')} raw={fineness} onRaw={setFineness} opts={FINENESS} unit="ppt" lang={lang} optional testId="piece-fineness" />
      <label className="field">
        {tr(lang, 'Who says this purity?', 'यह शुद्धता किसने बताई?')}
        <select value={evKind} onChange={(e) => setEvKind(e.target.value as Evidence['kind'])} data-testid="piece-evkind">
          {EVIDENCE_OPTIONS.map((o) => (
            <option key={o.v} value={o.v}>
              {lang === 'hi' ? o.hi : o.en}
            </option>
          ))}
        </select>
      </label>
      <div className="save-row">
        {error && <p className="error">{error}</p>}
        <button type="button" className="link" onClick={onDone}>
          {tr(lang, 'Cancel', 'रद्द करें')}
        </button>
        <button type="button" className="primary" disabled={busy} onClick={() => void save()} data-testid="piece-save">
          {tr(lang, 'Save piece', 'गहना सहेजें')}
        </button>
      </div>
    </div>
  )
}

export function PiecesSection({ doc, send, busy, lang }: { doc: ExchangeDoc; send: Send; busy: boolean; lang: Lang }) {
  const [editing, setEditing] = useState<{ side: Piece['side']; id?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function remove(p: Piece) {
    if (!window.confirm(tr(lang, 'Remove this piece?', 'यह गहना हटाएँ?'))) return
    const r = await send({ type: 'removePiece', pieceId: p.id })
    setError(r.ok ? null : tr(lang, 'Remove it from the shop terms first (Terms step).', 'पहले शर्तों (अगला चरण) से हटाएँ।'))
  }

  return (
    <>
      {(['old', 'new'] as const).map((side) => (
        <section className="card" key={side}>
          <h3>{side === 'old' ? tr(lang, 'Old gold you give', 'पुराना सोना जो आप देंगे') : tr(lang, 'New jewellery you buy', 'नया गहना जो आप लेंगे')}</h3>
          <ul className="list">
            {doc.pieces
              .filter((p) => p.side === side)
              .map((p) =>
                editing?.id === p.id ? (
                  <li key={p.id}>
                    <PieceForm side={side} initial={p} send={send} busy={busy} lang={lang} onDone={() => setEditing(null)} />
                  </li>
                ) : (
                  <li key={p.id} className="piece" data-testid="piece-row">
                    <span>
                      <strong>{p.description || tr(lang, 'Piece', 'गहना')}</strong> · {p.grossWeight.value} g
                      {p.evidence[0]?.finenessPpt ? ` · ${p.evidence[0].finenessPpt}` : ''}
                      {p.nonGold !== 'none' && <span className="warn"> · {tr(lang, 'not plain gold', 'सादा सोना नहीं')}</span>}
                    </span>
                    <span>
                      <button type="button" className="link" onClick={() => setEditing({ side, id: p.id })}>
                        {tr(lang, 'Edit', 'बदलें')}
                      </button>
                      <button type="button" className="link danger-link" onClick={() => void remove(p)}>
                        {tr(lang, 'Remove', 'हटाएँ')}
                      </button>
                    </span>
                  </li>
                ),
              )}
          </ul>
          {editing?.side === side && !editing.id ? (
            <PieceForm side={side} send={send} busy={busy} lang={lang} onDone={() => setEditing(null)} />
          ) : (
            <button type="button" className="secondary" onClick={() => setEditing({ side })} data-testid={`add-${side}`}>
              + {side === 'old' ? tr(lang, 'Add old piece', 'पुराना गहना जोड़ें') : tr(lang, 'Add new piece', 'नया गहना जोड़ें')}
            </button>
          )}
        </section>
      ))}
      {error && <p className="error">{error}</p>}
    </>
  )
}

// ---------------------------------------------------------------- Terms

type OldMode = 'deduction_value' | 'deduction_weight' | 'rate_gross' | 'rate_net' | 'lump'

function currentOldMode(q: OldGoldQuote | undefined): { mode: OldMode; raw: string } {
  if (!q) return { mode: 'deduction_value', raw: '' }
  if (q.kind === 'fineness_deduction') return { mode: q.deductionBase === 'value' ? 'deduction_value' : 'deduction_weight', raw: q.deductionPct }
  if (q.kind === 'rate_per_gram') return { mode: q.appliesTo === 'gross' ? 'rate_gross' : 'rate_net', raw: q.rupeesPerGram }
  return { mode: 'lump', raw: q.rupees }
}

export function TermsSection({ doc, send, busy, lang }: { doc: ExchangeDoc; send: Send; busy: boolean; lang: Lang }) {
  const v = latestVersion(doc)!
  const oldPieces = doc.pieces.filter((p) => p.side === 'old')
  const newPieces = doc.pieces.filter((p) => p.side === 'new')

  // Old gold: one set of terms for all old pieces (the common case at a counter).
  const init = currentOldMode(v.oldGold[0])
  const [oldMode, setOldMode] = useState<OldMode>(init.mode)
  const [oldRaw, setOldRaw] = useState(init.raw)
  const mixed = new Set(v.oldGold.map((q) => JSON.stringify({ ...q, pieceId: undefined, pieceIds: undefined }))).size > 1

  // New pieces: making, wastage, own gold rate.
  const [newRaw, setNewRaw] = useState<Record<string, { kind: NewPieceQuote['making']['kind']; making: string; wastage: string; rate: string }>>(() =>
    Object.fromEntries(
      newPieces.map((p) => {
        const q = v.newPieces.find((x) => x.pieceId === p.id)
        const m = q?.making
        return [p.id, { kind: m?.kind ?? 'pct_of_gold', making: m ? (m.kind === 'pct_of_gold' ? m.pct : m.rupees) : '', wastage: q?.wastagePctOfWeight ?? '', rate: q?.goldRupeesPerGram ?? '' }]
      }),
    ),
  )

  const [gstKind, setGstKind] = useState(v.gst.kind)
  const [gstRaw, setGstRaw] = useState(v.gst.kind === 'pct' ? v.gst.pct : v.gst.kind === 'billed_amount' ? v.gst.rupees : '3')
  const [others, setOthers] = useState(v.otherCharges.map((c) => ({ label: c.label, raw: c.rupees })))
  const [bill, setBill] = useState(v.shopQuoted.billTotal ?? '')
  const [credit, setCredit] = useState(v.shopQuoted.credit ?? '')
  const [cash, setCash] = useState(v.shopQuoted.cash ?? '')
  const [error, setError] = useState<string | null>(null)

  async function save() {
    // Old-gold terms
    let oldGold: OldGoldQuote[] = []
    if (oldPieces.length) {
      const isPct = oldMode.startsWith('deduction')
      const x = readNumber(oldRaw, isPct ? PCT : RUPEES)
      if (!x.ok || x.value === null) return setError(FIX_FIELDS(lang))
      const val = x.value
      oldGold =
        oldMode === 'lump'
          ? [{ kind: 'lump_credit', pieceIds: oldPieces.map((p) => p.id), rupees: val }]
          : oldPieces.map((p): OldGoldQuote =>
              isPct
                ? { kind: 'fineness_deduction', pieceId: p.id, deductionPct: val, deductionBase: oldMode === 'deduction_value' ? 'value' : 'weight' }
                : { kind: 'rate_per_gram', pieceId: p.id, rupeesPerGram: val, appliesTo: oldMode === 'rate_gross' ? 'gross' : 'net' },
            )
    }

    // New-piece terms
    const nq: NewPieceQuote[] = []
    for (const p of newPieces) {
      const f = newRaw[p.id] ?? { kind: 'pct_of_gold', making: '', wastage: '', rate: '' }
      const m = readNumber(f.making, f.kind === 'pct_of_gold' ? PCT : RUPEES)
      const w = readNumber(f.wastage, PCT, true)
      const r = readNumber(f.rate, RUPEES, true)
      if (!m.ok || m.value === null || !w.ok || !r.ok) return setError(FIX_FIELDS(lang))
      nq.push({
        pieceId: p.id,
        goldRupeesPerGram: r.value,
        making: f.kind === 'pct_of_gold' ? { kind: 'pct_of_gold', pct: m.value } : { kind: f.kind, rupees: m.value },
        wastagePctOfWeight: w.value,
      })
    }

    // GST, other charges, shop's totals
    let gst: (typeof v)['gst'] = { kind: 'included_unknown' }
    if (gstKind !== 'included_unknown') {
      const g = readNumber(gstRaw, gstKind === 'pct' ? PCT : RUPEES)
      if (!g.ok || g.value === null) return setError(FIX_FIELDS(lang))
      gst = gstKind === 'pct' ? { kind: 'pct', pct: g.value, base: 'gold_plus_making' } : { kind: 'billed_amount', rupees: g.value }
    }
    const otherCharges = []
    for (const o of others) {
      const a = readNumber(o.raw, RUPEES_SIGNED)
      if (!a.ok || a.value === null || !o.label.trim()) return setError(FIX_FIELDS(lang))
      otherCharges.push({ label: o.label.trim(), rupees: a.value })
    }
    const b = readNumber(bill, RUPEES, true)
    const c = readNumber(credit, RUPEES, true)
    const k = readNumber(cash, RUPEES_SIGNED, true)
    if (!b.ok || !c.ok || !k.ok) return setError(FIX_FIELDS(lang))
    const shopQuoted: (typeof v)['shopQuoted'] = {}
    if (b.value !== null) shopQuoted.billTotal = b.value
    if (c.value !== null) shopQuoted.credit = c.value
    if (k.value !== null) shopQuoted.cash = k.value
    if (v.shopQuoted.roundingNote !== undefined) shopQuoted.roundingNote = v.shopQuoted.roundingNote

    const res = await send({ type: 'editQuote', n: v.n, patch: { oldGold, newPieces: nq, gst, otherCharges, shopQuoted } })
    setError(res.ok ? null : res.message)
  }

  const isPct = oldMode.startsWith('deduction')
  return (
    <>
      <section className="card">
        <h3>{tr(lang, 'How the shop values your old gold', 'दुकान पुराने सोने का मूल्य कैसे लगा रही है')}</h3>
        {oldPieces.length === 0 ? (
          <p className="muted">{tr(lang, 'Add an old piece first.', 'पहले पुराना गहना जोड़ें।')}</p>
        ) : (
          <>
            {mixed && <p className="warn">{tr(lang, 'Pieces currently have different terms; saving applies one set to all.', 'अभी गहनों की शर्तें अलग हैं; सहेजने पर सभी पर एक ही लगेगी।')}</p>}
            <label className="field">
              {tr(lang, 'The shop quoted', 'दुकान ने बताया')}
              <select value={oldMode} onChange={(e) => setOldMode(e.target.value as OldMode)} data-testid="old-mode">
                <option value="deduction_value">{tr(lang, 'Purity, minus a % deduction (on value)', 'शुद्धता, फिर % कटौती (मूल्य पर)')}</option>
                <option value="deduction_weight">{tr(lang, 'Purity, minus a % deduction (on weight)', 'शुद्धता, फिर % कटौती (वज़न पर)')}</option>
                <option value="rate_gross">{tr(lang, '₹ per gram on gross weight', 'कुल वज़न पर ₹ प्रति ग्राम')}</option>
                <option value="rate_net">{tr(lang, '₹ per gram on net weight', 'शुद्ध वज़न पर ₹ प्रति ग्राम')}</option>
                <option value="lump">{tr(lang, 'One total amount for all old pieces', 'सभी पुराने गहनों की एक कुल राशि')}</option>
              </select>
            </label>
            <NumberField
              label={isPct ? tr(lang, 'Deduction %', 'कटौती %') : oldMode === 'lump' ? tr(lang, 'Total credit (₹)', 'कुल राशि (₹)') : tr(lang, '₹ per gram', '₹ प्रति ग्राम')}
              raw={oldRaw}
              onRaw={setOldRaw}
              opts={isPct ? PCT : RUPEES}
              unit={isPct ? 'pct' : 'rupees'}
              lang={lang}
              testId="old-value"
            />
          </>
        )}
      </section>

      <section className="card">
        <h3>{tr(lang, 'New jewellery charges', 'नए गहने के शुल्क')}</h3>
        {newPieces.length === 0 && <p className="muted">{tr(lang, 'Add a new piece first.', 'पहले नया गहना जोड़ें।')}</p>}
        {newPieces.map((p) => {
          const f = newRaw[p.id] ?? { kind: 'pct_of_gold' as const, making: '', wastage: '', rate: '' }
          const set = (patch: Partial<typeof f>) => setNewRaw((all) => ({ ...all, [p.id]: { ...f, ...patch } }))
          return (
            <div key={p.id} className="subcard" data-testid="new-terms">
              <h4>{p.description || tr(lang, 'New piece', 'नया गहना')} · {p.grossWeight.value} g</h4>
              <label className="field">
                {tr(lang, 'Making charge type', 'बनवाई का प्रकार')}
                <select value={f.kind} onChange={(e) => set({ kind: e.target.value as typeof f.kind })} data-testid="making-kind">
                  <option value="pct_of_gold">{tr(lang, '% of gold value', 'सोने के मूल्य का %')}</option>
                  <option value="per_gram">{tr(lang, '₹ per gram', '₹ प्रति ग्राम')}</option>
                  <option value="lump">{tr(lang, 'One amount (₹)', 'एक राशि (₹)')}</option>
                </select>
              </label>
              <NumberField label={tr(lang, 'Making charge', 'बनवाई')} raw={f.making} onRaw={(x) => set({ making: x })} opts={f.kind === 'pct_of_gold' ? PCT : RUPEES} unit={f.kind === 'pct_of_gold' ? 'pct' : 'rupees'} lang={lang} testId="making-value" />
              <NumberField label={tr(lang, 'Wastage % of weight', 'छीजत (वज़न का %)')} raw={f.wastage} onRaw={(x) => set({ wastage: x })} opts={PCT} unit="pct" lang={lang} optional testId="wastage" />
              <NumberField label={tr(lang, 'Gold rate per gram, if different from the rate above (₹)', 'प्रति ग्राम भाव, अगर ऊपर वाले से अलग हो (₹)')} raw={f.rate} onRaw={(x) => set({ rate: x })} opts={RUPEES} unit="rupees" lang={lang} optional testId="new-rate" />
            </div>
          )
        })}
      </section>

      <section className="card">
        <h3>{tr(lang, 'GST and other charges', 'जीएसटी और अन्य शुल्क')}</h3>
        <label className="field">
          GST
          <select value={gstKind} onChange={(e) => setGstKind(e.target.value as typeof gstKind)} data-testid="gst-kind">
            <option value="pct">{tr(lang, '% on gold + making', 'सोना + बनवाई पर %')}</option>
            <option value="billed_amount">{tr(lang, 'Amount written on bill (₹)', 'बिल पर लिखी राशि (₹)')}</option>
            <option value="included_unknown">{tr(lang, 'Included, amount not known', 'शामिल है, राशि पता नहीं')}</option>
          </select>
        </label>
        {gstKind !== 'included_unknown' && <NumberField label="GST" raw={gstRaw} onRaw={setGstRaw} opts={gstKind === 'pct' ? PCT : RUPEES} unit={gstKind === 'pct' ? 'pct' : 'rupees'} lang={lang} testId="gst-value" />}
        {others.map((o, i) => (
          <div key={i} className="subcard">
            <label className="field">
              {tr(lang, 'Charge name', 'शुल्क का नाम')}
              <input value={o.label} onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            </label>
            <NumberField label={tr(lang, 'Amount (₹, minus for a discount)', 'राशि (₹, छूट हो तो ऋण)')} raw={o.raw} onRaw={(raw) => setOthers(others.map((x, j) => (j === i ? { ...x, raw } : x)))} opts={RUPEES_SIGNED} unit="rupees" lang={lang} />
            <button type="button" className="link danger-link" onClick={() => setOthers(others.filter((_, j) => j !== i))}>
              {tr(lang, 'Remove charge', 'शुल्क हटाएँ')}
            </button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setOthers([...others, { label: '', raw: '' }])}>
          + {tr(lang, 'Add another charge (e.g. hallmark fee)', 'और शुल्क जोड़ें (जैसे हॉलमार्क फ़ीस)')}
        </button>
      </section>

      <section className="card">
        <h3>{tr(lang, 'What the shop told you (totals)', 'दुकान ने कुल क्या बताया')}</h3>
        <p className="muted">{tr(lang, 'Copy these from the slip or what the shop said. Leave blank if not given.', 'पर्ची या दुकान की बात से लिखें। न बताया हो तो ख़ाली छोड़ें।')}</p>
        <NumberField label={tr(lang, 'Bill for new jewellery (₹)', 'नए गहने का बिल (₹)')} raw={bill} onRaw={setBill} opts={RUPEES} unit="rupees" lang={lang} optional testId="shop-bill" />
        <NumberField label={tr(lang, 'Credit for old gold (₹)', 'पुराने सोने की राशि (₹)')} raw={credit} onRaw={setCredit} opts={RUPEES} unit="rupees" lang={lang} optional testId="shop-credit" />
        <NumberField label={tr(lang, 'Cash to pay (₹, minus if the shop pays you)', 'देने की नकद राशि (₹, दुकान दे तो ऋण)')} raw={cash} onRaw={setCash} opts={RUPEES_SIGNED} unit="rupees" lang={lang} optional testId="shop-cash" />
      </section>

      <SaveRow lang={lang} busy={busy} error={error} onSave={() => void save()} label={tr(lang, 'Save terms', 'शर्तें सहेजें')} />
    </>
  )
}
