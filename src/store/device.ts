/**
 * Device-level storage helpers: persistent storage (FM-3) and the
 * single-writer tab lock (Web Locks).
 */

export type PersistStatus = 'persisted' | 'not_persisted' | 'unsupported'

/** Ask the browser not to evict our data. Call once, on the first save. */
export async function requestPersistentStorage(): Promise<PersistStatus> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined
  if (!storage?.persist) return 'unsupported'
  if (await storage.persisted()) return 'persisted'
  return (await storage.persist()) ? 'persisted' : 'not_persisted'
}

export async function persistStatus(): Promise<PersistStatus> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined
  if (!storage?.persisted) return 'unsupported'
  return (await storage.persisted()) ? 'persisted' : 'not_persisted'
}

/**
 * Waits for the single-writer lock (Web Locks) and holds it until `release()`.
 * Waiting (instead of giving up at once) means:
 *  - React's development double-start does not lock the app out of itself, and
 *  - when the other tab closes, this tab gets the lock on its own.
 * `onBlocked` fires if the lock is not free within `blockedAfterMs` (another tab has it).
 * Abort `signal` to stop waiting. Browsers without Web Locks get the lock at once;
 * rev compare-and-swap still protects writes.
 */
export function acquireWriterLock(opts: { signal?: AbortSignal; onBlocked?: () => void; blockedAfterMs?: number; name?: string } = {}): Promise<{ release: () => void } | null> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks) return Promise.resolve({ release: () => {} })

  return new Promise((resolve) => {
    let granted = false
    const timer = setTimeout(() => {
      if (!granted) opts.onBlocked?.()
    }, opts.blockedAfterMs ?? 1000)

    const req: LockOptions = opts.signal ? { mode: 'exclusive', signal: opts.signal } : { mode: 'exclusive' }
    locks
      .request(opts.name ?? 'kasauti-writer', req, () => {
        granted = true
        clearTimeout(timer)
        return new Promise<void>((done) => resolve({ release: done }))
      })
      .catch(() => {
        // Aborted while waiting.
        clearTimeout(timer)
        resolve(null)
      })
  })
}
