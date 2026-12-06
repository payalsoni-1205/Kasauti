import { useState } from 'react'
import { materialFields, type Command, type ExchangeDoc } from '../../store'
import { describeField } from './describeField'
import { changedSinceHeard, fieldValues, latestDrafts, planFill, REFUSAL_TEXT, type VoiceDraft } from './drafts'
import { formatIndian, numberToWords, type Lang } from './numbers'
import type { SendResult } from './useExchange'

/** Which confirm field(s) a draft may belong to. Supplied by C's module (`matchFields`) through EntryScreen. */
export type MatchDraft = (draft: VoiceDraft, doc: ExchangeDoc) => string[]

const T = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)
const UNIT = { grams: 'grams', rupees: 'rupees', ppt: 'ppt', pct: 'pct', none: 'none' } as const

/**
 * The newest voice drafts, next to the fields they may fill.
 * - ready + one field: "Fill" (or "Replace X with Y" when a value is there).
 * - ready + several fields: "Which piece?" then Fill.
 * - no field: "Add this first".
 * - conflict / review: reasons only, never a button.
 * A fill never confirms: the value then waits, unconfirmed, in the list below.
 */
export function VoiceSuggestions({ doc, send, busy, lang, match, issueText }: {
  doc: ExchangeDoc
  send: (c: Command) => Promise<SendResult>
  busy: boolean
  lang: Lang
  match: MatchDraft
  issueText?: (code: string, lang: Lang) => string
}) {
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  // Field values as they were when this DraftSet was first shown, straight after saving (rule 7).
  // Recorded during render when a new set appears (React's "adjust state on change" pattern).
  const [snap, setSnap] = useState<{ setId: string; values: ReadonlyMap<string, string> } | null>(null)
  const set = doc.drafts.at(-1)
  if (set && snap?.setId !== set.id && doc.rev === set.docRev + 1) setSnap({ setId: set.id, values: fieldValues(doc) })
  const latest = latestDrafts(doc)
  if (!latest || latest.drafts.length === 0) return null
  const baseline = snap?.setId === latest.set.id ? snap.values : null
  const labels = new Map(materialFields(doc).map((f) => [f.key, f.label[lang]]))

  async function fill(cmd: Command, key: string) {
    const r = await send(cmd)
    setError(r.ok ? null : r.message)
    // The fill is ours, not a later change: move the baseline for that field to the new value.
    if (r.ok && r.doc && baseline) {
      const v = fieldValues(r.doc).get(key) ?? ''
      setSnap({ setId: latest!.set.id, values: new Map(baseline).set(key, v) })
    }
  }

  return (
    <section className="card voice-card" data-testid="voice-suggestions">
      <h3>{T(lang, 'Heard from the shop (not confirmed)', 'दुकान से सुना गया (पुष्टि नहीं)')}</h3>
      {!baseline && latest.outdated && <p className="warn small" data-testid="voice-outdated">{T(lang, 'You changed things after this was heard. It can fill only empty boxes.', 'सुनने के बाद आपने बदलाव किए हैं। ये केवल ख़ाली खाने भर सकता है।')}</p>}
      {latest.dropped > 0 && <p className="muted small">{T(lang, `${latest.dropped} unreadable suggestion(s) ignored.`, `${latest.dropped} अपठनीय सुझाव छोड़े गए।`)}</p>}
      <ul className="list">
        {latest.drafts.map((d) => {
          const targets = d.status === 'ready' ? match(d, doc) : []
          const chosen = targets.length === 1 ? targets[0] : picked[d.id]
          const plan = chosen ? planFill(doc, d, chosen, changedSinceHeard(doc, chosen, baseline, latest.outdated)) : null
          const shown = d.unit === 'rupees' ? `₹${formatIndian(d.value)}` : `${formatIndian(d.value)}${d.unit === 'grams' ? ' g' : d.unit === 'pct' ? '%' : ''}`
          return (
            <li key={d.id} className={`suggestion ${d.status}`} data-testid="voice-draft" data-status={d.status} data-key={d.key}>
              <div className="confirm-text">
                {d.sourceText && <div className="muted small">“{d.sourceText}”</div>}
                <div className="value">{d.key === 'quote.shop.cash' && d.direction ? (d.direction === 'to_family' ? T(lang, `family receives ${shown}`, `परिवार को ${shown} मिलेंगे`) : T(lang, `family pays ${shown}`, `परिवार ${shown} देगा`)) : shown}</div>
                <div className="words small">{numberToWords(d.value, lang, UNIT[d.unit])}</div>
                {d.status !== 'ready' && (
                  <div className="warn small" data-testid="voice-draft-reason">
                    {d.status === 'conflict' ? T(lang, 'Conflicting values: check with the shop and type it.', 'अलग-अलग मान: दुकान से पूछकर ख़ुद लिखें।') : T(lang, 'Needs checking: type it if right.', 'जाँच ज़रूरी: सही हो तो ख़ुद लिखें।')}
                    {(d.issues ?? []).length > 0 && <> ({(d.issues ?? []).map((c) => (issueText ? issueText(c, lang) : c)).join(', ')})</>}
                  </div>
                )}
                {d.status === 'ready' && targets.length === 0 && <div className="warn small">{REFUSAL_TEXT.no_field[lang]}</div>}
                {d.status === 'ready' && targets.length > 1 && (
                  <label className="field inline small">
                    {T(lang, 'Which piece?', 'कौन सा गहना?')}
                    <select value={picked[d.id] ?? ''} onChange={(e) => setPicked({ ...picked, [d.id]: e.target.value })} data-testid="voice-pick">
                      <option value="">—</option>
                      {targets.map((k) => (
                        <option key={k} value={k}>{labels.get(k) ?? k}</option>
                      ))}
                    </select>
                  </label>
                )}
                {plan && !plan.ok && plan.reason !== 'not_ready' && <div className="muted small">{REFUSAL_TEXT[plan.reason][lang]}</div>}
              </div>
              {plan?.ok && (
                <div className="fill-box">
                  {plan.before && (
                    <div className="small" data-testid="voice-change">
                      <div>{T(lang, 'Now:', 'अभी:')} <strong>{describeField(plan.before, lang)}</strong></div>
                      <div>{T(lang, 'Heard:', 'सुना:')} <strong>{describeField(plan.after, lang)}</strong></div>
                    </div>
                  )}
                  <button type="button" className="secondary fill" disabled={busy} onClick={() => void fill(plan.cmd, chosen!)} data-testid="voice-fill">
                    {plan.replaces ? T(lang, 'Replace', 'बदलें') : T(lang, `Fill: ${describeField(plan.after, lang)}`, `भरें: ${describeField(plan.after, lang)}`)}
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="error">{error}</p>}
      <p className="muted small">{T(lang, 'Filled values still need your confirmation below.', 'भरे गए मानों की पुष्टि नीचे ज़रूर करें।')}</p>
    </section>
  )
}
