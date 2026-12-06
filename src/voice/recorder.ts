/**
 * Microphone recording for the voice service.
 *
 * The worker accepts only WebM/Opus (or PCM WAV), at most 30 s and 256 KB.
 * The app stops at 25 s and records at 32 kbit/s (≈100 KB for 25 s), so a full
 * recording always fits. A browser that cannot record WebM (older iPhone Safari
 * makes MP4) gets "type instead", never a file the worker will refuse. Support is detected
 * with MediaRecorder.isTypeSupported, never guessed from the browser name.
 */
export const MAX_RECORD_MS = 25_000
export const MIN_RECORD_MS = 700
export const MAX_UPLOAD_BYTES = 256 * 1024
const BITS_PER_SECOND = 32_000

const PREFERRED = ['audio/webm;codecs=opus', 'audio/webm'] as const

/** The MIME type to record with, or null if this browser cannot make WebM. */
export function pickMimeType(isTypeSupported: ((t: string) => boolean) | undefined): string | null {
  if (!isTypeSupported) return null
  for (const t of PREFERRED) {
    try {
      if (isTypeSupported(t)) return t
    } catch {
      // some browsers throw for unknown types
    }
  }
  return null
}

export type RecordError = 'unsupported' | 'mic_denied' | 'mic_unavailable' | 'too_short' | 'too_large' | 'failed'

export const RECORD_ERROR_TEXT: Record<RecordError, { en: string; hi: string }> = {
  unsupported: { en: 'This browser cannot record voice in a format Kasauti accepts. Please type the values, or try the demo samples.', hi: 'यह ब्राउज़र Kasauti के लायक आवाज़ रिकॉर्ड नहीं कर सकता। कृपया मान टाइप करें, या डेमो नमूने देखें।' },
  mic_denied: { en: 'Microphone permission was not given. You can type the values instead.', hi: 'माइक की अनुमति नहीं मिली। आप मान टाइप कर सकते हैं।' },
  mic_unavailable: { en: 'No microphone found. Please type the values.', hi: 'माइक नहीं मिला। कृपया मान टाइप करें।' },
  too_short: { en: 'Recording too short. Speak, then tap Stop.', hi: 'रिकॉर्डिंग बहुत छोटी है। बोलिए, फिर रोकें दबाइए।' },
  too_large: { en: 'Recording too large. Record a shorter one, or type.', hi: 'रिकॉर्डिंग बहुत बड़ी है। छोटी रिकॉर्ड करें, या टाइप करें।' },
  failed: { en: 'Recording failed. Please type the values.', hi: 'रिकॉर्डिंग नहीं हो पाई। कृपया मान टाइप करें।' },
}

export interface RecorderEnv {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>
  MediaRecorder?: {
    new (stream: MediaStream, options?: MediaRecorderOptions): MediaRecorder
    isTypeSupported?: (t: string) => boolean
  }
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: unknown) => void
}

export function browserRecorderEnv(): RecorderEnv {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  return {
    getUserMedia: md?.getUserMedia ? (c) => md.getUserMedia(c) : undefined,
    MediaRecorder: typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined,
  }
}

export function canRecord(env: RecorderEnv): boolean {
  return Boolean(env.getUserMedia && env.MediaRecorder && pickMimeType(env.MediaRecorder.isTypeSupported?.bind(env.MediaRecorder)))
}

export type RecordResult = { ok: true; blob: Blob; durationMs: number } | { ok: false; error: RecordError }

export interface Recording {
  /** Stops and returns the audio. Also resolves when the 25 s limit stops it. */
  stop(): Promise<RecordResult>
  /** Stops and throws the audio away. */
  cancel(): void
  readonly done: Promise<RecordResult>
}

export async function startRecording(env: RecorderEnv, onAutoStop?: () => void): Promise<{ ok: true; rec: Recording } | { ok: false; error: RecordError }> {
  const MR = env.MediaRecorder
  const mime = MR ? pickMimeType(MR.isTypeSupported?.bind(MR)) : null
  if (!env.getUserMedia || !MR || !mime) return { ok: false, error: 'unsupported' }
  const now = env.now ?? (() => Date.now())
  const setT = env.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = env.clearTimeout ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>))

  let stream: MediaStream
  try {
    stream = await env.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    const name = (e as { name?: string } | null)?.name
    return { ok: false, error: name === 'NotAllowedError' || name === 'SecurityError' ? 'mic_denied' : 'mic_unavailable' }
  }
  const release = () => stream.getTracks().forEach((t) => t.stop())

  let mr: MediaRecorder
  try {
    mr = new MR(stream, { mimeType: mime, audioBitsPerSecond: BITS_PER_SECOND })
  } catch {
    release()
    return { ok: false, error: 'unsupported' }
  }

  const chunks: Blob[] = []
  const started = now()
  let cancelled = false
  let finish!: (r: RecordResult) => void
  const done = new Promise<RecordResult>((res) => (finish = res))

  mr.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data)
  }
  mr.onerror = () => {
    clearT(timer)
    release()
    finish({ ok: false, error: 'failed' })
  }
  mr.onstop = () => {
    clearT(timer)
    release()
    if (cancelled) return finish({ ok: false, error: 'failed' })
    const durationMs = now() - started
    const blob = new Blob(chunks, { type: 'audio/webm' })
    if (durationMs < MIN_RECORD_MS || blob.size === 0) return finish({ ok: false, error: 'too_short' })
    if (blob.size > MAX_UPLOAD_BYTES) return finish({ ok: false, error: 'too_large' })
    finish({ ok: true, blob, durationMs })
  }

  const stopIfRecording = () => {
    if (mr.state !== 'inactive') mr.stop()
  }
  const timer = setT(() => {
    stopIfRecording()
    onAutoStop?.()
  }, MAX_RECORD_MS)

  try {
    mr.start(1000)
  } catch {
    clearT(timer)
    release()
    return { ok: false, error: 'failed' }
  }

  return {
    ok: true,
    rec: {
      done,
      stop() {
        stopIfRecording()
        return done
      },
      cancel() {
        cancelled = true
        stopIfRecording()
      },
    },
  }
}
