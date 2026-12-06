/**
 * Read a value aloud (C9).
 *
 * Phone first: the browser's own voice (speechSynthesis) costs nothing and sends nothing.
 * Only if the phone has no voice for the language, and the family has agreed to it, the text
 * is sent to the worker's /v1/tts. Otherwise the screen says "read the values on screen".
 */
import type { ApiResult } from './api'
import type { VoiceLang } from './api'

export interface SynthLike {
  getVoices(): { lang: string; name: string; localService?: boolean }[]
  speak(u: SpeechSynthesisUtterance): void
  cancel(): void
}

export interface SpeakEnv {
  synth?: SynthLike | null
  makeUtterance?: (text: string) => SpeechSynthesisUtterance
  /** Plays cloud audio. Returns when playback started or failed. */
  play?: (audio: Blob) => Promise<boolean>
}

export type SpeakOutcome = 'phone' | 'cloud' | 'needs_consent' | 'unavailable'

/** The phone voice to use: exact language first (hi-IN), then any of that language (hi), local voices preferred. */
export function pickVoice<V extends { lang: string; localService?: boolean }>(voices: V[], lang: VoiceLang): V | null {
  const want = lang.toLowerCase()
  const base = want.slice(0, 2)
  const norm = (v: V) => v.lang.toLowerCase().replace('_', '-')
  const rank = (v: V) => (norm(v) === want ? 0 : norm(v).startsWith(`${base}-`) || norm(v) === base ? 1 : 9) * 2 + (v.localService === false ? 1 : 0)
  const ok = voices.filter((v) => rank(v) < 18).sort((a, b) => rank(a) - rank(b))
  return ok[0] ?? null
}

export function browserSpeakEnv(): SpeakEnv {
  const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null
  return {
    synth,
    makeUtterance: typeof SpeechSynthesisUtterance !== 'undefined' ? (t) => new SpeechSynthesisUtterance(t) : undefined,
    play: async (blob) => {
      const url = URL.createObjectURL(blob)
      const a = new Audio(url)
      a.onended = () => URL.revokeObjectURL(url)
      a.onerror = () => URL.revokeObjectURL(url)
      try {
        await a.play()
        return true
      } catch {
        URL.revokeObjectURL(url)
        return false
      }
    },
  }
}

export async function speak(
  text: string,
  lang: VoiceLang,
  env: SpeakEnv,
  cloud: { consented: boolean; tts?: (text: string, lang: VoiceLang) => Promise<ApiResult<Blob>> },
  opts: { queue?: boolean; phoneOnly?: boolean } = {},
): Promise<SpeakOutcome> {
  const t = text.trim()
  if (!t) return 'unavailable'
  const synth = env.synth
  if (synth && env.makeUtterance) {
    let voices: ReturnType<SynthLike['getVoices']> = []
    try {
      voices = synth.getVoices()
    } catch {
      voices = []
    }
    const v = pickVoice(voices, lang)
    if (v) {
      const u = env.makeUtterance(t)
      u.lang = v.lang
      u.voice = v as SpeechSynthesisVoice
      u.rate = 0.9
      if (!opts.queue) synth.cancel()
      synth.speak(u)
      return 'phone'
    }
  }
  if (opts.phoneOnly || !cloud.tts || !env.play) return 'unavailable'
  if (!cloud.consented) return 'needs_consent'
  const r = await cloud.tts(t, lang)
  if (!r.ok) return 'unavailable'
  return (await env.play(r.value)) ? 'cloud' : 'unavailable'
}

/** Stops phone speech now (cloud audio ends by itself; clips are one line long). */
export function stopSpeaking(env: SpeakEnv): void {
  try {
    env.synth?.cancel()
  } catch {
    // ignore
  }
}

/**
 * Reads several sentences in order on the phone's own voice. Never uses the cloud: a whole
 * breakdown would be many paid clips. Returns 'phone', or 'unavailable' (then read line by line).
 */
export async function speakAll(texts: string[], lang: VoiceLang, env: SpeakEnv): Promise<SpeakOutcome> {
  const list = texts.map((t) => t.trim()).filter(Boolean)
  if (list.length === 0) return 'unavailable'
  stopSpeaking(env)
  for (const t of list) {
    const r = await speak(t, lang, env, { consented: false }, { queue: true, phoneOnly: true })
    if (r !== 'phone') return 'unavailable'
  }
  return 'phone'
}
