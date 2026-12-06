import { describe, expect, it } from 'vitest'
import { pickVoice, speak, type SpeakEnv } from './speak'

const V = (lang: string, localService = true) => ({ lang, name: lang, localService })

function env(voices: ReturnType<typeof V>[], playOk = true) {
  const spoken: { text: string; lang: string }[] = []
  const played: Blob[] = []
  const e: SpeakEnv = {
    synth: { getVoices: () => voices, speak: (u) => void spoken.push({ text: u.text, lang: u.lang }), cancel: () => {} },
    makeUtterance: (text) => ({ text, lang: '', voice: null, rate: 1 }) as unknown as SpeechSynthesisUtterance,
    play: async (b) => { played.push(b); return playOk },
  }
  return { e, spoken, played }
}

describe('read-aloud: phone first', () => {
  it('picks the exact language, then the same language, local first', () => {
    expect(pickVoice([V('en-US'), V('hi-IN')], 'hi-IN')?.lang).toBe('hi-IN')
    expect(pickVoice([V('en-GB'), V('hi_IN', false)], 'hi-IN')?.lang).toBe('hi_IN')
    expect(pickVoice([V('en-US', false), V('en-GB')], 'en-IN')?.lang).toBe('en-GB')
    expect(pickVoice([V('en-US')], 'hi-IN')).toBeNull()
    expect(pickVoice([V('hin-XX')], 'hi-IN')).toBeNull()
  })
  it('uses the phone voice and never calls the cloud', async () => {
    const { e, spoken } = env([V('hi-IN')])
    let cloud = 0
    expect(await speak('बासठ हज़ार', 'hi-IN', e, { consented: true, tts: async () => { cloud++; return { ok: false, code: 'x', message: 'x' } } })).toBe('phone')
    expect(spoken).toEqual([{ text: 'बासठ हज़ार', lang: 'hi-IN' }])
    expect(cloud).toBe(0)
  })
  it('no phone voice and no consent → asks, sends nothing', async () => {
    const { e } = env([V('en-US')])
    let cloud = 0
    expect(await speak('बासठ', 'hi-IN', e, { consented: false, tts: async () => { cloud++; return { ok: true, value: new Blob() } } })).toBe('needs_consent')
    expect(cloud).toBe(0)
  })
  it('no phone voice + consent → cloud audio is played', async () => {
    const { e, played } = env([])
    expect(await speak('बासठ', 'hi-IN', e, { consented: true, tts: async () => ({ ok: true, value: new Blob(['RIFF']) }) })).toBe('cloud')
    expect(played).toHaveLength(1)
  })
  it('cloud refused, playback blocked, empty text, no cloud at all → read on screen', async () => {
    expect(await speak('x', 'hi-IN', env([]).e, { consented: true, tts: async () => ({ ok: false, code: 'tts_disabled', message: 'off' }) })).toBe('unavailable')
    expect(await speak('x', 'hi-IN', env([], false).e, { consented: true, tts: async () => ({ ok: true, value: new Blob() }) })).toBe('unavailable')
    expect(await speak('   ', 'hi-IN', env([V('hi-IN')]).e, { consented: true })).toBe('unavailable')
    expect(await speak('x', 'hi-IN', env([]).e, { consented: true })).toBe('unavailable')
    expect(await speak('x', 'hi-IN', { synth: null }, { consented: false })).toBe('unavailable')
  })
  it('a getVoices that throws is treated as "no voice"', async () => {
    const e: SpeakEnv = { synth: { getVoices: () => { throw new Error('x') }, speak: () => {}, cancel: () => {} }, makeUtterance: () => ({}) as SpeechSynthesisUtterance }
    expect(await speak('x', 'hi-IN', e, { consented: false })).toBe('unavailable')
  })
})
