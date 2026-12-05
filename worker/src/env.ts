export interface Env {
  EXTRACTION_ENABLED?: string
  ALLOWED_ORIGINS?: string
  SARVAM_API_KEY?: string
  LYZR_API_KEY?: string
  LYZR_AGENT_ID?: string
  DEMO_TOKEN?: string
  DEMO_TOKEN_EXPIRES_AT?: string
  /** "true" sends GOLD_KEYTERMS to Sarvam. */
  STT_KEYTERMS?: string
}
