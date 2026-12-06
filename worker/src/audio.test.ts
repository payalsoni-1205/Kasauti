import { describe, it, expect } from 'vitest'
import { inspectAudio, opusPacketUs, sniff } from './audio'
import { fixture, wav } from '../test/helpers'

// ---- tiny EBML writer for hand-made edge cases
const UNKNOWN = -1
const vint = (n: number) => {
  if (n === UNKNOWN) return [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
  if (n < 0x7f) return [0x80 | n]
  if (n < 0x3fff) return [0x40 | (n >> 8), n & 0xff]
  return [0x10 | ((n >> 24) & 0x0f), (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}
const idBytes = (id: number) => { const o: number[] = []; let x = id; while (x) { o.unshift(x & 0xff); x = Math.floor(x / 256) } return o }
const el = (id: number, data: number[], size = data.length) => [...idBytes(id), ...vint(size), ...data]
const u = (n: number, len: number) => Array.from({ length: len }, (_, i) => Math.floor(n / 256 ** (len - 1 - i)) % 256)
const f64 = (x: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, x); return [...b] }
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
const block = (rel: number) => el(0xa3, [0x81, (rel >> 8) & 0xff, rel & 0xff, 0x80, 1, 2, 3])
const ebmlHeader = el(0x1a45dfa3, el(0x4282, ascii('webm')))

function webm(opts: { codec?: string; clusters: { tc: number; rels: number[] }[]; duration?: number; unknownSizes?: boolean }) {
  const info = el(0x1549a966, [...el(0x2ad7b1, u(1_000_000, 3)), ...(opts.duration !== undefined ? el(0x4489, f64(opts.duration)) : [])])
  const tracks = el(0x1654ae6b, el(0xae, [...el(0xd7, [1]), ...el(0x86, ascii(opts.codec ?? 'A_OPUS'))]))
  const clusters = opts.clusters.flatMap((c) => {
    const inner = [...el(0xe7, u(c.tc, 4)), ...c.rels.flatMap(block)]
    return opts.unknownSizes ? [...idBytes(0x1f43b675), ...vint(UNKNOWN), ...inner] : el(0x1f43b675, inner)
  })
  const segInner = [...info, ...tracks, ...clusters]
  const seg = opts.unknownSizes ? [...idBytes(0x18538067), ...vint(UNKNOWN), ...segInner] : el(0x18538067, segInner)
  return new Uint8Array([...ebmlHeader, ...seg])
}

describe('sniff by magic bytes', () => {
  it.each([
    ['webm', [0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['wav', [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')]],
    ['ogg', [...ascii('OggS'), 0, 0, 0, 0]],
    ['mp4', [0, 0, 0, 0x20, ...ascii('ftypM4A ')]],
    ['mp3', [...ascii('ID3'), 4, 0]],
    ['mp3', [0xff, 0xfb, 0x90, 0x00]],
  ])('%s', (kind, bytes) => expect(sniff(new Uint8Array(bytes))).toBe(kind))
  it.each([[[]], [[0x1a]], [ascii('hello world')], [[0, 0, 0, 0, 0, 0, 0, 0]], [ascii('RIFF0000AVI ')]])('unknown %j', (bytes) =>
    expect(sniff(new Uint8Array(bytes))).toBeNull(),
  )
})

describe('WebM duration from real recordings', () => {
  it.each([
    ['chrome-3s.webm', 2900, 3100],
    ['chrome-31s.webm', 30800, 31100],
    ['tone-3s.webm', 2950, 3100],
    ['tone-25s.webm', 24950, 25100],
    ['tone-31s-live.webm', 30950, 31100],
    ['tone-120s-6kbps-live.webm', 119900, 120100],
  ])('%s ≈ real length', (f, lo, hi) => {
    const r = inspectAudio(fixture(f))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.kind).toBe('webm')
      expect(r.durationMs).toBeGreaterThanOrEqual(lo)
      expect(r.durationMs).toBeLessThanOrEqual(hi)
    }
  })
  it('real Chrome MediaRecorder file uses unknown sizes and no Duration header', () => {
    const b = fixture('chrome-3s.webm')
    const hex = [...b.subarray(0, 400)].map((x) => x.toString(16).padStart(2, '0')).join('')
    expect(hex).toContain('1853806701ffffffffffffff') // Segment, unknown size
    expect(hex).toContain('1f43b67501ffffffffffffff') // Cluster, unknown size
    expect(hex).not.toContain('4489') // no Duration element
  })
})

describe('WebM edge cases (hand-built)', () => {
  it('unknown-size segment and clusters: duration from last block', () => {
    const r = inspectAudio(webm({ unknownSizes: true, clusters: [{ tc: 0, rels: [0, 20, 40] }, { tc: 5000, rels: [0, 1000] }] }))
    expect(r).toMatchObject({ ok: true, durationMs: 6020 })
  })
  it('a forged short Duration header cannot hide long audio', () => {
    const r = inspectAudio(webm({ duration: 1000, clusters: [{ tc: 0, rels: [0] }, { tc: 40_000, rels: [0] }] }))
    expect(r).toMatchObject({ ok: true, durationMs: 40020 })
  })
  it('a forged long Duration header is respected (refused as long)', () => {
    const r = inspectAudio(webm({ duration: 90_000, clusters: [{ tc: 0, rels: [0, 20] }] }))
    expect(r).toMatchObject({ ok: true, durationMs: 90000 })
  })
  it('negative relative timecodes are handled', () => {
    expect(inspectAudio(webm({ clusters: [{ tc: 1000, rels: [-20, 0, 20] }] }))).toMatchObject({ ok: true, durationMs: 1040 })
  })
  it.each(['A_VORBIS', 'V_VP8', 'A_AAC'])('codec %s → unsupported', (codec) => {
    expect(inspectAudio(webm({ codec, clusters: [{ tc: 0, rels: [0] }] }))).toEqual({ ok: false, reason: 'unsupported_codec' })
  })
  it('header only, no blocks → unreadable', () => {
    expect(inspectAudio(webm({ clusters: [] }))).toEqual({ ok: false, reason: 'unreadable' })
  })
  it('EBML magic then garbage → unreadable or unsupported, never ok', () => {
    for (let seed = 1; seed < 40; seed++) {
      const junk = new Uint8Array(3000).map((_, i) => (i * seed * 31 + seed) % 256)
      const r = inspectAudio(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...junk]))
      expect(r.ok).toBe(false)
    }
  })
  it('real recording cut in the middle of a block still measures what is there', () => {
    const b = fixture('chrome-3s.webm')
    const r = inspectAudio(b.subarray(0, Math.floor(b.length * 0.6)))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.durationMs).toBeLessThan(2900)
  })
  it.each([1, 4, 10, 50])('truncated to %i bytes → not ok', (n) => {
    expect(inspectAudio(fixture('chrome-3s.webm').subarray(0, n)).ok).toBe(false)
  })
  it('a block before any cluster timecode → unreadable', () => {
    const bad = new Uint8Array([...ebmlHeader, ...el(0x18538067, [...el(0x1654ae6b, el(0xae, el(0x86, ascii('A_OPUS')))), ...el(0x1f43b675, block(0))])])
    expect(inspectAudio(bad)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('Opus frame counting (timestamps cannot hide audio)', () => {
  it('all blocks claim timestamp 0 but each holds 60 ms of Opus → duration from frames', () => {
    const toc60 = 0x18 // config 3: SILK 60 ms, code 0 (one frame)
    const blk = el(0xa3, [0x81, 0, 0, 0x80, toc60, ...Array(80).fill(7)])
    const bytes = new Uint8Array([...ebmlHeader, ...el(0x18538067, [...el(0x1654ae6b, el(0xae, el(0x86, ascii('A_OPUS')))), ...el(0x1f43b675, [...el(0xe7, [0]), ...Array.from({ length: 600 }, () => blk).flat()])])])
    expect(inspectAudio(bytes)).toMatchObject({ ok: true, durationMs: 36000 })
  })
  it.each([
    [0x18, [], 60000], // SILK 60 ms ×1
    [0x19, [], 120000], // SILK 60 ms, code 1 → 2 frames
    [0xfc, [], 20000], // CELT 20 ms ×1 (config 31)
    [0xff, [0x03], 60000], // CELT 20 ms, code 3, 3 frames
    [0x08, [], 20000], // SILK config 1 = 20 ms
    [0x60, [], 10000], // hybrid config 12 = 10 ms
    [0x80, [], 2500], // CELT config 16 = 2.5 ms
  ])('TOC %i → %i µs', (toc, rest, us) => {
    expect(opusPacketUs(new Uint8Array([toc, ...rest]))).toBe(us)
  })
  it('code 3 with 0 frames, > 120 ms, or missing count byte → invalid', () => {
    expect(opusPacketUs(new Uint8Array([0xff, 0x00]))).toBeNull()
    expect(opusPacketUs(new Uint8Array([0xff, 0x07]))).toBeNull() // 7 × 20 ms = 140 ms
    expect(opusPacketUs(new Uint8Array([0xff]))).toBeNull()
    expect(opusPacketUs(new Uint8Array([]))).toBeNull()
  })
  it('laced blocks are refused', () => {
    const blk = el(0xa3, [0x81, 0, 0, 0x82, 0xfc, 1, 2]) // lacing bits set
    const bytes = new Uint8Array([...ebmlHeader, ...el(0x18538067, [...el(0x1654ae6b, el(0xae, el(0x86, ascii('A_OPUS')))), ...el(0x1f43b675, [...el(0xe7, [0]), ...blk])])])
    expect(inspectAudio(bytes)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('WebM silence (packet density)', () => {
  it.each([
    ['chrome-silence-3s.webm', true],
    ['ff-silence-3s.webm', true],
    ['chrome-hiss-3s.webm', false],
    ['ff-hiss-6k.webm', false],
    ['chrome-voicelike-3s.webm', false],
    ['chrome-3s.webm', false],
    ['tone-120s-6kbps-live.webm', false],
    ['tone-3s.webm', false],
  ])('%s → silent %s', (f, silent) => expect(inspectAudio(fixture(f))).toMatchObject({ ok: true, silent }))
})

describe('WAV', () => {
  it('tone: duration and not silent', () => expect(inspectAudio(wav(3))).toEqual({ ok: true, kind: 'wav', mime: 'audio/wav', durationMs: 3000, silent: false }))
  it('digital silence → silent', () => expect(inspectAudio(wav(3, 0))).toMatchObject({ ok: true, silent: true }))
  it('very quiet hiss (amp 50) → silent', () => expect(inspectAudio(wav(3, 50))).toMatchObject({ silent: true }))
  it('quiet speech level (amp 400) → not silent', () => expect(inspectAudio(wav(3, 400))).toMatchObject({ silent: false }))
  it('streaming size 0xFFFFFFFF uses the bytes present', () => {
    const b = wav(2)
    new DataView(b.buffer).setUint32(40, 0xffffffff, true)
    expect(inspectAudio(b)).toMatchObject({ ok: true, durationMs: 2000 })
  })
  it('extra chunk (LIST) before data, odd-sized, is skipped', () => {
    const base = wav(1)
    const list = [...ascii('LIST'), 3, 0, 0, 0, 1, 2, 3, 0] // odd size + pad byte
    const b = new Uint8Array([...base.subarray(0, 36), ...list, ...base.subarray(36)])
    expect(inspectAudio(b)).toMatchObject({ ok: true, durationMs: 1000 })
  })
  it.each([
    ['float PCM (format 3)', (b: Uint8Array) => new DataView(b.buffer).setUint16(20, 3, true)],
    ['8-bit', (b: Uint8Array) => new DataView(b.buffer).setUint16(34, 8, true)],
    ['byteRate inconsistent', (b: Uint8Array) => new DataView(b.buffer).setUint32(28, 999, true)],
    ['sample rate 100 Hz', (b: Uint8Array) => { new DataView(b.buffer).setUint32(24, 100, true); new DataView(b.buffer).setUint32(28, 200, true) }],
  ])('%s → unsupported', (_n, mutate) => {
    const b = wav(1)
    mutate(b)
    expect(inspectAudio(b)).toEqual({ ok: false, reason: 'unsupported_codec' })
  })
  it('data chunk before fmt → unreadable', () => {
    const b = wav(1)
    const swapped = new Uint8Array([...b.subarray(0, 12), ...b.subarray(36), ...b.subarray(12, 36)])
    expect(inspectAudio(swapped).ok).toBe(false)
  })
  it('RIFF/WAVE header only → unreadable', () => {
    expect(inspectAudio(new Uint8Array([...ascii('RIFF'), 4, 0, 0, 0, ...ascii('WAVE')]))).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('other formats are refused by design (WebM/Opus only, WAV for fixtures)', () => {
  it.each(['tone-3s.ogg', 'tone-3s.m4a'])('%s', (f) => expect(inspectAudio(fixture(f))).toEqual({ ok: false, reason: 'unsupported_codec' }))
})

describe('R03-02: the WebM silence check only fires on digital silence (Chrome encoder, measured)', () => {
  // Chrome writes 8-byte packets only for exact digital zero. Speech-like sound even at -80 dBFS
  // (inaudible) and room noise at -70 dBFS produce 110–179-byte packets.
  it.each([
    ['chrome-voice-minus60db.webm', false],
    ['chrome-voice-minus80db.webm', false],
    ['chrome-noise-minus70db.webm', false],
    ['chrome-voice60-in-noise70.webm', false],
    ['chrome-silence-3s.webm', true],
  ])('%s → silent %s', (f, silent) => expect(inspectAudio(fixture(f))).toMatchObject({ ok: true, silent }))
})
