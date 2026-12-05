/**
 * Server-side audio inspection. Never trusts the declared MIME type or the client's timer:
 * it looks at the file's own bytes for the container, codec, real duration and (WAV) loudness.
 */

export type AudioKind = 'webm' | 'wav'

export type AudioInfo =
  | { ok: true; kind: AudioKind; mime: string; durationMs: number; silent: boolean | null }
  | { ok: false; reason: 'unknown_format' | 'unsupported_codec' | 'unreadable' }

export const MIME_FOR: Record<AudioKind, string> = { webm: 'audio/webm', wav: 'audio/wav' }

/** Identify by magic bytes. Only WebM (Opus) and PCM WAV are accepted by design. */
export function sniff(b: Uint8Array): AudioKind | 'ogg' | 'mp4' | 'mp3' | null {
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'
  if (b.length >= 12 && str(b, 0, 4) === 'RIFF' && str(b, 8, 4) === 'WAVE') return 'wav'
  if (b.length >= 4 && str(b, 0, 4) === 'OggS') return 'ogg'
  if (b.length >= 8 && str(b, 4, 4) === 'ftyp') return 'mp4'
  if (b.length >= 3 && (str(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0))) return 'mp3'
  return null
}

const str = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))

export function inspectAudio(b: Uint8Array): AudioInfo {
  const kind = sniff(b)
  if (kind === 'webm') return inspectWebm(b)
  if (kind === 'wav') return inspectWav(b)
  if (kind === null) return { ok: false, reason: 'unknown_format' }
  return { ok: false, reason: 'unsupported_codec' }
}

// ---------------------------------------------------------------- WebM / Matroska (EBML)

const ID = {
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  CodecID: 0x86,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  BlockGroup: 0xa0,
  Block: 0xa1,
  SimpleBlock: 0xa3,
} as const
/** Containers we step into instead of skipping (works with unknown-size elements from MediaRecorder). */
const MASTERS = new Set<number>([ID.Segment, ID.Info, ID.Tracks, ID.TrackEntry, ID.Cluster, ID.BlockGroup])

function readId(b: Uint8Array, p: number): { id: number; len: number } | null {
  const first = b[p]
  if (first === undefined) return null
  let len = 1
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++
  if (len > 4 || p + len > b.length) return null
  let id = 0
  for (let i = 0; i < len; i++) id = id * 256 + b[p + i]!
  return { id, len }
}

/** Returns size = -1 for "unknown size" (all value bits set). */
function readSize(b: Uint8Array, p: number): { size: number; len: number } | null {
  const first = b[p]
  if (first === undefined || first === 0) return null
  let len = 1
  while (!(first & (0x80 >> (len - 1)))) len++
  if (p + len > b.length) return null
  let v = first & (0xff >> len)
  let allOnes = v === 0xff >> len
  for (let i = 1; i < len; i++) {
    const byte = b[p + i]!
    if (byte !== 0xff) allOnes = false
    v = v * 256 + byte
  }
  return { size: allOnes ? -1 : v, len }
}

function readUint(b: Uint8Array, p: number, n: number): number {
  let v = 0
  for (let i = 0; i < n; i++) v = v * 256 + b[p + i]!
  return v
}

/**
 * Audio length of one Opus packet from its TOC byte (RFC 6716 §3.1), in microseconds.
 * This is what a decoder will actually play, whatever the container timestamps claim.
 */
export function opusPacketUs(pkt: Uint8Array): number | null {
  const toc = pkt[0]
  if (toc === undefined) return null
  const config = toc >> 3
  const frameUs =
    config < 12 ? [10_000, 20_000, 40_000, 60_000][config % 4]! : config < 16 ? [10_000, 20_000][config % 2]! : [2_500, 5_000, 10_000, 20_000][config % 4]!
  const code = toc & 3
  let frames: number
  if (code === 0) frames = 1
  else if (code === 1 || code === 2) frames = 2
  else {
    const c = pkt[1]
    if (c === undefined) return null
    frames = c & 0x3f
    if (frames === 0) return null
  }
  const us = frames * frameUs
  return us > 120_000 ? null : us // RFC 6716: a packet never exceeds 120 ms
}

/**
 * Opus spends almost no bytes on digital silence: Chrome writes 8 bytes per 60 ms packet (0.13 B/ms),
 * ffmpeg 3 bytes per 20 ms (0.15 B/ms). Real sound, even faint hiss at 6 kbps, measured ≥ 0.4 B/ms.
 * A packet at or below this density counts as silent. This catches digital/near-digital silence only;
 * a noisy shop is not "silent" here, so the transcript guard and the confirmation screen still matter.
 */
export const SILENT_BYTES_PER_MS = 0.25
export const SILENT_SHARE = 0.95

function inspectWebm(b: Uint8Array): AudioInfo {
  let p = 0
  let scale = 1_000_000 // ns per tick (Matroska default = 1 ms)
  let declaredTicks: number | null = null
  let clusterTc: number | null = null
  let maxTc = -Infinity
  let blocks = 0
  let packetUs = 0
  let quietPackets = 0
  const codecs: string[] = []
  let guard = 0
  while (p < b.length) {
    if (++guard > 200_000) return { ok: false, reason: 'unreadable' }
    const id = readId(b, p)
    if (!id) break
    const sz = readSize(b, p + id.len)
    if (!sz) break
    const data = p + id.len + sz.len
    if (MASTERS.has(id.id)) {
      p = data // descend
      continue
    }
    if (sz.size < 0) return { ok: false, reason: 'unreadable' } // unknown size only allowed on masters
    const end = data + sz.size
    if (end > b.length) {
      // Truncated tail (recorder stopped mid-write): keep what we have.
      if (id.id === ID.SimpleBlock || id.id === ID.Block) break
      return { ok: false, reason: 'unreadable' }
    }
    switch (id.id) {
      case ID.TimecodeScale:
        if (sz.size >= 1 && sz.size <= 8) scale = readUint(b, data, sz.size) || scale
        break
      case ID.Duration:
        if (sz.size === 4) declaredTicks = new DataView(b.buffer, b.byteOffset + data, 4).getFloat32(0)
        else if (sz.size === 8) declaredTicks = new DataView(b.buffer, b.byteOffset + data, 8).getFloat64(0)
        break
      case ID.CodecID:
        codecs.push(str(b, data, sz.size))
        break
      case ID.Timecode:
        if (sz.size >= 1 && sz.size <= 8) clusterTc = readUint(b, data, sz.size)
        break
      case ID.SimpleBlock:
      case ID.Block: {
        const track = readSize(b, data) // track number is a vint
        if (!track || clusterTc === null || data + track.len + 3 > end) return { ok: false, reason: 'unreadable' }
        const rel = new DataView(b.buffer, b.byteOffset + data + track.len, 2).getInt16(0)
        const flags = b[data + track.len + 2]!
        if (flags & 0x06) return { ok: false, reason: 'unreadable' } // laced blocks: MediaRecorder never writes them
        const pkt = b.subarray(data + track.len + 3, end)
        const us = opusPacketUs(pkt)
        if (us === null) return { ok: false, reason: 'unreadable' }
        packetUs += us
        if (pkt.length / (us / 1000) <= SILENT_BYTES_PER_MS) quietPackets++
        maxTc = Math.max(maxTc, clusterTc + rel)
        blocks++
        break
      }
    }
    p = end
  }
  if (codecs.length === 0 || blocks === 0) return { ok: false, reason: 'unreadable' }
  if (!codecs.every((c) => c === 'A_OPUS')) return { ok: false, reason: 'unsupported_codec' }
  const lastBlockMs = (maxTc * scale) / 1e6 + 20 // + one Opus frame
  const declaredMs = declaredTicks !== null && Number.isFinite(declaredTicks) ? (declaredTicks * scale) / 1e6 : 0
  const decodedMs = packetUs / 1000
  // Take the largest of: what the decoder will play (frame count), the block timestamps and the Duration header.
  // Forging timestamps, TimecodeScale or Duration to look shorter cannot hide audio that will be played.
  const durationMs = Math.round(Math.max(decodedMs, lastBlockMs, declaredMs))
  const silent = blocks >= 5 && quietPackets / blocks >= SILENT_SHARE
  return { ok: true, kind: 'webm', mime: MIME_FOR.webm, durationMs, silent }
}

// ---------------------------------------------------------------- WAV (PCM)

/** RMS below this (16-bit full scale = 32768) counts as silence: about -50 dBFS. */
export const SILENCE_RMS = 100

function inspectWav(b: Uint8Array): AudioInfo {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let p = 12
  let fmt: { format: number; channels: number; rate: number; byteRate: number; bits: number } | null = null
  while (p + 8 <= b.length) {
    const id = str(b, p, 4)
    let size = dv.getUint32(p + 4, true)
    const data = p + 8
    if (id === 'fmt ') {
      if (size < 16 || data + 16 > b.length) return { ok: false, reason: 'unreadable' }
      fmt = {
        format: dv.getUint16(data, true),
        channels: dv.getUint16(data + 2, true),
        rate: dv.getUint32(data + 4, true),
        byteRate: dv.getUint32(data + 8, true),
        bits: dv.getUint16(data + 14, true),
      }
    } else if (id === 'data') {
      if (!fmt) return { ok: false, reason: 'unreadable' }
      if (fmt.format !== 1 || fmt.bits !== 16 || fmt.channels < 1 || fmt.rate < 8000 || fmt.byteRate !== fmt.rate * fmt.channels * 2) {
        return { ok: false, reason: 'unsupported_codec' }
      }
      if (size === 0xffffffff || data + size > b.length) size = b.length - data // streaming / truncated header
      const durationMs = Math.round((size / fmt.byteRate) * 1000)
      let sum = 0
      const n = Math.floor(size / 2)
      for (let i = 0; i < n; i++) {
        const s = dv.getInt16(data + i * 2, true)
        sum += s * s
      }
      const rms = n ? Math.sqrt(sum / n) : 0
      return { ok: true, kind: 'wav', mime: MIME_FOR.wav, durationMs, silent: rms < SILENCE_RMS }
    }
    p = data + size + (size & 1)
  }
  return { ok: false, reason: 'unreadable' }
}
