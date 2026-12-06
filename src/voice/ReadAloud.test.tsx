import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ReadAloud } from './ReadAloud'
import { speakAll, stopSpeaking, type SpeakEnv } from './speak'

function env(langs: string[]) {
  const said: string[] = []
  let cancels = 0
  const e: SpeakEnv = {
    synth: { getVoices: () => langs.map((l) => ({ lang: l, name: l })), speak: (u) => void said.push(u.text), cancel: () => void cancels++ },
    makeUtterance: (text) => ({ text, lang: '', voice: null, rate: 1 }) as unknown as SpeechSynthesisUtterance,
    play: async () => { throw new Error('cloud must not be used for read-all') },
  }
  return { e, said, cancels: () => cancels }
}

describe('C8 breakdown read-aloud', () => {
  it('reads every line in order on the phone, cancelling once (lines queue, not cut each other off)', async () => {
    const { e, said, cancels } = env(['hi-IN'])
    expect(await speakAll(['पहली पंक्ति', '  ', 'दूसरी पंक्ति'], 'hi-IN', e)).toBe('phone')
    expect(said).toEqual(['पहली पंक्ति', 'दूसरी पंक्ति'])
    expect(cancels()).toBe(1)
  })
  it('no phone voice → unavailable; the cloud is never used for a whole breakdown', async () => {
    const { e, said } = env(['en-US'])
    expect(await speakAll(['एक', 'दो'], 'hi-IN', e)).toBe('unavailable')
    expect(said).toEqual([])
  })
  it('nothing to read → unavailable; stop never throws', async () => {
    expect(await speakAll(['', ' '], 'hi-IN', env(['hi-IN']).e)).toBe('unavailable')
    stopSpeaking({ synth: { getVoices: () => [], speak: () => {}, cancel: () => { throw new Error('x') } } })
    stopSpeaking({})
  })
  it('renders a read-all and a stop button; nothing when there are no lines', () => {
    const h = renderToStaticMarkup(<ReadAloud texts={['बिल ₹1,00,000']} lang="hi" speakEnv={{}} />)
    expect(h).toContain('data-testid="read-all"')
    expect(h).toContain('हिसाब पढ़कर सुनाएँ')
    expect(renderToStaticMarkup(<ReadAloud texts={[' ']} lang="en" speakEnv={{}} />)).toBe('')
  })
})
