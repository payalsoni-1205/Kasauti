import { useEffect, useState } from 'react'
import { ulid } from 'ulid'
import { isOn } from '../../app/flags'
import { computeBreakdown } from '../../engine/compute'
import { exportFileName, exportHtml, makeExport } from '../../records/exportFile'
import { checkSeals, prepareSeal, shortHash, snapshotAt, type SealCheck } from '../../records/seal'
import { breakdownAt } from '../../records/history'
import { latestVersion, type Command, type ExchangeDoc, type ExchangeEvent, type Role } from '../../store'
import { formatIndian, parseUserNumber, RUPEES, type Lang } from '../entry/numbers'
import type { SendResult } from '../entry/useExchange'

const T = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Step 6: accept + seal, revise, what happened (events), export. */
export function RecordsPanel({ doc, send, busy, lang }: { doc: ExchangeDoc; send: (c: Command) => Promise<SendResult>; busy: boolean; lang: Lang }) {
  const [by, setBy] = useState<Role>('owner')
  const [msg, setMsg] = useState<string | null>(null)
  const [seals, setSeals] = useState<SealCheck[] | null>(null)
  const [pay, setPay] = useState({ kind: 'deposit' as 'deposit' | 'refund' | 'final', raw: '' })
  const v = latestVersion(doc)!
  const accepted = v.termsHash !== null
  const bd = computeBreakdown(doc)
  const cashKnown = bd.status === 'ok' && bd.breakdown.totals.cash.status === 'ok'
  const ready = bd.status === 'ok' && cashKnown
  /** What each accepted version said, from its own seal (never today's working data). */
  const acceptedCash = doc.versions
    .filter((x) => x.termsHash)
    .map((x) => {
      const snap = snapshotAt(doc, x.n)
      const b = snap ? breakdownAt(snap) : null
      const c = b?.status === 'ok' ? b.breakdown.totals.cash : null
      return { n: x.n, hash: x.termsHash!, cash: c?.status === 'ok' ? c.rupees : null }
    })
  const oldIds = doc.pieces.filter((p) => p.side === 'old').map((p) => p.id)
  const given = new Set(doc.events.flatMap((e) => (e.type === 'surrendered' ? e.pieceIds : [])))

  // INV-2: check every seal whenever the exchange changes.
  useEffect(() => {
    let live = true
    void checkSeals(doc).then((r) => live && setSeals(r))
    return () => {
      live = false
    }
  }, [doc])
  const broken = seals?.filter((s) => !s.ok) ?? []

  const done = (r: SendResult, okText: string) => setMsg(r.ok ? okText : r.message)
  const event = (e: Omit<ExchangeEvent, 'id' | 'at'> & Record<string, unknown>) => send({ type: 'recordEvent', event: { id: ulid(), at: new Date().toISOString(), ...e } as ExchangeEvent })

  async function accept() {
    try {
      const s = await prepareSeal(doc, v.n)
      done(await send({ type: 'accept', n: v.n, terms: s.terms, termsHash: s.termsHash, by, eventId: ulid() }), T(lang, 'Accepted and sealed. Export a copy now.', 'स्वीकार और सील हुआ। अब एक कॉपी सहेजें।'))
    } catch (e) {
      setMsg(String(e))
    }
  }

  async function exportNow(kind: 'json' | 'html') {
    const f = await makeExport(doc, new Date().toISOString(), typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev')
    if (kind === 'json') download(exportFileName(doc, 'json'), JSON.stringify(f, null, 1), 'application/json')
    else download(exportFileName(doc, 'html'), exportHtml(f, lang), 'text/html')
  }

  async function payment() {
    const p = parseUserNumber(pay.raw, RUPEES)
    if (!p.ok) return setMsg(p.error[lang])
    done(await event({ type: 'payment', kind: pay.kind, rupees: p.value, n: pay.kind === 'final' ? v.n : null }), T(lang, 'Payment recorded.', 'भुगतान दर्ज हुआ।'))
  }

  return (
    <section data-testid="records">
      {broken.length > 0 && (
        <p className="error card" role="alert" data-testid="seal-broken">
          {T(lang, `Warning: the sealed terms of version ${broken.map((b) => b.n).join(', ')} no longer match their seal. Do not rely on this copy; use an exported file.`, `चेतावनी: संस्करण ${broken.map((b) => b.n).join(', ')} की सील मेल नहीं खाती। इस कॉपी पर भरोसा न करें; सहेजी गई फ़ाइल देखें।`)}
        </p>
      )}

      <div className="card">
        <h3>{T(lang, `Version ${v.n}`, `संस्करण ${v.n}`)}</h3>
        {accepted ? (
          <>
            <p className="ok-text" data-testid="sealed">✓ {T(lang, 'Accepted and sealed', 'स्वीकार और सील')} · <code>{shortHash(v.termsHash!)}</code></p>
            <p className="muted small">{T(lang, 'These terms can no longer change. If the shop changes anything, start a new version.', 'ये शर्तें अब नहीं बदलेंगी। दुकान कुछ बदले तो नया संस्करण शुरू करें।')}</p>
            <button type="button" className="secondary" disabled={busy} onClick={() => void send({ type: 'reviseQuote' }).then((r) => done(r, T(lang, 'New version started. Edit and confirm the changes.', 'नया संस्करण शुरू। बदलाव करें और पुष्टि करें।')))} data-testid="revise">
              {T(lang, 'Shop changed something: start a new version', 'दुकान ने कुछ बदला: नया संस्करण')}
            </button>
          </>
        ) : (
          <>
            <p className="muted small" data-testid="accept-hint">
              {ready
                ? T(lang, 'Everything is confirmed. Accepting locks these exact terms with a seal.', 'सब पुष्टि हो गई। स्वीकार करने पर ये शर्तें सील से बंद हो जाएँगी।')
                : bd.status === 'ok' && !cashKnown
                  ? T(lang, 'The final cash amount is not known (e.g. GST amount unknown). Get it from the shop before accepting.', 'अंतिम नकद राशि पता नहीं (जैसे जीएसटी राशि)। स्वीकार करने से पहले दुकान से पूछें।')
                  : T(lang, 'Confirm every value first (Confirm step).', 'पहले हर मान की पुष्टि करें।')}
            </p>
            <label className="field inline">
              {T(lang, 'Accepted by:', 'स्वीकार करने वाले:')}
              <select value={by} onChange={(e) => setBy(e.target.value as Role)}>
                <option value="owner">{T(lang, 'Owner of the gold', 'गहनों के मालिक')}</option>
                <option value="operator">{T(lang, 'Helper', 'सहायक')}</option>
              </select>
            </label>
            <button type="button" className="primary big" disabled={busy || !ready} onClick={() => void accept()} data-testid="accept">
              {T(lang, 'Accept these terms', 'ये शर्तें स्वीकार करें')}
            </button>
          </>
        )}
      </div>

      {acceptedCash.length > 0 && (
        <div className="card" data-testid="accepted-versions">
          <h3>{T(lang, 'Accepted versions (as sealed)', 'स्वीकार किए गए संस्करण (सील के अनुसार)')}</h3>
          <ul className="list small">
            {acceptedCash.map((a) => (
              <li key={a.n} data-testid="accepted-version">
                {T(lang, `Version ${a.n}`, `संस्करण ${a.n}`)} · <code>{shortHash(a.hash)}</code> ·{' '}
                {a.cash === null ? '—' : a.cash.startsWith('-') ? T(lang, `family receives ₹${formatIndian(a.cash.slice(1))}`, `परिवार को ₹${formatIndian(a.cash.slice(1))} मिलेंगे`) : T(lang, `family pays ₹${formatIndian(a.cash)}`, `परिवार ₹${formatIndian(a.cash)} देगा`)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <h3>{T(lang, 'What happened', 'क्या हुआ')}</h3>
        <div className="btn-grid">
          <button type="button" className="secondary" disabled={busy} onClick={() => void event({ type: 'inspected', pieceIds: oldIds, by }).then((r) => done(r, T(lang, 'Recorded.', 'दर्ज हुआ।')))}>{T(lang, 'Shop inspected the old gold', 'दुकान ने पुराना सोना जाँचा')}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => void event({ type: 'test_consented', pieceIds: oldIds, by }).then((r) => done(r, T(lang, 'Recorded.', 'दर्ज हुआ।')))}>{T(lang, 'Family agreed to a test', 'परिवार ने जाँच की अनुमति दी')}</button>
          <button type="button" className="secondary" disabled={busy || !accepted || oldIds.every((id) => given.has(id))} onClick={() => void event({ type: 'surrendered', pieceIds: oldIds.filter((id) => !given.has(id)), by }).then((r) => done(r, T(lang, 'Recorded: old gold handed over.', 'दर्ज: पुराना सोना सौंपा।')))} data-testid="surrender">
            {T(lang, 'Old gold handed over', 'पुराना सोना सौंप दिया')}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => window.confirm(T(lang, 'Record that you walked away without a deal?', 'दर्ज करें कि सौदा नहीं किया?')) && void event({ type: 'walked_away' }).then((r) => done(r, T(lang, 'Recorded.', 'दर्ज हुआ।')))}>{T(lang, 'Walked away (no deal)', 'सौदा नहीं किया')}</button>
        </div>
        {!accepted && <p className="muted small">{T(lang, 'Hand over old gold only after accepting the terms.', 'पुराना सोना शर्तें स्वीकार करने के बाद ही सौंपें।')}</p>}

        <div className="row2">
          <label className="field">
            {T(lang, 'Payment', 'भुगतान')}
            <select value={pay.kind} onChange={(e) => setPay({ ...pay, kind: e.target.value as typeof pay.kind })}>
              <option value="deposit">{T(lang, 'Advance / deposit', 'अग्रिम')}</option>
              <option value="refund">{T(lang, 'Refund', 'वापसी')}</option>
              <option value="final" disabled={!accepted}>{T(lang, 'Final payment', 'अंतिम भुगतान')}</option>
            </select>
          </label>
          <label className="field">
            ₹
            <input inputMode="decimal" value={pay.raw} onChange={(e) => setPay({ ...pay, raw: e.target.value })} data-testid="pay-amount" />
          </label>
        </div>
        <button type="button" className="secondary" disabled={busy || !pay.raw} onClick={() => void payment()} data-testid="pay">{T(lang, 'Record payment', 'भुगतान दर्ज करें')}</button>

        {isOn('JEWELLER_ACK') && accepted && (
          <button type="button" className="secondary" disabled={busy || doc.events.some((e) => e.type === 'jeweller_ack' && e.n === v.n)} onClick={() => void event({ type: 'jeweller_ack', n: v.n, termsHash: v.termsHash! }).then((r) => done(r, T(lang, 'Jeweller acknowledged the same sealed terms.', 'जौहरी ने वही सील की हुई शर्तें मानीं।')))} data-testid="ack">
            {T(lang, `Jeweller agrees to these terms (${shortHash(v.termsHash!)}) — identity not verified`, `जौहरी इन शर्तों (${shortHash(v.termsHash!)}) से सहमत — पहचान जाँची नहीं`)}
          </button>
        )}

        <ul className="list small" data-testid="events">
          {doc.events.map((e) => (
            <li key={e.id}>
              {new Date(e.at).toLocaleString('en-IN')} · {e.type.replace('_', ' ')}
              {e.type === 'payment' ? ` · ${e.kind} ₹${formatIndian(e.rupees)}` : ''}
              {e.type === 'accepted' || e.type === 'jeweller_ack' ? ` · v${e.n} ${shortHash(e.termsHash)}` : ''}
            </li>
          ))}
        </ul>
      </div>

      <div className="card">
        <h3>{T(lang, 'Keep a copy', 'कॉपी सहेजें')}</h3>
        <p className="muted small">{T(lang, 'The JSON file is the record (the app can check it). The page is for reading or sending on WhatsApp.', 'JSON फ़ाइल असली रिकॉर्ड है (ऐप इसे जाँच सकता है)। पेज पढ़ने या WhatsApp पर भेजने के लिए है।')}</p>
        <div className="btn-grid">
          <button type="button" className="secondary" onClick={() => void exportNow('json')} data-testid="export-json">{T(lang, 'Save record file (JSON)', 'रिकॉर्ड फ़ाइल सहेजें (JSON)')}</button>
          <button type="button" className="secondary" onClick={() => void exportNow('html')} data-testid="export-html">{T(lang, 'Save readable page (HTML)', 'पढ़ने वाला पेज सहेजें (HTML)')}</button>
        </div>
      </div>

      {msg && <p className="muted" role="status" data-testid="records-msg">{msg}</p>}
    </section>
  )
}
