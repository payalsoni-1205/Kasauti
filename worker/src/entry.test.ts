import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as entry from './worker'

describe('Cloudflare entry module', () => {
  it('wrangler.toml points at src/worker.ts', () => {
    expect(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')).toMatch(/^main = "src\/worker\.ts"$/m)
  })
  it('exports only the default handler (any other named export stops the Workers runtime)', () => {
    expect(Object.keys(entry)).toEqual(['default'])
    expect(typeof entry.default.fetch).toBe('function')
  })
})
