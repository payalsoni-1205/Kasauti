/**
 * Demo mode (C10): the same screens with fixed samples. No network, no microphone, no credits.
 * Used when the service is off, the code is not entered, or the venue has no internet.
 */
import { parseExtraction, type ApiResult, type VoiceResult } from './api'
import { DEMO_SAMPLES } from './fixtures'

export type VoiceMode = 'live' | 'demo'

export const DEMO_IDS = DEMO_SAMPLES.map((s) => s.id)

/** The sample's drafts, stamped for this doc's rev, through the same checks as a live answer. */
export function demoResult(id: string, docRev: number): ApiResult<VoiceResult> {
  const s = DEMO_SAMPLES.find((x) => x.id === id)
  if (!s) return { ok: false, code: 'not_found', message: 'No such sample.' }
  return parseExtraction({ ok: true, docRev, transcript: s.transcript, languageCode: s.languageCode, drafts: s.drafts, unused: s.unused, asks: s.asks, refused: s.refused, mapper: 'rules' })
}

export function demoLabel(id: string, lang: 'hi' | 'en'): string {
  return DEMO_SAMPLES.find((x) => x.id === id)?.label[lang] ?? id
}
