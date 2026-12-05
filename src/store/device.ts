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
 * Holds the writer lock for this tab until `release()` is called.
 * Returns null if another tab already holds it ("open in another tab").
 * Browsers without Web Locks get a lock that always succeeds; rev CAS still protects writes.
 */
export async function acquireWriterLock(name = 'kasauti-writer'): Promise<{ release: () => void } | null> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks) return { release: () => {} }

  return new Promise((resolve) => {
    void locks.request(name, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(null)
        return
      }
      return new Promise<void>((done) => resolve({ release: done }))
    })
  })
}
