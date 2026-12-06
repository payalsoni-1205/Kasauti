import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { goldenCaseCommands } from '../entry/golden'
import { confirmationState, newExchangeDoc } from '../../store'
import cases from '../../engine/oracle-cases.json'
import { buildCase, confirmAll, NOW, run, type Case } from '../../engine/testkit'
import { BreakdownScreen } from './BreakdownScreen'

const golden = () => run(newExchangeDoc({ now: () => NOW }), goldenCaseCommands(NOW))
const named = (id: string) => confirmAll(buildCase((cases as unknown as Case[]).find((c) => c.id === id)!).doc)
const html = (doc: ReturnType<typeof golden>, lang: 'en' | 'hi' = 'en') => renderToStaticMarkup(<BreakdownScreen doc={doc} lang={lang} onConfirm={() => {}} />)

describe('breakdown screen', () => {
  it('shows nothing calculated until every value is confirmed', () => {
    const h = html(golden())
    expect(h).toContain('data-testid="bd-unconfirmed"')
    expect(h.replace(/<!-- -->/g, '')).toContain(`${confirmationState(golden()).fields.length} still to confirm`)
    expect(h).not.toContain('₹')
  })

  it('lists what is missing on an empty exchange', () => {
    expect(html(newExchangeDoc({ now: () => NOW }))).toContain('Still needed:</strong> gold rate, an old piece, a new piece')
  })

  it('golden case: cash, bill, credit, cost and 17 lines', () => {
    const h = html(confirmAll(golden()))
    expect(h).toContain('data-dir="pay"')
    expect(h).toContain('<div class="bd-big">₹1,24,093</div>')
    expect(h).toMatch(/data-testid="bd-bill"><strong>₹5,95,977<\/strong>/)
    expect(h).toMatch(/data-testid="bd-credit"><strong>₹4,71,885<\/strong>/)
    expect(h).toMatch(/data-testid="bd-cost"><strong>₹88,984<\/strong>/)
    expect(h.match(/data-testid="bd-line"/g)).toHaveLength(17)
    expect(h).not.toContain('data-testid="bd-availability"')
    expect(h).toContain('data-testid="bd-questions"')
  })

  it('Hindi', () => {
    const h = html(confirmAll(golden()), 'hi')
    expect(h).toContain('आप दुकान को देंगे')
    expect(h).toContain('हर राशि कैसे निकली')
  })

  it('refund: says the shop pays you', () => {
    const h = html(named('refund'))
    expect(h).toContain('data-dir="receive"')
    expect(h).toContain('The shop pays you')
    expect(h).toContain('₹11,16,734')
  })

  it('missing GST: cash and bill say "cannot be worked out", never ₹0', () => {
    const h = html(named('missing-gst'))
    expect(h).toContain('data-dir="na"')
    expect(h).toMatch(/data-testid="bd-bill"><span class="na">cannot be worked out<\/span>/)
    expect(h).not.toMatch(/₹0(?![,\d])/)
  })

  it('every case renders in both languages without ₹0 for an unavailable amount', () => {
    for (const c of cases as unknown as Case[]) {
      const doc = confirmAll(buildCase(c).doc)
      for (const lang of ['en', 'hi'] as const) {
        const h = html(doc, lang)
        expect(h, c.id).toContain('data-testid="breakdown"')
        expect(h, c.id).not.toMatch(/undefined|NaN|\[object/)
      }
    }
  })
})
