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
  /** C6 kill switch for /v1/tts: exactly "true" turns it on. */
  TTS_ENABLED?: string
  /** Sarvam TTS calls allowed per hour per instance (cache hits are free). Default 60, max 1000. */
  TTS_MAX_PER_HOUR?: string
  /**
   * C7.2 Cloudflare rate-limit bindings (wrangler.toml [[ratelimits]]): counted per Cloudflare location, eventually
   * consistent — a backstop, not a global quota. Missing → paid calls (Sarvam STT/TTS, Lyzr) are refused.
   */
  RL_EXTRACT_CLIENT?: RateLimit
  RL_EXTRACT_ALL?: RateLimit
  RL_TTS_CLIENT?: RateLimit
  RL_TTS_ALL?: RateLimit
}
