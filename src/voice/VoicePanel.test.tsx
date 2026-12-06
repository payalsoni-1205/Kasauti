import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { newExchangeDoc } from '../store'
import { createVoiceClient } from './api'
import { createTokenStore } from './token'
import { VoicePanel } from './VoicePanel'

const TOKEN = 'demo-token-ABCDEFGHIJKLMNOP-123'
const doc = newExchangeDoc({ now: () => '2026-12-06T10:00:00.000Z' })
const send = async () => ({ ok: true as const })
const noFetch = (async () => { throw new Error('no network in render') }) as typeof fetch

function html(token: string | null, mode?: 'live' | 'demo', lang: 'hi' | 'en' = 'en') {
  const tokens = createTokenStore(null)
  if (token) tokens.set(token, false)
  const client = createVoiceClient({ getToken: tokens.get, newKey: () => '01X', fetchImpl: noFetch })
  return renderToStaticMarkup(<VoicePanel doc={doc} send={send} busy={false} lang={lang} tokens={tokens} client={client} initialMode={mode} recorderEnv={{}} speakEnv={{}} />)
}

describe('VoicePanel (first render)', () => {
  it('without a code: demo mode, samples shown, live disabled, code field is a password field', () => {
    const h = html(null)
    expect(h).toContain('data-testid="demo-samples"')
    expect(h).toMatch(/data-testid="mode-live"[^>]*disabled|disabled[^>]*data-testid="mode-live"/)
    expect(h).toMatch(/type="password"[^>]*data-testid="voice-code"|data-testid="voice-code"[^>]*type="password"/)
  })
  it('with a code: live mode, the code itself is never rendered', () => {
    const h = html(TOKEN)
    expect(h).toContain('data-testid="voice-forget"')
    expect(h).toContain('data-testid="voice-consent"')
    expect(h).not.toContain(TOKEN)
  })
  it('live without a WebM recorder: record disabled, told to type', () => {
    const h = html(TOKEN, 'live')
    expect(h).toMatch(/disabled[^>]*data-testid="voice-record"|data-testid="voice-record"[^>]*disabled/)
    expect(h).toContain('Please type the values')
  })
  it('consent box starts unticked: nothing is recorded without asking', () => {
    expect(html(TOKEN, 'live')).not.toMatch(/checked[^>]*data-testid="voice-consent"|data-testid="voice-consent"[^>]*checked/)
  })
  it('says plainly that voice only suggests, in Hindi too', () => {
    expect(html(null, 'demo', 'en')).toContain('Voice only suggests values')
    expect(html(null, 'demo', 'hi')).toContain('आवाज़ सिर्फ़ सुझाव देती है')
  })
})
