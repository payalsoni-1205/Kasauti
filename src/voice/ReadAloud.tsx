import { useState } from 'react'
import type { VoiceClient } from './api'
import { cloudSpeechConsent, voiceDefaults } from './defaults'
import { browserSpeakEnv, speak, speakAll, stopSpeaking, type SpeakEnv } from './speak'

type Lang = 'hi' | 'en'
const T = (lang: Lang, en: string, hi: string) => (lang === 'hi' ? hi : en)

export interface ReadAloudProps {
  /** What to say, in order. For the breakdown: A's `explain(...).lines.map((l) => l.speech)`. */
  texts: string[]
  lang: Lang
  speakEnv?: SpeakEnv
  client?: VoiceClient
  /** Cloud fallback for one line at a time. Defaults to the consent ticked in the voice panel. */
  cloudConsented?: boolean
}

/**
 * C8: read the breakdown aloud. "Read all" uses only the phone's own voice (free, nothing sent).
 * If the phone has no voice for the language, each line has its own button, which may use the
 * cloud voice only if the family agreed. The text on screen is always the reference.
 */
export function ReadAloud({ texts, lang, speakEnv, client, cloudConsented }: ReadAloudProps) {
  const [env] = useState<SpeakEnv>(() => speakEnv ?? browserSpeakEnv())
  const [note, setNote] = useState<string | null>(null)
  const [perLine, setPerLine] = useState(false)
  const voiceLang = lang === 'hi' ? 'hi-IN' : 'en-IN'
  const lines = texts.map((t) => t.trim()).filter(Boolean)
  if (lines.length === 0) return null

  async function all() {
    setNote(null)
    const r = await speakAll(lines, voiceLang, env)
    if (r !== 'phone') {
      setPerLine(true)
      setNote(T(lang, 'This phone has no voice for this language. Use the buttons below, or read on screen.', 'इस फ़ोन में इस भाषा की आवाज़ नहीं है। नीचे के बटन इस्तेमाल करें, या स्क्रीन पर पढ़ें।'))
    }
  }

  async function one(text: string) {
    setNote(null)
    const c = client ?? voiceDefaults().client
    const tokenSet = client !== undefined || voiceDefaults().tokens.has()
    const r = await speak(text, voiceLang, env, { consented: cloudConsented ?? cloudSpeechConsent.get(), tts: tokenSet ? c.tts : undefined })
    if (r === 'needs_consent') setNote(T(lang, 'To hear it from the internet, tick "read aloud from the internet" in the voice panel.', 'इंटरनेट से सुनने के लिए आवाज़ वाले हिस्से में "इंटरनेट से पढ़कर सुनाएँ" पर टिक करें।'))
    else if (r === 'unavailable') setNote(T(lang, 'Read-aloud is not available. Please read on screen.', 'पढ़कर सुनाना उपलब्ध नहीं है। कृपया स्क्रीन पर पढ़ें।'))
  }

  return (
    <div className="card" data-testid="read-aloud">
      <button type="button" className="secondary" onClick={() => void all()} data-testid="read-all">
        {T(lang, 'Read the breakdown aloud', 'हिसाब पढ़कर सुनाएँ')}
      </button>
      <button type="button" className="link" onClick={() => stopSpeaking(env)} data-testid="read-stop">
        {T(lang, 'Stop', 'रोकें')}
      </button>
      {note && <p className="warn" role="status">{note}</p>}
      {perLine && (
        <ol data-testid="read-lines">
          {lines.map((t, i) => (
            <li key={i}>
              <button type="button" className="link" onClick={() => void one(t)}>
                {T(lang, `Read line ${i + 1}`, `पंक्ति ${i + 1} सुनें`)}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
