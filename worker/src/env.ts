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
  /** "true" runs Lyzr in shadow mode after answering (C4.3). Never changes drafts. */
  LYZR_SHADOW?: string
  /** Shadow-mode Lyzr calls allowed per hour per instance (credit guard). Default 20, max 500. */
  LYZR_SHADOW_MAX_PER_HOUR?: string
}
