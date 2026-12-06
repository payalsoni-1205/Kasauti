import { ulid } from 'ulid'
import { createVoiceClient, DEFAULT_VOICE_API_URL, type VoiceClient } from './api'
import { createTokenStore, type TokenStore } from './token'

// One per page load: the code lives in memory (and sessionStorage only if asked), not in React state.
let tokens: TokenStore | null = null
let client: VoiceClient | null = null
/** Cloud read-aloud consent, shared by the voice panel and the breakdown read-aloud. Memory only. */
let cloudSpeech = false

export function voiceDefaults(): { tokens: TokenStore; client: VoiceClient } {
  tokens ??= createTokenStore()
  const t = tokens
  client ??= createVoiceClient({
    baseUrl: (import.meta.env.VITE_VOICE_API_URL as string | undefined) || DEFAULT_VOICE_API_URL,
    getToken: () => t.get(),
    newKey: () => ulid(),
    clientVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined,
  })
  return { tokens: t, client }
}

export const cloudSpeechConsent = {
  get: () => cloudSpeech,
  set: (v: boolean) => {
    cloudSpeech = v
  },
}
