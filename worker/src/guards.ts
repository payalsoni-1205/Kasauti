/**
 * Best-effort abuse controls held in memory. Cloudflare may run several instances of the worker,
 * and an instance can restart at any time, so these limits apply per instance only.
 * They are NOT a guarantee of exactly-once processing or a hard quota. C7.2 adds Cloudflare rate-limit bindings in
 * front of paid calls (per location, eventually consistent: also not a quota). Whether the providers offer a real
 * spending cap is checked in their dashboards; none of these layers is a verified global spending limit.
 */

export const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

export class RateLimiter {
  private hits = new Map<string, number[]>()
  private all: number[] = []
  constructor(
    readonly perClientPerMin = 6,
    readonly globalPerMin = 30,
    readonly maxClients = 5000,
  ) {}

  /** Returns seconds to wait, or 0 if allowed (and records the hit). */
  take(client: string, now = Date.now()): number {
    const cut = now - 60_000
    this.all = this.all.filter((t) => t > cut)
    const mine = (this.hits.get(client) ?? []).filter((t) => t > cut)
    const waitFor = (list: number[], limit: number) => (list.length >= limit ? Math.ceil((list[list.length - limit]! - cut) / 1000) : 0)
    const wait = Math.max(waitFor(mine, this.perClientPerMin), waitFor(this.all, this.globalPerMin))
    if (wait > 0) return Math.max(1, wait)
    mine.push(now)
    this.all.push(now)
    if (!this.hits.has(client) && this.hits.size >= this.maxClients) {
      const oldest = this.hits.keys().next().value
      if (oldest !== undefined) this.hits.delete(oldest)
    }
    this.hits.set(client, mine)
    return 0
  }

  /** Gives back the most recent hit (used when the answer was a replay that cost no provider call). */
  refund(client: string) {
    const mine = this.hits.get(client)
    const t = mine?.pop()
    if (t === undefined) return
    const i = this.all.lastIndexOf(t)
    if (i >= 0) this.all.splice(i, 1)
  }
}

export interface StoredResponse {
  status: number
  body: string
}

type Entry = { state: 'in_flight'; at: number } | { state: 'done'; at: number; audioHash: string; response: StoredResponse }

export class IdempotencyStore {
  private map = new Map<string, Entry>()
  constructor(
    readonly ttlMs = 60_000,
    readonly maxEntries = 1000,
  ) {}

  private sweep(now: number) {
    for (const [k, e] of this.map) if (now - e.at > this.ttlMs) this.map.delete(k)
    while (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }

  get(key: string, now = Date.now()): Entry | undefined {
    const e = this.map.get(key)
    if (e && now - e.at > this.ttlMs) {
      this.map.delete(key)
      return undefined
    }
    return e
  }

  /** Claims the key. Returns false if another request already holds it. */
  begin(key: string, now = Date.now()): boolean {
    if (this.get(key, now)) return false
    this.sweep(now)
    this.map.set(key, { state: 'in_flight', at: now })
    return true
  }

  /** Only successful and final answers are kept for replay; retryable failures release the key. */
  finish(key: string, audioHash: string, response: StoredResponse, keep: boolean, now = Date.now()) {
    if (keep) this.map.set(key, { state: 'done', at: now, audioHash, response })
    else this.map.delete(key)
  }
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** Reads a request body but stops (and reports overflow) after `limit` bytes. Never buffers more. */
export async function readCapped(req: Request, limit: number): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) }
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel().catch(() => {})
      return { ok: false }
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.byteLength
  }
  return { ok: true, bytes: out }
}
