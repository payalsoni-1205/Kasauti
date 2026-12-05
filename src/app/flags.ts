/**
 * Feature flags. Off by default; a device can turn one on with ?flags=VOICE,EXPORT
 * (saved in localStorage so it sticks on that phone).
 */
export const FLAGS = ['VOICE', 'WHATIF', 'JEWELLER_ACK', 'EXPORT', 'DEMO_REPLAY', 'SAMPLE'] as const
export type Flag = (typeof FLAGS)[number]

const KEY = 'kasauti.flags'

function readStored(): Set<string> {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('flags')
    if (fromUrl !== null) localStorage.setItem(KEY, fromUrl)
    return new Set((localStorage.getItem(KEY) ?? '').split(',').filter(Boolean))
  } catch {
    return new Set()
  }
}

const enabled = readStored()

export function isOn(flag: Flag): boolean {
  return enabled.has(flag)
}
