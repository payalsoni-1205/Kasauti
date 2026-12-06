import { useState } from 'react'
import { repo } from '../../app/repo'
import { isOn } from '../../app/flags'
import { confirmationState, latestVersion } from '../../store'
import { BreakdownScreen } from '../breakdown/BreakdownScreen'
import { RecordsPanel } from '../records/RecordsPanel'
import { ConfirmPanel } from './ConfirmPanel'
import { goldenCaseCommands } from './golden'
import { PiecesSection, RateSection, TermsSection } from './sections'
import { useExchange } from './useExchange'
import { matchFields, VoicePanel, type VoiceDraft as CVoiceDraft } from '../../voice'
import { ISSUE_TEXT } from '../../voice/adapter'
import type { MatchDraft } from './VoiceSuggestions'

/** C's matcher, adapted to the Confirm step: field keys this draft may fill. */
const matchDraft: MatchDraft = (draft, doc) => matchFields(draft as unknown as CVoiceDraft, doc).map((f) => f.key)
const issueText = (code: string, lang: 'hi' | 'en') => ISSUE_TEXT[code]?.[lang] ?? code

type Step = 'rate' | 'pieces' | 'terms' | 'confirm' | 'breakdown' | 'record'
const STEPS: { id: Step; en: string; hi: string }[] = [
  { id: 'rate', en: 'Rate', hi: 'भाव' },
  { id: 'pieces', en: 'Pieces', hi: 'गहने' },
  { id: 'terms', en: 'Terms', hi: 'शर्तें' },
  { id: 'confirm', en: 'Confirm', hi: 'पुष्टि' },
  { id: 'breakdown', en: 'Breakdown', hi: 'हिसाब' },
  { id: 'record', en: 'Record', hi: 'रिकॉर्ड' },
]

/** Typed entry + confirmation for one exchange (task 1-B1). */
export function EntryScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const { doc, busy, notice, send } = useExchange(id)
  const [step, setStep] = useState<Step>('rate')

  if (doc === undefined) return <p className="muted">Loading…</p>
  if (doc === null) {
    return (
      <section>
        <button className="link" onClick={onBack}>← Back</button>
        <p className="error">This exchange could not be opened.</p>
      </section>
    )
  }

  const lang = doc.lang
  const frozen = latestVersion(doc)?.termsHash != null
  const s = confirmationState(doc)

  async function loadSample() {
    for (const c of goldenCaseCommands(new Date().toISOString())) {
      const r = await send(c)
      if (!r.ok) break
    }
  }

  async function remove() {
    if (!window.confirm(lang === 'hi' ? 'इस फ़ोन से यह सौदा हटाएँ? यह वापस नहीं आएगा।' : 'Delete this exchange from this phone? This cannot be undone.')) return
    await repo.remove(id)
    onBack()
  }

  return (
    <section data-testid="entry-screen">
      <div className="topbar">
        <button className="link" onClick={onBack}>← {lang === 'hi' ? 'वापस' : 'Back'}</button>
        <button className="link" onClick={() => void send({ type: 'setLang', lang: lang === 'hi' ? 'en' : 'hi' })} data-testid="lang-toggle">
          {lang === 'hi' ? 'English' : 'हिंदी'}
        </button>
      </div>

      <nav className="steps">
        {STEPS.map((st) => (
          <button key={st.id} type="button" className={st.id === step ? 'step active' : 'step'} onClick={() => setStep(st.id)} data-testid={`step-${st.id}`}>
            {st[lang]}
            {st.id === 'confirm' && s.fields.length > 0 && <span className="badge">{s.count}/{s.fields.length}</span>}
          </button>
        ))}
      </nav>

      {notice && <p className="error" role="alert">{notice}</p>}
      {frozen && <p className="warn">{lang === 'hi' ? 'यह संस्करण स्वीकार हो चुका है और बदला नहीं जा सकता।' : 'This version is accepted and cannot be changed.'}</p>}

      {isOn('SAMPLE') && doc.pieces.length === 0 && !doc.rate && (
        <button type="button" className="secondary" onClick={() => void loadSample()} data-testid="load-sample">
          {lang === 'hi' ? 'नमूना सौदा भरें (golden case)' : 'Load sample exchange (golden case)'}
        </button>
      )}

      {/* Voice (flag VOICE): C's panel. Drafts it saves appear on the Confirm step, never confirmed. Typing stays available. */}
      {isOn('VOICE') && step !== 'breakdown' && step !== 'record' && <VoicePanel doc={doc} send={send} busy={busy} lang={lang} onSaved={() => setStep('confirm')} />}

      {/* key=rev on form steps: after any save the form re-reads the stored values */}
      {step === 'rate' && <RateSection key={`r${doc.rev}`} doc={doc} send={send} busy={busy} lang={lang} />}
      {step === 'pieces' && <PiecesSection doc={doc} send={send} busy={busy} lang={lang} />}
      {step === 'terms' && <TermsSection key={`t${doc.rev}`} doc={doc} send={send} busy={busy} lang={lang} />}
      {step === 'confirm' && <ConfirmPanel doc={doc} send={send} busy={busy} lang={lang} {...(isOn('VOICE') ? { matchDraft, issueText } : {})} />}
      {step === 'breakdown' && <BreakdownScreen doc={doc} lang={lang} onConfirm={() => setStep('confirm')} />}
      {step === 'record' && <RecordsPanel doc={doc} send={send} busy={busy} lang={lang} />}

      <div className="step-nav">
        {step !== 'record' && (
          <button type="button" className="secondary" onClick={() => setStep(STEPS[STEPS.findIndex((x) => x.id === step) + 1]!.id)} data-testid="next">
            {lang === 'hi' ? 'आगे →' : 'Next →'}
          </button>
        )}
      </div>

      <button className="danger" onClick={() => void remove()}>
        {lang === 'hi' ? 'सौदा हटाएँ' : 'Delete exchange'}
      </button>
    </section>
  )
}
