import { useEffect, useState } from 'react'
import { UpdatePrompt } from './app/UpdatePrompt'
import { useOnline } from './app/useOnline'
import { ExchangePlaceholder } from './screens/ExchangePlaceholder'
import { Home } from './screens/Home'
import { acquireWriterLock, persistStatus, type PersistStatus } from './store'

type Lock = 'pending' | 'held' | 'other_tab'

export default function App() {
  const online = useOnline()
  const [openId, setOpenId] = useState<string | null>(null)
  const [persist, setPersist] = useState<PersistStatus>('unsupported')
  const [lock, setLock] = useState<Lock>('pending')

  useEffect(() => {
    void persistStatus().then(setPersist)
    let cancelled = false
    let release: (() => void) | undefined
    void acquireWriterLock().then((l) => {
      if (cancelled) return l?.release()
      if (l) {
        release = l.release
        setLock('held')
      } else setLock('other_tab')
    })
    return () => {
      cancelled = true
      release?.()
    }
  }, [])

  return (
    <div className="app">
      <header>
        <h1>कसौटी <span className="en">Kasauti</span></h1>
        <p className="tagline">सोना देने से पहले पूरा हिसाब समझें · Understand the whole exchange first</p>
        <div className="status">
          <span className={online ? 'pill ok' : 'pill warn'}>{online ? 'Online' : 'Offline'}</span>
          {persist === 'persisted' && <span className="pill ok">Saved on phone</span>}
          {persist === 'not_persisted' && <span className="pill warn">Phone may clear data — export after saving</span>}
        </div>
      </header>

      <UpdatePrompt />

      <main>
        {lock === 'other_tab' ? (
          <p className="error">Kasauti is open in another tab. Close it and reload here.</p>
        ) : lock === 'pending' ? null : openId ? (
          <ExchangePlaceholder id={openId} onBack={() => setOpenId(null)} />
        ) : (
          <Home onOpen={setOpenId} persist={persist} onPersist={setPersist} />
        )}
      </main>

      <footer className="muted">v{__APP_VERSION__} · prototype</footer>
    </div>
  )
}
