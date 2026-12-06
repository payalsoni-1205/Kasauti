import { useRegisterSW } from 'virtual:pwa-register/react'

/**
 * A new version waits until the user chooses to reload, so an exchange in
 * progress at the counter is never interrupted by an update.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW()

  if (needRefresh) {
    return (
      <div className="banner" role="status">
        <span>नया संस्करण तैयार है · New version ready</span>
        <button onClick={() => void updateServiceWorker(true)}>Reload</button>
        <button className="link" onClick={() => setNeedRefresh(false)}>Later</button>
      </div>
    )
  }
  if (offlineReady) {
    return (
      <div className="banner ok" role="status">
        <span>बिना इंटरनेट के भी चलेगा · Works offline now</span>
        <button className="link" onClick={() => setOfflineReady(false)}>OK</button>
      </div>
    )
  }
  return null
}
