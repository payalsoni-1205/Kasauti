import { useCallback, useEffect, useRef, useState } from 'react'
import { repo } from '../../app/repo'
import { newCommandId, type Command, type ExchangeDoc } from '../../store'

/** `doc` is the saved exchange after a successful command (optional so callers/mocks may omit it). */
export type SendResult = { ok: true; doc?: ExchangeDoc } | { ok: false; message: string }

/**
 * Loads one exchange and sends commands to the store.
 * - One command at a time: a second tap while saving is ignored.
 * - If another tab changed the exchange (stale rev), reloads and tells the person.
 */
export function useExchange(id: string) {
  const [doc, setDoc] = useState<ExchangeDoc | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const inFlight = useRef(false)
  const docRef = useRef<ExchangeDoc | null>(null)

  useEffect(() => {
    let live = true
    repo.get(id).then(
      (d) => {
        if (!live) return
        docRef.current = d
        setDoc(d)
      },
      () => live && setDoc(null),
    )
    return () => {
      live = false
    }
  }, [id])

  const send = useCallback(
    async (cmd: Command): Promise<SendResult> => {
      const current = docRef.current
      if (!current) return { ok: false, message: 'Exchange not loaded' }
      if (inFlight.current) return { ok: false, message: 'Still saving the previous change' }
      inFlight.current = true
      setBusy(true)
      try {
        const r = await repo.dispatch(current.id, current.rev, newCommandId(), cmd)
        if (r.ok) {
          docRef.current = r.doc
          setDoc(r.doc)
          setNotice(null)
          return { ok: true, doc: r.doc }
        }
        if (r.code === 'stale_rev') {
          const fresh = await repo.get(current.id)
          docRef.current = fresh
          setDoc(fresh)
          setNotice('This exchange was changed elsewhere. The latest version is shown; please check and try again.')
        }
        return { ok: false, message: r.message }
      } catch (e) {
        // Storage full or blocked: nothing was written.
        const message = `Could not save on this phone (${String(e)}). Nothing was changed.`
        setNotice(message)
        return { ok: false, message }
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    },
    [],
  )

  return { doc, busy, notice, send }
}
