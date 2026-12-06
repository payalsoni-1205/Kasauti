import { useEffect, useState } from 'react'
import { repo } from '../app/repo'
import { requestPersistentStorage, type PersistStatus } from '../store'

type Row = Awaited<ReturnType<typeof repo.list>>[number]

const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export function Home({ onOpen, persist, onPersist }: {
  onOpen: (id: string) => void
  persist: PersistStatus
  onPersist: (s: PersistStatus) => void
}) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    repo.list().then(setRows, (e: unknown) => setError(String(e)))
  }, [])

  async function create() {
    try {
      const doc = await repo.create()
      // FM-3: ask the browser to keep our data the first time anything is saved.
      if (persist !== 'persisted') onPersist(await requestPersistentStorage())
      onOpen(doc.id)
    } catch (e) {
      setError(`Could not save on this phone: ${String(e)}`)
    }
  }

  return (
    <section>
      <button className="primary big" onClick={() => void create()}>
        + नया सौदा · New exchange
      </button>

      {error && <p className="error">{error}</p>}

      <h2>पिछले सौदे · Saved exchanges</h2>
      {rows === null && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">अभी कोई सौदा नहीं · Nothing saved yet</p>}
      <ul className="list">
        {rows?.map((r) => (
          <li key={r.id}>
            <button className="row" onClick={() => onOpen(r.id)}>
              <span>{fmt.format(new Date(r.createdAt))}</span>
              <span className="muted">{r.pieces} pieces</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
