import { useEffect, useRef, useState } from 'react'
import { ulid } from 'ulid'
import type { Command, ExchangeDoc } from '../store'
import { formatIndian, numberToWords } from '../screens/entry/numbers'
import type { SendResult } from '../screens/entry/useExchange'
import { createVoiceClient, DEFAULT_VOICE_API_URL, type ApiResult, type VoiceClient, type VoiceDraft, type VoiceLang, type VoiceResult } from './api'
import { ISSUE_TEXT, KEY_LABEL, matchFields, STATUS_TEXT, toDraftSet } from './adapter'
import { DEMO_IDS, demoLabel, demoResult, type VoiceMode } from './demo'
import { browserRecorderEnv, canRecord, MAX_RECORD_MS, RECORD_ERROR_TEXT, startRecording, type Recording, type RecorderEnv } from './recorder'
import { browserSpeakEnv, speak, type SpeakEnv } from './speak'
import { createTokenStore, type TokenStore } from './token'

type Lang = 'hi' | 'en'
type Phase = { k: 'idle' } | { k: 'recording' } | { k: 'sending' } | { k: 'result'; r: VoiceResult; sample: boolean } | { k: 'error'; message: string }

const T = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)

// One per page load: the code lives in memory (and sessionStorage only if asked), not in React state.
let defaultTokens: TokenStore | null = null
let defaultClient: VoiceClient | null = null
function defaults() {
  defaultTokens ??= createTokenStore()
  const tokens = defaultTokens
  defaultClient ??= createVoiceClient({
    baseUrl: (import.meta.env.VITE_VOICE_API_URL as string | undefined) || DEFAULT_VOICE_API_URL,
    getToken: () => tokens.get(),
    newKey: () => ulid(),
    clientVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined,
  })
  return { tokens, client: defaultClient }
}

export interface VoicePanelProps {
  doc: ExchangeDoc
  send: (c: Command) => Promise<SendResult>
  busy: boolean
  lang: Lang
  /** Called after drafts are saved, e.g. to move to the Confirm step. */
  onSaved?: () => void
  initialMode?: VoiceMode
  client?: VoiceClient
  tokens?: TokenStore
  recorderEnv?: RecorderEnv
  speakEnv?: SpeakEnv
}

/**
 * C's voice panel. Speak (or type) the shop's numbers; the drafts are shown with what was
 * heard and saved as unconfirmed drafts. Nothing is confirmed here.
 */
export function VoicePanel(props: VoicePanelProps) {
  const { doc, send, busy, lang } = props
  const d = defaults()
  const tokens = props.tokens ?? d.tokens
  const client = props.client ?? d.client
  const [recEnv] = useState<RecorderEnv>(() => props.recorderEnv ?? browserRecorderEnv())
  const [spEnv] = useState<SpeakEnv>(() => props.speakEnv ?? browserSpeakEnv())

  const [mode, setMode] = useState<VoiceMode>(props.initialMode ?? (tokens.has() ? 'live' : 'demo'))
  const [hasToken, setHasToken] = useState(tokens.has())
  const [codeInput, setCodeInput] = useState('')
  const [remember, setRemember] = useState(false)
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(doc.lang === 'en' ? 'en-IN' : 'hi-IN')
  const [consentId, setConsentId] = useState<string | null>(null)
  const [cloudSpeech, setCloudSpeech] = useState(false)
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState<Phase>({ k: 'idle' })
  const [note, setNote] = useState<string | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const rec = useRef<Recording | null>(null)
  const recordable = canRecord(recEnv)

  // Countdown while recording; stop and drop the audio if the panel goes away.
  useEffect(() => {
    if (phase.k !== 'recording') return
    const id = setInterval(() => setElapsedMs((n) => n + 500), 500)
    return () => clearInterval(id)
  }, [phase.k])
  useEffect(() => () => rec.current?.cancel(), [])

  /** Throws away a recording in progress (mode changed, code forgotten, consent withdrawn). Nothing is sent. */
  function dropRecording() {
    if (!rec.current) return
    rec.current.cancel()
    rec.current = null
    setPhase({ k: 'idle' })
  }
  function chooseMode(m: VoiceMode) {
    if (m !== 'live') dropRecording()
    setMode(m)
  }

  const show = (r: ApiResult<VoiceResult>, sample = false) => setPhase(r.ok ? { k: 'result', r: r.value, sample } : { k: 'error', message: r.retryAfterS ? `${r.message} (${r.retryAfterS}s)` : r.message })

  function saveCode() {
    if (!tokens.set(codeInput, remember)) return setNote(T(lang, 'That does not look like a demo code.', 'यह डेमो कोड जैसा नहीं लगता।'))
    setCodeInput('')
    setHasToken(true)
    setMode('live')
    setNote(null)
  }
  function forgetCode() {
    tokens.forget()
    setHasToken(false)
    chooseMode('demo')
  }

  async function startRec() {
    setNote(null)
    if (!consentId) return setNote(T(lang, 'Ask the family first and tick the box.', 'पहले परिवार से पूछें और बॉक्स पर टिक करें।'))
    const r = await startRecording(recEnv, () => void finishRec())
    if (!r.ok) return setPhase({ k: 'error', message: RECORD_ERROR_TEXT[r.error][lang] })
    rec.current = r.rec
    setElapsedMs(0)
    setPhase({ k: 'recording' })
  }
  async function finishRec() {
    const current = rec.current
    if (!current) return
    if (!consentId) return dropRecording()
    rec.current = null
    const r = await current.stop()
    if (!r.ok) return setPhase({ k: 'error', message: RECORD_ERROR_TEXT[r.error][lang] })
    setPhase({ k: 'sending' })
    show(await client.extractAudio(r.blob, { lang: voiceLang, docRev: doc.rev, consentId }))
  }

  async function readTyped() {
    const text = typed.trim()
    if (!text) return
    if (mode === 'demo') return setNote(T(lang, 'Typed text needs the live service. In demo mode, pick a sample.', 'टाइप किया पाठ लाइव सेवा से पढ़ा जाता है। डेमो में नमूना चुनें।'))
    setPhase({ k: 'sending' })
    show(await client.extractText(text, doc.rev))
  }

  async function save(r: VoiceResult) {
    const out = toDraftSet(r, doc, { id: ulid(), now: new Date().toISOString() })
    if (!out.ok) {
      return setNote(
        out.reason === 'stale'
          ? T(lang, 'The exchange changed since this was heard. Please record again.', 'सुनने के बाद लेन-देन बदल गया। कृपया फिर से रिकॉर्ड करें।')
          : T(lang, 'Nothing to save.', 'सहेजने को कुछ नहीं है।'),
      )
    }
    const s = await send({ type: 'addDraftSet', draftSet: out.draftSet })
    if (!s.ok) return setNote(s.message)
    setNote(T(lang, 'Saved as drafts. Check and confirm each value on the Confirm step.', 'ड्राफ़्ट के रूप में सहेजा। पुष्टि वाले चरण में हर मान जाँचें और पुष्टि करें।'))
    setPhase({ k: 'idle' })
    props.onSaved?.()
  }

  async function readAloud(dr: VoiceDraft) {
    const text = `${KEY_LABEL[dr.key][lang]}: ${numberToWords(dr.value, lang, dr.unit)}`
    const out = await speak(text, lang === 'hi' ? 'hi-IN' : 'en-IN', spEnv, { consented: cloudSpeech, tts: mode === 'live' && hasToken ? client.tts : undefined })
    if (out === 'needs_consent') setNote(T(lang, 'This phone has no voice for this language. Tick "read aloud from the internet" to use one.', 'इस फ़ोन में इस भाषा की आवाज़ नहीं है। इंटरनेट से पढ़ने के लिए बॉक्स पर टिक करें।'))
    else if (out === 'unavailable') setNote(T(lang, 'Read-aloud is not available. Please read the values on screen.', 'पढ़कर सुनाना उपलब्ध नहीं है। कृपया स्क्रीन पर पढ़ें।'))
  }

  const secondsLeft = phase.k === 'recording' ? Math.max(0, Math.ceil((MAX_RECORD_MS - elapsedMs) / 1000)) : 0
  const working = phase.k === 'sending' || busy

  return (
    <section className="card" data-testid="voice-panel">
      <h3>{T(lang, 'Speak the numbers', 'अंक बोलकर भरें')}</h3>
      <p className="muted">
        {T(lang, 'Voice only suggests values. You check and confirm every one.', 'आवाज़ सिर्फ़ सुझाव देती है। हर मान आप जाँचकर पुष्टि करते हैं।')}
      </p>

      <div className="field inline">
        <label>
          <input type="radio" name="voice-mode" checked={mode === 'demo'} onChange={() => chooseMode('demo')} data-testid="mode-demo" /> {T(lang, 'Demo (samples, no internet)', 'डेमो (नमूने, बिना इंटरनेट)')}
        </label>
        <label>
          <input type="radio" name="voice-mode" checked={mode === 'live'} disabled={!hasToken} onChange={() => chooseMode('live')} data-testid="mode-live" /> {T(lang, 'Live', 'लाइव')}
        </label>
      </div>

      {!hasToken ? (
        <div className="field">
          <label htmlFor="voice-code">{T(lang, 'Demo code (from the team)', 'डेमो कोड (टीम से)')}</label>
          <input id="voice-code" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} value={codeInput} onChange={(e) => setCodeInput(e.target.value)} data-testid="voice-code" />
          <label className="field inline">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {T(lang, 'Remember until this tab closes', 'यह टैब बंद होने तक याद रखें')}
          </label>
          <button type="button" className="secondary" onClick={saveCode} disabled={!codeInput}>
            {T(lang, 'Use code', 'कोड लगाएँ')}
          </button>
        </div>
      ) : (
        <button type="button" className="link" onClick={forgetCode} data-testid="voice-forget">
          {T(lang, 'Forget demo code', 'डेमो कोड भूल जाएँ')}
        </button>
      )}

      {mode === 'demo' ? (
        <div className="field" data-testid="demo-samples">
          <span>{T(lang, 'Pick a sample sentence:', 'एक नमूना वाक्य चुनें:')}</span>
          {DEMO_IDS.map((id) => (
            <button key={id} type="button" className="secondary" disabled={working} onClick={() => show(demoResult(id, doc.rev), true)}>
              {demoLabel(id, lang)}
            </button>
          ))}
        </div>
      ) : (
        <>
          <label className="field">
            {T(lang, 'Language spoken', 'बोली जाने वाली भाषा')}
            <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}>
              <option value="hi-IN">हिंदी / Hinglish</option>
              <option value="en-IN">English (India)</option>
            </select>
          </label>
          <label className="field inline">
            <input type="checkbox" checked={consentId !== null} onChange={(e) => {
                if (!e.target.checked) dropRecording()
                setConsentId(e.target.checked ? ulid() : null)
              }} data-testid="voice-consent" />
            {T(
              lang,
              'The family agrees: this recording is sent to a speech service to turn it into text. It is not kept.',
              'परिवार सहमत है: यह रिकॉर्डिंग टेक्स्ट बनाने के लिए एक सेवा को भेजी जाएगी। इसे रखा नहीं जाता।',
            )}
          </label>
          {!recordable && <p className="warn">{RECORD_ERROR_TEXT.unsupported[lang]}</p>}
          {phase.k === 'recording' ? (
            <button type="button" className="secondary" onClick={() => void finishRec()} data-testid="voice-stop">
              {T(lang, `Stop (${secondsLeft}s left)`, `रोकें (${secondsLeft} सेकंड बाक़ी)`)}
            </button>
          ) : (
            <button type="button" className="secondary" disabled={!recordable || working} onClick={() => void startRec()} data-testid="voice-record">
              {T(lang, 'Record', 'रिकॉर्ड करें')}
            </button>
          )}
          <label className="field">
            {T(lang, 'Or type what the shop said', 'या दुकान ने जो कहा वह टाइप करें')}
            <textarea rows={2} maxLength={1000} value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="voice-typed" />
          </label>
          <button type="button" className="secondary" disabled={working || !typed.trim()} onClick={() => void readTyped()}>
            {T(lang, 'Read typed text', 'टाइप किया पाठ पढ़ें')}
          </button>
          <label className="field inline">
            <input type="checkbox" checked={cloudSpeech} onChange={(e) => setCloudSpeech(e.target.checked)} />
            {T(lang, 'If this phone has no voice, read aloud from the internet', 'फ़ोन में आवाज़ न हो तो इंटरनेट से पढ़कर सुनाएँ')}
          </label>
        </>
      )}

      {phase.k === 'sending' && <p className="muted">{T(lang, 'Listening to the recording…', 'रिकॉर्डिंग सुनी जा रही है…')}</p>}
      {phase.k === 'error' && <p className="error" role="alert">{phase.message}</p>}
      {note && <p className="warn" role="status">{note}</p>}

      {phase.k === 'result' && <Result r={phase.r} sample={phase.sample} doc={doc} lang={lang} busy={working} onSave={() => void save(phase.r)} onRead={(dr) => void readAloud(dr)} />}
    </section>
  )
}

function Result({ r, sample, doc, lang, busy, onSave, onRead }: { r: VoiceResult; sample: boolean; doc: ExchangeDoc; lang: Lang; busy: boolean; onSave: () => void; onRead: (d: VoiceDraft) => void }) {
  return (
    <div data-testid="voice-result">
      {sample && <p className="warn">{T(lang, 'Sample sentence — these numbers are not from this shop.', 'नमूना वाक्य — ये अंक इस दुकान के नहीं हैं।')}</p>}
      <p>
        <strong>{T(lang, 'Heard:', 'सुना गया:')}</strong> “{r.transcript}”
      </p>
      {r.drafts.length === 0 && <p className="warn">{T(lang, 'No values could be taken from this. Please type them.', 'इससे कोई मान नहीं मिला। कृपया टाइप करें।')}</p>}
      {r.drafts.map((dr) => {
        const fields = matchFields(dr, doc)
        return (
          <div key={dr.id} className={dr.status === 'ready' ? 'card' : 'card warn-card'} data-testid={`draft-${dr.id}`} data-status={dr.status}>
            <div>
              <strong>{KEY_LABEL[dr.key][lang]}</strong>
              {dr.side && ` · ${dr.side === 'old' ? T(lang, 'old', 'पुराना') : T(lang, 'new', 'नया')}`}: {dr.unit === 'rupees' ? '₹' : ''}
              {formatIndian(dr.value)}
              {dr.unit === 'grams' ? ' g' : dr.unit === 'pct' ? '%' : ''}
              {dr.basis && ` ${T(lang, `per ${dr.basis.perGrams} g`, `प्रति ${dr.basis.perGrams} ग्राम`)}`}
            </div>
            <div className="muted">{numberToWords(dr.value, lang, dr.unit)}</div>
            <div className="muted">
              {T(lang, 'From:', 'यहाँ से:')} “{dr.sourceText}” · {STATUS_TEXT[dr.status][lang]}
            </div>
            {dr.issues.length > 0 && (
              <ul>
                {dr.issues.map((i) => (
                  <li key={i}>{ISSUE_TEXT[i]?.[lang] ?? i}</li>
                ))}
              </ul>
            )}
            {fields.length === 0 && dr.key !== 'rate.price' && <p className="muted">{T(lang, 'Add this piece or term first; then pick this draft.', 'पहले यह गहना या शर्त जोड़ें; फिर यह ड्राफ़्ट चुनें।')}</p>}
            {fields.length > 1 && <p className="muted">{T(lang, 'Several pieces match: you will choose which one.', 'कई गहने मेल खाते हैं: आप चुनेंगे कौन सा।')}</p>}
            <button type="button" className="link" onClick={() => onRead(dr)}>
              {T(lang, 'Read aloud', 'पढ़कर सुनाएँ')}
            </button>
          </div>
        )
      })}
      {r.dropped > 0 && <p className="warn">{T(lang, `${r.dropped} value(s) could not be shown. Please type them.`, `${r.dropped} मान दिखाए नहीं जा सके। कृपया टाइप करें।`)}</p>}
      {r.refused.length > 0 && (
        <p className="warn">
          {T(lang, 'Could not read:', 'पढ़ा नहीं जा सका:')} {r.refused.map((x) => `“${x.text}”`).join(', ')}
        </p>
      )}
      {r.unused.length > 0 && (
        <p className="muted">
          {T(lang, 'Not used:', 'इस्तेमाल नहीं हुआ:')} {r.unused.map((x) => `“${x.text}”`).join(', ')}
        </p>
      )}
      {r.drafts.length > 0 && (
        <button type="button" className="secondary" disabled={busy} onClick={onSave} data-testid="voice-save">
          {sample ? T(lang, 'Save sample drafts (not confirmed)', 'नमूना ड्राफ़्ट सहेजें (पुष्टि नहीं)') : T(lang, 'Save as drafts (not confirmed)', 'ड्राफ़्ट के रूप में सहेजें (पुष्टि नहीं)')}
        </button>
      )}
    </div>
  )
}
