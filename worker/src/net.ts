/**
 * Provider calls with a deadline for the WHOLE operation (connect, headers AND body), and bounded body reads.
 * The deadline does not depend on the fetch implementation honouring the abort signal: it races a timer, so the
 * caller always settles by the deadline (Astra R12-B01/B02). The signal is still aborted to free the connection.
 */
export const TIMED_OUT = Symbol('timed_out')

export async function withDeadline<T>(ms: number, op: (signal: AbortSignal) => Promise<T>): Promise<T | typeof TIMED_OUT> {
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => { ctrl.abort(); resolve(TIMED_OUT) }, ms)
  })
  const work = op(ctrl.signal)
  work.catch(() => {}) // a late rejection after the deadline must not become an unhandled rejection
  try {
    return await Promise.race([work, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Reads at most `cap` bytes, then cancels the stream. A declared Content-Length over the cap is refused before
 * reading. Returns null when over the cap.
 */
export async function readBounded(res: Response, cap: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length') ?? 'NaN')
  if (Number.isFinite(declared) && declared > cap) { await res.body?.cancel().catch(() => {}); return null }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > cap) { await reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let o = 0
  for (const c of chunks) { all.set(c, o); o += c.byteLength }
  return new TextDecoder().decode(all)
}
