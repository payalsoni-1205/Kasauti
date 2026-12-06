import { readFileSync } from 'node:fs'
export const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))

/** 16-bit mono PCM WAV: a tone, or silence when amp = 0. */
export function wav(seconds: number, amp = 8000, rate = 16000): Uint8Array {
  const n = Math.round(rate * seconds)
  const b = new Uint8Array(44 + n * 2)
  const dv = new DataView(b.buffer)
  const w = (o: number, s: string) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)))
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true)
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(amp * Math.sin((2 * Math.PI * 300 * i) / rate)), true)
  return b
}

let seq = 0
const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Valid, unique ULID-shaped strings for tests. */
export function ulid(): string {
  let n = ++seq
  let tail = ''
  for (let i = 0; i < 10; i++) { tail = CROCK[n % 32] + tail; n = Math.floor(n / 32) }
  return '01JEX2Q8Z5V3K9M4' + tail
}

/** Cloudflare rate-limit bindings that always allow (C7.2). Without them, paid routes fail closed. */
export function edgeAllow() {
  const ok = { limit: async () => ({ success: true }) }
  return { RL_EXTRACT_CLIENT: ok, RL_EXTRACT_ALL: ok, RL_TTS_CLIENT: ok, RL_TTS_ALL: ok } as Record<string, RateLimit>
}
