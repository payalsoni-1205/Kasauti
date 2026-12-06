/** C's voice module (C5 client, C9 read-aloud, C10 demo + adapter). B mounts <VoicePanel/>. */
export { VoicePanel, type VoicePanelProps } from './VoicePanel'
export { createVoiceClient, parseExtraction, DEFAULT_VOICE_API_URL, type VoiceClient, type VoiceDraft, type VoiceResult, type VoiceLang } from './api'
export { toDraftSet, matchFields } from './adapter'
export { createTokenStore } from './token'
export { ReadAloud, type ReadAloudProps } from './ReadAloud'
export { speak, speakAll, stopSpeaking } from './speak'
