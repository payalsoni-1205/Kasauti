import { describe, expect, it } from 'vitest'
import { createTokenStore, looksLikeToken } from './token'

const T = 'demo-token-ABCDEFGHIJKLMNOP'
function mem() {
  const m = new Map<string, string>()
  return { m, store: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
}

describe('demo code store', () => {
  it('refuses things that cannot be a code', () => {
    for (const bad of ['', 'short', 'has space inside the code!!', 'x'.repeat(300), 'नमस्ते-नमस्ते-नमस्ते-नमस्ते']) expect(looksLikeToken(bad)).toBe(false)
    const { store, m } = mem()
    const s = createTokenStore(store)
    expect(s.set('short', true)).toBe(false)
    expect(s.has()).toBe(false)
    expect(m.size).toBe(0)
  })
  it('memory only unless "remember in this tab" is ticked', () => {
    const { store, m } = mem()
    const s = createTokenStore(store)
    expect(s.set(`  ${T}  `, false)).toBe(true)
    expect(s.get()).toBe(T)
    expect(m.size).toBe(0)
    s.set(T, true)
    expect([...m.values()]).toEqual([T])
    s.set(T, false)
    expect(m.size).toBe(0)
  })
  it('forget clears memory and the tab store', () => {
    const { store, m } = mem()
    const s = createTokenStore(store)
    s.set(T, true)
    s.forget()
    expect(s.get()).toBeNull()
    expect(m.size).toBe(0)
  })
  it('picks up a remembered code on reload, ignores a junk one', () => {
    const a = mem()
    a.m.set('kasauti.voiceCode', T)
    expect(createTokenStore(a.store).get()).toBe(T)
    const b = mem()
    b.m.set('kasauti.voiceCode', 'bad')
    expect(createTokenStore(b.store).get()).toBeNull()
  })
  it('blocked storage still works in memory', () => {
    const boom = () => { throw new Error('SecurityError') }
    const s = createTokenStore({ getItem: boom, setItem: boom, removeItem: boom })
    expect(s.set(T, true)).toBe(true)
    expect(s.get()).toBe(T)
    s.forget()
    expect(s.get()).toBeNull()
  })
  it('no store at all (Node / old browser)', () => {
    const s = createTokenStore(null)
    expect(s.set(T, true)).toBe(true)
    expect(s.get()).toBe(T)
  })
})
