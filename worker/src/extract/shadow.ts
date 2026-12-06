/**
 * C4.3 shadow mode: run Lyzr next to the rule mapper and record how they compare — WITHOUT changing the drafts the
 * family sees and without delaying the response (the worker runs it after answering, via waitUntil).
 *
 * The metrics line has counts only: no transcript, no values, no reply text, no key.
 */
import { parseQuantities } from '../numbers'
import type { Env } from '../env'
import { candidatesFor } from '.'
import { callLyzr } from './lyzr'
import { buildDrafts, isEligible } from './validate'
import { ruleAssign } from './rules'

export interface ShadowMetrics {
  event: 'lyzr_shadow'
  requestId: string
  candidates: number
  outcome: string
  ms: number
  httpStatus?: number
  /** Lyzr vs rule mapper, per candidate. */
  agree: number
  differ: number
  lyzrOnly: number
  rulesOnly: number
  /** Lyzr mappings the validator refused, by reason. */
  rejected: Record<string, number>
  readyRules: number
  readyLyzr: number
  notes: number
  tokens?: { prompt: number | null; completion: number | null; total: number | null }
}

export const shadowEnabled = (env: Env) => env.LYZR_SHADOW === 'true'

export async function lyzrShadow(env: Env, transcript: string, requestId: string, fetchImpl?: typeof fetch): Promise<ShadowMetrics> {
  const p = parseQuantities(transcript)
  const cands = candidatesFor(transcript)
  const rules = ruleAssign(p, p.quantities.filter(isEligible)).assignments
  const base: ShadowMetrics = { event: 'lyzr_shadow', requestId, candidates: cands.length, outcome: 'ok', ms: 0, agree: 0, differ: 0, lyzrOnly: 0, rulesOnly: 0, rejected: {}, readyRules: 0, readyLyzr: 0, notes: 0 }
  base.readyRules = buildDrafts(p, rules, 'rules').drafts.filter((d) => d.status === 'ready').length
  const r = await callLyzr(env, transcript, cands, { fetchImpl })
  base.ms = r.ms
  if (!r.ok) return { ...base, outcome: r.reason, ...(r.status ? { httpStatus: r.status } : {}) }
  if (r.skipped) return { ...base, outcome: 'skipped_no_candidates' }
  const ruleMap = new Map(rules.map((a) => [a.candidateId, a.fieldId]))
  const lyzrMap = new Map(r.mappings.map((a) => [a.candidateId, a.fieldId]))
  for (const c of cands) {
    const a = ruleMap.get(c.id), b = lyzrMap.get(c.id)
    if (a && b) {
      if (a === b) base.agree++
      else base.differ++
    } else if (b) base.lyzrOnly++
    else if (a) base.rulesOnly++
  }
  const built = buildDrafts(p, r.mappings, 'lyzr')
  for (const u of built.unused) if (lyzrMap.has(u.candidateId)) base.rejected[u.reason] = (base.rejected[u.reason] ?? 0) + 1
  base.readyLyzr = built.drafts.filter((d) => d.status === 'ready').length
  base.notes = r.notes
  if (r.usage) base.tokens = { prompt: r.usage.promptTokens, completion: r.usage.completionTokens, total: r.usage.totalTokens }
  return base
}
