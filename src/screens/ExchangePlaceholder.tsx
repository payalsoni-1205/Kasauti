import { useEffect, useState } from 'react'
import { repo } from '../app/repo'
import type { ExchangeDoc } from '../store'

/**
 * Stand-in until the entry + confirmation screen (task b/1-b1) lands.
 * Shows the stored document so the store can be checked on the phone.
 */
export function ExchangePlaceholder({ id, onBack }: { id: string; onBack: () => void }) {
  const [doc, setDoc] = useState<ExchangeDoc | null | undefined>(undefined)

  useEffect(() => {
    repo.get(id).then(setDoc, () => setDoc(null))
  }, [id])

  async function remove() {
    if (!window.confirm('Delete this exchange from this phone? This cannot be undone.')) return
    await repo.remove(id)
    onBack()
  }

  return (
    <section>
      <button className="link" onClick={onBack}>← वापस · Back</button>
      {doc === undefined && <p className="muted">Loading…</p>}
      {doc === null && <p className="error">This exchange could not be opened.</p>}
      {doc && (
        <>
          <h2>Exchange</h2>
          <p className="muted">Entry screen arrives next. Saved data (rev {doc.rev}):</p>
          <pre className="json">{JSON.stringify(doc, null, 2)}</pre>
          <button className="danger" onClick={() => void remove()}>Delete</button>
        </>
      )}
    </section>
  )
}
