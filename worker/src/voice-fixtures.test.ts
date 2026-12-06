/**
 * Drift guard for the app's demo samples (src/voice/fixtures.ts at the repo root).
 * Demo mode shows these drafts without calling the worker, so they must be exactly what
 * extractDrafts gives today. If this fails, regenerate the samples from the extractor.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractDrafts } from './extract'

const FILE = join(__dirname, '..', '..', 'src', 'voice', 'fixtures.ts')

describe.runIf(existsSync(FILE))('app demo samples match the extractor', () => {
  const src = existsSync(FILE) ? readFileSync(FILE, 'utf8') : ''
  const json = src.slice(src.indexOf('= ') + 2, src.lastIndexOf(' as const'))
  const samples = (json ? JSON.parse(json) : []) as { id: string; transcript: string; drafts: unknown; unused: unknown; asks: unknown; refused: unknown }[]
  it('has samples', () => expect(samples.length).toBeGreaterThan(0))
  for (const s of samples) {
    it(s.id, () => {
      const e = extractDrafts(s.transcript)
      expect({ drafts: s.drafts, unused: s.unused, asks: s.asks, refused: s.refused }).toEqual({ drafts: e.drafts, unused: e.unused, asks: e.asks, refused: e.refused })
    })
  }
})

const ADAPTER = join(__dirname, '..', '..', 'src', 'voice', 'adapter.ts')

describe.runIf(existsSync(ADAPTER))('app screen text covers every draft issue the worker can send', () => {
  const validate = readFileSync(join(__dirname, 'extract', 'validate.ts'), 'utf8')
  const block = validate.slice(validate.indexOf('const BLOCKING'), validate.indexOf('} as const'))
  const info = validate.slice(validate.indexOf('export type DraftIssue'), validate.indexOf('export interface Draft'))
  const issues = [...block.matchAll(/^\s+(\w+):/gm), ...info.matchAll(/\| '(\w+)'/g)].map((m) => m[1]!)
  const app = existsSync(ADAPTER) ? readFileSync(ADAPTER, 'utf8') : ''
  const text = app.slice(app.indexOf('export const ISSUE_TEXT'), app.indexOf('export const KEY_LABEL'))
  it('found the lists', () => { expect(issues.length).toBeGreaterThan(20); expect(text.length).toBeGreaterThan(0) })
  for (const i of issues) it(i, () => expect(text).toMatch(new RegExp(`^\\s+${i}: \\{ en: '[^']+', hi: '[^']+' \\}`, 'm')))
})
