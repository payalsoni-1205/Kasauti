/**
 * The demo code (token) for the voice service.
 *
 * - Typed in by the person at the demo; never built into the app, never put in a URL.
 * - Kept in memory. Only if the person ticks "remember in this tab" is it also kept in
 *   sessionStorage, which the browser clears when the tab closes. Never localStorage.
 * - "Forget" removes it from both.
 */
const KEY = 'kasauti.voiceCode'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function session(): Store | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

/** A plausible code: 16–256 visible characters, no spaces. Checked by the worker, not here. */
export function looksLikeToken(s: string): boolean {
  return /^[\x21-\x7e]{16,256}$/.test(s)
}

export function createTokenStore(store: Store | null = session()) {
  let memory: string | null = null
  try {
    const saved = store?.getItem(KEY) ?? null
    if (saved && looksLikeToken(saved)) memory = saved
  } catch {
    // Storage blocked (private mode): memory only.
  }
  return {
    get: (): string | null => memory,
    has: (): boolean => memory !== null,
    /** Returns false (and keeps nothing) for something that cannot be a code. */
    set(raw: string, rememberInTab: boolean): boolean {
      const v = raw.trim()
      if (!looksLikeToken(v)) return false
      memory = v
      try {
        if (rememberInTab) store?.setItem(KEY, v)
        else store?.removeItem(KEY)
      } catch {
        // ignore: memory still works
      }
      return true
    },
    forget(): void {
      memory = null
      try {
        store?.removeItem(KEY)
      } catch {
        // ignore
      }
    },
  }
}
export type TokenStore = ReturnType<typeof createTokenStore>
