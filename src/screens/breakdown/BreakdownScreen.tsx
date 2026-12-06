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
import { whatIfDeduction } from '../../engine/whatif'
import { explain, type Lang } from '../../explain/explain'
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
  whatIf: { en: 'What if the deduction were different?', hi: 'अगर कटौती अलग होती तो?' },
  whatIfLabel: { en: 'Deduction % to try', hi: 'आज़माने के लिए कटौती %' },
  scenario: { en: 'Scenario only — not the shop’s quote', hi: 'केवल अनुमान — दुकान का भाव नहीं' },
  whatIfBad: { en: 'Enter a % from 0 to 100 (up to 2 decimals).', hi: '0 से 100 तक % लिखें (2 दशमलव तक)।' },
  whatIfNone: { en: 'No old piece has a % deduction, so there is nothing to change.', hi: 'किसी पुराने गहने पर % कटौती नहीं है, इसलिए बदलने को कुछ नहीं।' },
  change: { en: 'Change in cash', hi: 'नकद में बदलाव' },
  version: { en: 'Quote version', hi: 'संस्करण' },
}

const rs = (m: Money) => (m.status === 'ok' ? `₹${formatIndian(m.rupees.replace(/^-/, ''))}` : null)

function Amount({ m, lang }: { m: Money; lang: Lang }) {
  const v = rs(m)
  return v ? <strong>{v}</strong> : <span className="na">{T.na[lang]}</span>
}

function Summary({ b, lang }: { b: Breakdown; lang: Lang }) {
  const c = b.totals.cash
  const dir = c.status !== 'ok' ? null : c.q.n > 0n ? 'pay' : c.q.n < 0n ? 'receive' : 'even'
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

function WhatIf({ doc, lang }: { doc: ExchangeDoc; lang: Lang }) {
  const [pct, setPct] = useState('0')
  const r = useMemo(() => whatIfDeduction(doc, pct.trim()), [doc, pct])
  return (
    <div className="card bd-whatif" data-testid="bd-whatif">
      <h3>{T.whatIf[lang]}</h3>
      <p className="warn">{T.scenario[lang]}</p>
      <label className="field">
        {T.whatIfLabel[lang]}
        <input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} data-testid="bd-whatif-input" />
      </label>
      {r.status === 'ok' ? (
        <p data-testid="bd-whatif-result">
          {T.change[lang]}: {r.change.cash.status === 'ok' ? `${r.change.cash.q.n < 0n ? '−' : r.change.cash.q.n > 0n ? '+' : ''}${rs(r.change.cash)}` : T.na[lang]}
        </p>
      ) : (
        <p className="muted">{r.reason === 'no_percent_deduction' ? T.whatIfNone[lang] : T.whatIfBad[lang]}</p>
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

      {e.questions.length > 0 && (
        <div className="card" data-testid="bd-questions">
          <h3>{T.ask[lang]}</h3>
          <ul className="bd-questions">{e.questions.map((q) => <li key={q.id} data-question={q.id}>{q.text}</li>)}</ul>
        </div>
      )}

      {isOn('WHATIF') && <WhatIf doc={doc} lang={lang} />}

      <p className="muted small">{T.version[lang]} {b.versionN}</p>
    </section>
  )
}
