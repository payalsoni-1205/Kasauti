/**
 * C4.2 — Lyzr as a field mapper, behind the deterministic validator.
 *
 * Lyzr receives eligible candidates (id, spoken text, unit, nearby words) and the allowed field keys, and may only
 * answer {mappings: [{candidateId, fieldId}], clarifications, warnings}. Its answer is parsed strictly here and then
 * goes through buildDrafts like the rule mapper's. clarifications / warnings are free text from a model: they are
 * counted, never shown to the family and never logged.
 *
 * Used only in shadow mode (C4.3, `LYZR_SHADOW=true`): it never changes the drafts the family sees.
 */
import type { Env } from '../env'
import { FIELD_KEYS } from './fields'
import { readBounded, TIMED_OUT, withDeadline } from '../net'

export const LYZR_URL = 'https://agent-prod.studio.lyzr.ai/v3/inference/chat/'
export const LYZR_TIMEOUT_MS = 8000
export const MAX_RESPONSE_BYTES = 32 * 1024
export const MAX_CANDIDATES = 40

export interface LyzrCandidate { id: string; text: string; unit: string | null; context: string }
export interface LyzrUsage { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null }
export type LyzrResult =
  | { ok: true; mappings: { candidateId: string; fieldId: string }[]; notes: number; ms: number; skipped?: true; usage?: LyzrUsage }
  | { ok: false; reason: LyzrFailure; ms: number; status?: number }
export type LyzrFailure = 'not_configured' | 'too_many_candidates' | 'timeout' | 'network' | 'rate_limited' | 'http_error' | 'too_large' | 'not_json' | 'bad_shape'

/** The message sent to the agent. Only the transcript and candidates of THIS request; nothing about the family. */
export function lyzrMessage(transcript: string, candidates: LyzrCandidate[]): string {
  return JSON.stringify({ transcript, candidates, allowedKeys: FIELD_KEYS })
}

const ID_RE = /^[qz]\d{1,3}$/

/**
 * Strict parser for the agent's reply. Accepts the reply as an object, or as a JSON string (Lyzr returns the model
 * text in `response`). Anything off-schema → bad_shape, and the caller falls back to rules.
 */
export function parseLyzrReply(raw: unknown, candidateIds: ReadonlySet<string>): { mappings: { candidateId: string; fieldId: string }[]; notes: number } | null {
  let body: unknown = raw
  if (body && typeof body === 'object' && 'response' in (body as Record<string, unknown>)) body = (body as Record<string, unknown>).response
  if (typeof body === 'string') {
    const s = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    try { body = JSON.parse(s) } catch { return null }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const o = body as Record<string, unknown>
  const allowedTop = new Set(['mappings', 'clarifications', 'warnings'])
  if (Object.keys(o).some((k) => !allowedTop.has(k))) return null
  if (!Array.isArray(o.mappings) || o.mappings.length > MAX_CANDIDATES) return null
  const mappings: { candidateId: string; fieldId: string }[] = []
  const seen = new Set<string>()
  for (const m of o.mappings) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null
    const keys = Object.keys(m)
    if (keys.length !== 2 || !keys.includes('candidateId') || !keys.includes('fieldId')) return null
    const { candidateId, fieldId } = m as Record<string, unknown>
    if (typeof candidateId !== 'string' || typeof fieldId !== 'string') return null
    if (!ID_RE.test(candidateId) || !candidateIds.has(candidateId)) return null
    if (!(FIELD_KEYS as readonly string[]).includes(fieldId)) return null
    if (seen.has(candidateId)) return null // one candidate, one field: a repeated id means the reply is unreliable
    seen.add(candidateId)
    mappings.push({ candidateId, fieldId })
  }
  const notes = (Array.isArray(o.clarifications) ? o.clarifications.length : 0) + (Array.isArray(o.warnings) ? o.warnings.length : 0)
  return { mappings, notes }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** One call, one fresh session. Never throws; never logs the transcript, the key or the reply text. */
export async function callLyzr(
  env: Pick<Env, 'LYZR_API_KEY' | 'LYZR_AGENT_ID'>,
  transcript: string,
  candidates: LyzrCandidate[],
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; sessionId?: string; now?: () => number } = {},
): Promise<LyzrResult> {
  const now = opts.now ?? Date.now
  const t0 = now()
  const ms = () => now() - t0
  if (!env.LYZR_API_KEY || !env.LYZR_AGENT_ID) return { ok: false, reason: 'not_configured', ms: 0 }
  if (candidates.length > MAX_CANDIDATES) return { ok: false, reason: 'too_many_candidates', ms: 0 }
  // Nothing to map: do not call the provider (no latency, no credits).
  if (candidates.length === 0) return { ok: true, mappings: [], notes: 0, ms: 0, skipped: true }
  const session = opts.sessionId ?? `${env.LYZR_AGENT_ID}-${crypto.randomUUID()}`
  // One deadline for the whole call, settled even if the transport ignores the abort signal (R12-B02).
  const r = await withDeadline<LyzrResult>(opts.timeoutMs ?? LYZR_TIMEOUT_MS, async (signal) => {
    try {
      const res = await (opts.fetchImpl ?? fetch)(LYZR_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.LYZR_API_KEY! },
        body: JSON.stringify({ user_id: 'kasauti-worker', agent_id: env.LYZR_AGENT_ID, session_id: session, message: lyzrMessage(transcript, candidates) }),
        signal,
      })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {}) // provider error bodies are never read or passed on
        return { ok: false, reason: res.status === 429 ? 'rate_limited' : 'http_error', status: res.status, ms: ms() }
      }
      const text = await readBounded(res, MAX_RESPONSE_BYTES)
      if (text === null) return { ok: false, reason: 'too_large', ms: ms() }
      let json: unknown
      try { json = JSON.parse(text) } catch { return { ok: false, reason: 'not_json', ms: ms() } }
      const parsed = parseLyzrReply(json, new Set(candidates.map((c) => c.id)))
      if (!parsed) return { ok: false, reason: 'bad_shape', ms: ms() }
      const j = json as Record<string, unknown>
      const usage = { promptTokens: num(j.prompt_tokens), completionTokens: num(j.completion_tokens), totalTokens: num(j.total_tokens) }
      return { ok: true, ...parsed, ms: ms(), usage }
    } catch {
      return { ok: false, reason: signal.aborted ? 'timeout' : 'network', ms: ms() }
    }
  })
  return r === TIMED_OUT ? { ok: false, reason: 'timeout', ms: ms() } : r
}
