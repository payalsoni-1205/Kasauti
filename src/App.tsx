import { useEffect, useState } from 'react'
import { UpdatePrompt } from './app/UpdatePrompt'
import { useOnline } from './app/useOnline'
import { EntryScreen } from './screens/entry/EntryScreen'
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
    const abort = new AbortController()
    let release: (() => void) | undefined
    void acquireWriterLock({ signal: abort.signal, onBlocked: () => setLock('other_tab') }).then((l) => {
      if (abort.signal.aborted) return l?.release()
      if (l) {
        release = l.release
        setLock('held')
      }
    })
    return () => {
      abort.abort()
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
          <p className="error">Kasauti is open in another tab. Close that tab — this one will continue by itself. · कसौटी दूसरे टैब में खुली है। उसे बंद करें, यह टैब अपने आप चल पड़ेगा।</p>
        ) : lock === 'pending' ? null : openId ? (
          <EntryScreen id={openId} onBack={() => setOpenId(null)} />
        ) : (
          <Home onOpen={setOpenId} persist={persist} onPersist={setPersist} />
        )}
      </main>

      <footer className="muted">v{__APP_VERSION__} · prototype</footer>
    </div>
  )
}
