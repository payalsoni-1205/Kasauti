/**
 * Breakdown screen (task 1-A2): every line of the exchange with where it came from.
 *
 * Shows nothing calculated until every value is confirmed. Unavailable amounts are shown
 * as "cannot be worked out" with the reason, never as ₹0. The what-if (flag WHATIF) is
 * labelled as a scenario, never as the shop's quote.
 */
import { ReadAloud } from '../../voice'
import { useMemo, useState } from 'react'
import { isOn } from '../../app/flags'
import { computeBreakdown } from '../../engine/compute'
import type { Breakdown, Money } from '../../engine/types'
import { purityScenario, type Provenance } from '../../engine/whatif'
import { explain, explainScenario, type Lang } from '../../explain/explain'
import type { ExchangeDoc } from '../../store'
import { formatIndian } from '../entry/numbers'
import './breakdown.css'

const T = {
  title: { en: 'Breakdown', hi: 'पूरा हिसाब' },
  needConfirm: { en: 'Confirm every value first. Kasauti calculates only with confirmed values.', hi: 'पहले हर राशि की पुष्टि करें। कसौटी केवल पुष्टि की गई राशियों से हिसाब करती है।' },
  left: { en: 'still to confirm', hi: 'पुष्टि बाक़ी' },
  goConfirm: { en: 'Go to Confirm', hi: 'पुष्टि पर जाएँ' },
  missing: { en: 'Still needed:', hi: 'अभी बाक़ी है:' },
  invalid: { en: 'This exchange has a problem and cannot be calculated:', hi: 'इस सौदे में गड़बड़ी है, हिसाब नहीं हो सकता:' },
  pay: { en: 'You pay the shop', hi: 'आप दुकान को देंगे' },
  receive: { en: 'The shop pays you', hi: 'दुकान आपको देगी' },
  even: { en: 'No cash changes hands', hi: 'कोई नकद लेन-देन नहीं' },
  cashNa: { en: 'Cash amount cannot be worked out', hi: 'नकद राशि निकाली नहीं जा सकती' },
  bill: { en: 'New jewellery bill', hi: 'नए गहनों का बिल' },
  credit: { en: 'For your old gold', hi: 'पुराने सोने के' },
  cost: { en: 'Cost over the rate', hi: 'भाव के ऊपर ख़र्च' },
  na: { en: 'cannot be worked out', hi: 'निकाला नहीं जा सकता' },
  how: { en: 'How each number is worked out', hi: 'हर राशि कैसे निकली' },
  ask: { en: 'Questions to ask the shop', hi: 'दुकान से पूछें' },
  whatIf: { en: 'What if an old piece’s purity were different?', hi: 'अगर किसी पुराने गहने की शुद्धता अलग होती तो?' },
  whatIfPiece: { en: 'Old piece', hi: 'पुराना गहना' },
  whatIfLabel: { en: 'Purity to try (e.g. 875)', hi: 'आज़माने के लिए शुद्धता (जैसे 875)' },
  scenario: { en: 'Scenario only — not the shop’s quote. Nothing here is saved.', hi: 'केवल अनुमान — दुकान का भाव नहीं। यहाँ कुछ सहेजा नहीं जाता।' },
  whatIfBad: { en: 'Enter a purity from 1 to 1000 (one decimal at most) that differs from the current one.', hi: '1 से 1000 तक शुद्धता लिखें (अधिकतम एक दशमलव), जो अभी वाली से अलग हो।' },
  whatIfNone: { en: 'This piece cannot be used for a scenario (no single purity, or not plain gold).', hi: 'इस गहने पर अनुमान नहीं लग सकता (एक शुद्धता नहीं, या सादा सोना नहीं)।' },
  partial: { en: 'Partial result', hi: 'आंशिक हिसाब' },
  unavailable: { en: 'Whole-deal result not available', hi: 'पूरे सौदे का हिसाब उपलब्ध नहीं' },
  suggested: { en: 'Suggested question for the shop', hi: 'दुकान से पूछने का सुझाव' },
  alsoAsk: { en: 'Also worth asking', hi: 'यह भी पूछ सकते हैं' },
  version: { en: 'Quote version', hi: 'संस्करण' },
}

const rs = (m: Money) => (m.status === 'ok' ? `₹${formatIndian(m.rupees.replace(/^-/, ''))}` : null)

function Amount({ m, lang }: { m: Money; lang: Lang }) {
  const v = rs(m)
  return v ? <strong>{v}</strong> : <span className="na">{T.na[lang]}</span>
}

function Summary({ b, lang }: { b: Breakdown; lang: Lang }) {
  const c = b.totals.cash
  // Direction follows the shown (rounded) amount, so "pay ₹0" can never appear.
  const dir = c.status !== 'ok' ? null : c.rupees === '0' ? 'even' : c.q.n > 0n ? 'pay' : 'receive'
  return (
    <div className="card bd-summary" data-testid="bd-summary">
      <div className="bd-cash" data-testid="bd-cash" data-dir={dir ?? 'na'}>
        {dir === null ? <span className="na">{T.cashNa[lang]}</span> : (
          <>
            <div className="muted small">{T[dir][lang]}</div>
            {dir !== 'even' && <div className="bd-big">{rs(c)}</div>}
          </>
        )}
      </div>
      <dl className="bd-totals">
        <dt>{T.bill[lang]}</dt><dd data-testid="bd-bill"><Amount m={b.totals.bill} lang={lang} /></dd>
        <dt>{T.credit[lang]}</dt><dd data-testid="bd-credit"><Amount m={b.totals.credit} lang={lang} /></dd>
        <dt>{T.cost[lang]}</dt><dd data-testid="bd-cost"><Amount m={b.cost.total} lang={lang} /></dd>
      </dl>
    </div>
  )
}

function WhatIf({ doc, b, lang }: { doc: ExchangeDoc; b: Breakdown; lang: Lang }) {
  const olds = b.basisByPiece.filter((x) => x.side === 'old')
  const [pieceId, setPieceId] = useState(olds[0]?.pieceId ?? '')
  const [ppt, setPpt] = useState('')
  const provenance: Provenance = 'hypothetical'
  // Pure calculation on a copy: the confirmed exchange is never changed or saved from here.
  const r = useMemo(() => (ppt.trim() ? purityScenario(doc, pieceId, ppt.trim(), provenance) : null), [doc, pieceId, ppt])
  return (
    <div className="card bd-whatif" data-testid="bd-whatif" data-scenario="true">
      <h3>{T.whatIf[lang]}</h3>
      <p className="warn" role="note">{T.scenario[lang]}</p>
      <label className="field">
        {T.whatIfPiece[lang]}
        <select value={pieceId} onChange={(ev) => setPieceId(ev.target.value)} data-testid="bd-whatif-piece">
          {olds.map((x, i) => {
            const p = doc.pieces.find((pp) => pp.id === x.pieceId)
            return <option key={x.pieceId} value={x.pieceId}>{`${lang === 'hi' ? 'पुराना गहना' : 'Old piece'} ${i + 1}${p?.description ? ` (${p.description})` : ''}`}</option>
          })}
        </select>
      </label>
      <label className="field">
        {T.whatIfLabel[lang]}
        <input inputMode="decimal" value={ppt} onChange={(ev) => setPpt(ev.target.value)} data-testid="bd-whatif-input" />
      </label>
      {r === null ? null : r.status === 'ok' ? (
        <ul className="bd-scenario" data-testid="bd-whatif-result">
          {explainScenario(r, doc, lang).map((l, i) => <li key={i}>{l.text}</li>)}
        </ul>
      ) : (
        <p className="muted" data-testid="bd-whatif-na">{r.reason === 'bad_purity' || r.reason === 'same_purity' ? T.whatIfBad[lang] : T.whatIfNone[lang]}</p>
      )}
    </div>
  )
}

export function BreakdownScreen({ doc, lang, onConfirm }: { doc: ExchangeDoc; lang: Lang; onConfirm?: () => void }) {
  const result = useMemo(() => computeBreakdown(doc), [doc])

  if (result.status === 'not_ready') {
    return <div className="card warn-card" data-testid="bd-not-ready"><strong>{T.missing[lang]}</strong> {result.missing.map((m) => m[lang]).join(', ')}</div>
  }
  if (result.status === 'unconfirmed') {
    return (
      <div className="card warn-card" data-testid="bd-unconfirmed">
        <p>{T.needConfirm[lang]}</p>
        <p className="muted small">{result.keys.length} {T.left[lang]}</p>
        {onConfirm && <button type="button" className="secondary" onClick={onConfirm}>{T.goConfirm[lang]}</button>}
      </div>
    )
  }
  if (result.status === 'invalid') {
    return <p className="error" data-testid="bd-invalid">{T.invalid[lang]} {result.message}</p>
  }

  const b = result.breakdown
  const e = explain(b, doc, lang)
  return (
    <section data-testid="breakdown">
      {b.availability.state !== 'AVAILABLE' && (
        <p className="card warn-card" data-testid="bd-availability" data-state={b.availability.state}>
          <strong>{b.availability.state === 'PARTIAL' ? T.partial[lang] : T.unavailable[lang]}</strong>
        </p>
      )}
      {e.notices.map((n) => <p key={n} className="card warn-card small" data-testid="bd-notice">{n}</p>)}
      <Summary b={b} lang={lang} />

      <h2>{T.how[lang]}</h2>
      {/* C's read-aloud (flag VOICE): speaks A's fixed sentences, numbers as words. */}
      {isOn('VOICE') && <ReadAloud texts={e.lines.map((l) => l.speech)} lang={lang} />}
      <ol className="bd-lines">
        {e.lines.map((l, i) => (
          <li key={i} className={`bd-line bd-${l.id}`} data-testid="bd-line" data-template={l.id}>{l.text}</li>
        ))}
      </ol>

      {e.suggested && (
        <div className="card" data-testid="bd-questions">
          <h3>{T.suggested[lang]}</h3>
          <p className="bd-suggested" data-question={e.suggested.id}>{e.suggested.text}</p>
          {e.questions.length > 1 && (
            <>
              <p className="muted small">{T.alsoAsk[lang]}</p>
              <ul className="bd-questions">{e.questions.slice(1).map((q) => <li key={q.id} data-question={q.id}>{q.text}</li>)}</ul>
            </>
          )}
        </div>
      )}

      {isOn('WHATIF') && <WhatIf doc={doc} b={b} lang={lang} />}

      <p className="muted small">{T.version[lang]} {b.versionN}</p>
    </section>
  )
}
