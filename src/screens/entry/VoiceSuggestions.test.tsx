import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ulid } from 'ulid'
import { apply, newExchangeDoc, type Command, type ExchangeDoc } from '../../store'
import { ConfirmPanel } from './ConfirmPanel'
import type { VoiceDraft } from './drafts'
import { goldenCaseCommands } from './golden'
import type { MatchDraft } from './VoiceSuggestions'

const NOW = '2026-12-06T10:00:00.000Z'
const run = (doc: ExchangeDoc, cmds: Command[]) => {
  for (const c of cmds) {
    const r = apply(doc, c, { now: NOW })
    if (!r.ok) throw new Error(r.message)
    doc = { ...r.doc, rev: doc.rev + 1 }
  }
  return doc
}
const golden = () => run(newExchangeDoc({ now: () => NOW }), goldenCaseCommands(NOW))
const d = (p: Partial<VoiceDraft>): VoiceDraft => ({ id: ulid(), key: 'quote.gst', value: '5', unit: 'pct', kind: 'pct', status: 'ready', issues: [], ...p })
const withDrafts = (doc: ExchangeDoc, drafts: VoiceDraft[]) => run(doc, [{ type: 'addDraftSet', draftSet: { id: ulid(), docRev: doc.rev, createdAt: NOW, drafts } }])
/** Stand-in for C's matchFields: piece keys → every piece on the matching side. */
const match: MatchDraft = (draft, doc) =>
  draft.key.startsWith('piece.?')
    ? doc.pieces.filter((p) => !draft.side || p.side === draft.side).map((p) => draft.key.replace('piece.?', `piece.${p.id}`))
    : [draft.key]
const html = (doc: ExchangeDoc, m: MatchDraft | null = match) =>
  renderToStaticMarkup(<ConfirmPanel doc={doc} send={async () => ({ ok: true })} busy={false} lang="en" {...(m ? { matchDraft: m } : {})} />).replace(/<!-- -->/g, '')

describe('voice suggestions on the Confirm step', () => {
  it('nothing shown without C’s matcher (flag off) or without drafts', () => {
    expect(html(withDrafts(golden(), [d({})]), null)).not.toContain('voice-suggestions')
    expect(html(golden())).not.toContain('voice-suggestions')
  })

  it('ready + one field → a Replace button that shows both values; manual list still there', () => {
    const h = html(withDrafts(golden(), [d({ sourceText: 'GST 5 percent' })]))
    expect(h).toContain('“GST 5 percent”')
    expect(h).toContain('Now:')
    expect(h).toContain('3% (on gold + making)')
    expect(h).toContain('5% (on gold + making)')
    expect(h).toContain('>Replace<')
    expect(h).toContain('data-testid="confirm-row"') // manual confirm list unchanged
  })

  it('conflict / review → reasons, never a button', () => {
    const h = html(withDrafts(golden(), [d({ status: 'conflict', issues: ['competing_values'] }), d({ status: 'review', issues: ['out_of_range'] })]))
    expect(h).toContain('Conflicting values')
    expect(h).toContain('competing_values')
    expect(h).toContain('Needs checking')
    expect(h).not.toContain('data-testid="voice-fill"')
  })

  it('several matching pieces → "Which piece?" and no button until one is chosen', () => {
    const h = html(withDrafts(golden(), [d({ key: 'piece.?.grossWeight', unit: 'grams', value: '12', kind: undefined, side: 'old' })]))
    expect(h).toContain('Which piece?')
    expect(h).toContain('bangles')
    expect(h).toContain('chain')
    expect(h).not.toContain('data-testid="voice-fill"')
  })

  it('no matching field → "Add this piece or term first"', () => {
    const h = html(withDrafts(golden(), [d({})]), () => [])
    expect(h).toContain('Add this piece or term first')
    expect(h).not.toContain('data-testid="voice-fill"')
  })

  it('outdated set → warning, and no Replace for a filled box', () => {
    const doc = run(withDrafts(golden(), [d({})]), [{ type: 'setLang', lang: 'en' }])
    const h = html(doc)
    expect(h).toContain('data-testid="voice-outdated"')
    expect(h).not.toContain('Replace')
    expect(h).toContain('will not replace what is there')
  })

  it('cash to the family is labelled', () => {
    const h = html(withDrafts(golden(), [d({ key: 'quote.shop.cash', unit: 'rupees', value: '5000', kind: undefined, direction: 'to_family' })]))
    expect(h).toContain('family receives ₹5,000')
    expect(h).toContain('Now:') // current shop cash
    expect(h).toContain('family pays ₹1,24,093')
  })
})
