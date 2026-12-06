import { useEffect, useState } from 'react'
import { repo } from '../app/repo'
import { requestPersistentStorage, type PersistStatus } from '../store'
import { importExport } from '../records/exportFile'

type Row = Awaited<ReturnType<typeof repo.list>>[number]

const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export function Home({ onOpen, persist, onPersist }: {
  onOpen: (id: string) => void
  persist: PersistStatus
  onPersist: (s: PersistStatus) => void
}) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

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

  async function restore(file: File | undefined) {
    if (!file) return
    const r = await importExport(repo, await file.text())
    if (r.ok) {
      const scope = r.covers.includes('exportedAt') ? '' : ' (older file: export time not covered · पुरानी फ़ाइल: निर्यात समय शामिल नहीं)'
      setNote((r.status === 'imported' ? 'File checked: unchanged since export. Restored. · फ़ाइल सही है, वापस आ गई।' : 'File checked: unchanged since export. Already on this phone. · फ़ाइल सही है, पहले से फ़ोन पर है।') + scope)
      setRows(await repo.list())
    } else {
      const why: Record<string, string> = {
        changed: 'This file was changed after it was saved. Do not trust it. · यह फ़ाइल सहेजने के बाद बदली गई है। भरोसा न करें।',
        seal_broken: 'A sealed version inside was changed. Do not trust it. · अंदर की सील टूटी है। भरोसा न करें।',
        conflict: 'A different copy of this exchange is already here. Nothing was replaced. · इस सौदे की अलग कॉपी पहले से है। कुछ नहीं बदला।',
        not_json: 'Not a Kasauti file. · यह कसौटी फ़ाइल नहीं है।',
        not_kasauti: 'Not a Kasauti file. · यह कसौटी फ़ाइल नहीं है।',
        invalid: 'File is damaged. · फ़ाइल ख़राब है।',
      }
      setNote(why[r.problem] ?? r.problem)
    }
  }

  return (
    <section>
      <button className="primary big" onClick={() => void create()}>
        + नया सौदा · New exchange
      </button>

      {error && <p className="error">{error}</p>}

      <label className="secondary file-btn">
        फ़ाइल जाँचें / वापस लाएँ · Check or restore a saved file
        <input type="file" accept="application/json,.json" hidden onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = '' // so picking the same file again is noticed
          void restore(file)
        }} data-testid="restore" />
      </label>
      {note && <p className="card" role="status" data-testid="restore-note">{note}</p>}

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
