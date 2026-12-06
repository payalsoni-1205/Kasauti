import { describe, expect, it } from 'vitest'
import { canRecord, MAX_RECORD_MS, MAX_UPLOAD_BYTES, pickMimeType, startRecording, type RecorderEnv } from './recorder'

class FakeTrack { stopped = false; stop() { this.stopped = true } }
class FakeStream { tracks = [new FakeTrack()]; getTracks() { return this.tracks } }

function fakeEnv(opts: { types?: string[]; chunkBytes?: number; denied?: string; ctorThrows?: boolean } = {}) {
  const types = opts.types ?? ['audio/webm;codecs=opus', 'audio/webm']
  let t = 0
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = []
  const created: FakeMR[] = []
  const streams: FakeStream[] = []
  class FakeMR {
    static isTypeSupported(x: string) { return types.includes(x) }
    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable: ((e: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    onerror: (() => void) | null = null
    stream: FakeStream
    options: MediaRecorderOptions
    constructor(stream: FakeStream, options: MediaRecorderOptions) {
      if (opts.ctorThrows) throw new Error('NotSupportedError')
      this.stream = stream
      this.options = options
      created.push(this)
    }
    start() { this.state = 'recording' }
    stop() {
      if (this.state === 'inactive') return
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob([new Uint8Array(opts.chunkBytes ?? 5000)]) })
      this.onstop?.()
    }
  }
  const env: RecorderEnv = {
    getUserMedia: async () => {
      if (opts.denied) throw Object.assign(new Error('x'), { name: opts.denied })
      const s = new FakeStream()
      streams.push(s)
      return s as unknown as MediaStream
    },
    MediaRecorder: FakeMR as unknown as RecorderEnv['MediaRecorder'],
    now: () => t,
    setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; timers.push(h); return h },
    clearTimeout: (h) => { (h as { cleared: boolean }).cleared = true },
  }
  return { env, advance: (ms: number) => { t += ms }, timers, created, streams }
}

describe('recorder', () => {
  it('records WebM/Opus only; MP4-only browsers (older iPhone Safari) are told to type', () => {
    expect(pickMimeType((t) => t === 'audio/webm;codecs=opus')).toBe('audio/webm;codecs=opus')
    expect(pickMimeType((t) => t === 'audio/webm')).toBe('audio/webm')
    expect(pickMimeType((t) => t === 'audio/mp4')).toBeNull()
    expect(pickMimeType(undefined)).toBeNull()
    expect(pickMimeType(() => { throw new Error('x') })).toBeNull()
    expect(canRecord(fakeEnv({ types: ['audio/mp4'] }).env)).toBe(false)
    expect(canRecord({})).toBe(false)
  })
  it('unsupported browser → no microphone is opened', async () => {
    const f = fakeEnv({ types: ['audio/mp4'] })
    expect(await startRecording(f.env)).toEqual({ ok: false, error: 'unsupported' })
    expect(f.streams).toHaveLength(0)
  })
  it('records at a low bitrate so 25 s always fits under 256 KB', async () => {
    const f = fakeEnv()
    const r = await startRecording(f.env)
    expect(r.ok).toBe(true)
    expect(f.created[0]!.options).toMatchObject({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 })
    expect((32000 / 8) * (MAX_RECORD_MS / 1000)).toBeLessThan(MAX_UPLOAD_BYTES)
  })
  it('stop → WebM blob, microphone released, timer cleared', async () => {
    const f = fakeEnv()
    const r = await startRecording(f.env)
    if (!r.ok) throw new Error('no')
    f.advance(3000)
    const out = await r.rec.stop()
    expect(out.ok && out.blob.type).toBe('audio/webm')
    expect(out.ok && out.durationMs).toBe(3000)
    expect(f.streams[0]!.tracks.every((t) => t.stopped)).toBe(true)
    expect(f.timers[0]!.cleared).toBe(true)
  })
  it('stops itself at 25 s and says so', async () => {
    const f = fakeEnv()
    let auto = 0
    const r = await startRecording(f.env, () => auto++)
    if (!r.ok) throw new Error('no')
    expect(f.timers[0]!.ms).toBe(MAX_RECORD_MS)
    f.advance(MAX_RECORD_MS)
    f.timers[0]!.fn()
    expect(auto).toBe(1)
    expect((await r.rec.done).ok).toBe(true)
    expect(f.streams[0]!.tracks[0]!.stopped).toBe(true)
  })
  it('too short and too large are refused before upload', async () => {
    const a = fakeEnv()
    const r1 = await startRecording(a.env)
    if (!r1.ok) throw new Error('no')
    a.advance(200)
    expect(await r1.rec.stop()).toEqual({ ok: false, error: 'too_short' })
    const b = fakeEnv({ chunkBytes: MAX_UPLOAD_BYTES + 1 })
    const r2 = await startRecording(b.env)
    if (!r2.ok) throw new Error('no')
    b.advance(5000)
    expect(await r2.rec.stop()).toEqual({ ok: false, error: 'too_large' })
  })
  it('cancel throws the audio away and releases the microphone', async () => {
    const f = fakeEnv()
    const r = await startRecording(f.env)
    if (!r.ok) throw new Error('no')
    f.advance(4000)
    r.rec.cancel()
    expect(await r.rec.done).toEqual({ ok: false, error: 'failed' })
    expect(f.streams[0]!.tracks[0]!.stopped).toBe(true)
  })
  it('microphone denied vs missing', async () => {
    expect(await startRecording(fakeEnv({ denied: 'NotAllowedError' }).env)).toEqual({ ok: false, error: 'mic_denied' })
    expect(await startRecording(fakeEnv({ denied: 'NotFoundError' }).env)).toEqual({ ok: false, error: 'mic_unavailable' })
  })
  it('recorder refusing the type releases the microphone', async () => {
    const f = fakeEnv({ ctorThrows: true })
    expect(await startRecording(f.env)).toEqual({ ok: false, error: 'unsupported' })
    expect(f.streams[0]!.tracks[0]!.stopped).toBe(true)
  })
})
