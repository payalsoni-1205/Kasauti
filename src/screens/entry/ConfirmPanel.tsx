import { useState } from 'react'
import { confirmationState, missingForBreakdown, type Command, type ExchangeDoc, type Role } from '../../store'
import type { Lang } from './NumberField'
import { formatIndian, numberToWords } from './numbers'
import type { SendResult } from './useExchange'
import { VoiceSuggestions, type MatchDraft } from './VoiceSuggestions'

const UNIT_SHORT = { grams: { en: 'g', hi: 'ग्राम' }, rupees: { en: '₹', hi: '₹' }, ppt: { en: '', hi: '' }, pct: { en: '%', hi: '%' }, none: { en: '', hi: '' } }

/**
 * Every value that changes money, shown with its read-back in words.
 * Each must be confirmed by a person. Editing a value anywhere clears its confirmation.
 */
export function ConfirmPanel({ doc, send, busy, lang, matchDraft, issueText }: {
  doc: ExchangeDoc
  send: (c: Command) => Promise<SendResult>
  busy: boolean
  lang: Lang
  /** Voice (flag VOICE): C's matchFields. Without it, no voice suggestions are shown. */
  matchDraft?: MatchDraft
  issueText?: (code: string, lang: Lang) => string
}) {
  const [by, setBy] = useState<Role>('owner')
  const [error, setError] = useState<string | null>(null)
  const s = confirmationState(doc)
  const missing = missingForBreakdown(doc)
  const other: Lang = lang === 'hi' ? 'en' : 'hi'

  async function toggle(key: string, value: string, confirmed: boolean) {
    const r = await send(confirmed ? { type: 'unconfirmField', key } : { type: 'confirmField', key, value, by })
    setError(r.ok ? null : r.message)
  }

  return (
    <section>
      {matchDraft && <VoiceSuggestions doc={doc} send={send} busy={busy} lang={lang} match={matchDraft} {...(issueText ? { issueText } : {})} />}

      {missing.length > 0 && (
        <div className="card warn-card" data-testid="missing">
          <strong>{lang === 'hi' ? 'अभी बाक़ी है:' : 'Still needed:'}</strong> {missing.map((m) => m[lang]).join(', ')}
        </div>
      )}

      <div className="progress" data-testid="confirm-progress">
        {lang === 'hi' ? `${s.count} / ${s.fields.length} पुष्टि हुई` : `${s.count} of ${s.fields.length} confirmed`}
      </div>

      <label className="field inline">
        {lang === 'hi' ? 'पुष्टि कौन कर रहा है:' : 'Confirming:'}
        <select value={by} onChange={(e) => setBy(e.target.value as Role)}>
          <option value="owner">{lang === 'hi' ? 'गहनों के मालिक' : 'Owner of the gold'}</option>
          <option value="operator">{lang === 'hi' ? 'सहायक' : 'Helper'}</option>
        </select>
      </label>

      <ul className="list">
        {s.fields.map((f) => {
          const confirmed = f.state === 'confirmed'
          const u = UNIT_SHORT[f.unit][lang]
          const shown = f.number === null ? (f.note?.[lang] ?? f.value) : f.unit === 'rupees' ? `₹${formatIndian(f.number)}` : `${formatIndian(f.number)}${u ? ` ${u}` : ''}`
          return (
            <li key={f.key} className={`confirm-row ${confirmed ? 'done' : ''}`} data-testid="confirm-row" data-key={f.key} data-state={f.state}>
              <div className="confirm-text">
                <div className="muted small">{f.label[lang]}</div>
                <div className="value">{shown}</div>
                {f.number !== null && (
                  <>
                    <div className="words">{numberToWords(f.number, lang, f.unit)}</div>
                    <div className="words muted small">{numberToWords(f.number, other, f.unit)}</div>
                  </>
                )}
                {f.number !== null && f.note && <div className="muted small">{f.note[lang]}</div>}
              </div>
              <button
                type="button"
                className={confirmed ? 'confirmed' : 'primary'}
                disabled={busy}
                aria-pressed={confirmed}
                onClick={() => void toggle(f.key, f.value, confirmed)}
              >
                {confirmed ? (lang === 'hi' ? '✓ सही है' : '✓ Correct') : lang === 'hi' ? 'सही है' : 'Confirm'}
              </button>
            </li>
          )
        })}
      </ul>
      {error && <p className="error">{error}</p>}

      {s.all && missing.length === 0 ? (
        <div className="card ok-card" data-testid="ready">
          {lang === 'hi' ? 'सभी आँकड़ों की पुष्टि हो गई। अब पूरा हिसाब देखा जा सकता है।' : 'Every figure is confirmed. The full breakdown can now be shown.'}
        </div>
      ) : (
        <p className="muted">{lang === 'hi' ? 'हर आँकड़े की पुष्टि के बाद ही पूरा हिसाब दिखेगा।' : 'The breakdown is shown only after every figure is confirmed.'}</p>
      )}
    </section>
  )
}
