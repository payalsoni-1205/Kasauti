/**
 * The plan's golden case (CHK-01), as store commands.
 *
 * Synthetic R = ₹14,100 per gram of pure gold. Old: bangles 30 g at 833, chain 10 g at 916,
 * 2% deduction on value. New: necklace 40 g at 916, making 12% of gold, GST 3%.
 * Shop's figures from the plan: bill ₹5,95,977 · credit ₹4,71,885 · cash ₹1,24,093.
 *
 * Used by the "Load sample" button (flag SAMPLE) and by tests. Values are entered
 * exactly as a person would type them, but nothing is confirmed: a person still has
 * to confirm each field.
 */
import { ulid } from 'ulid'
import type { Command, Piece } from '../../store'

export function goldenCaseCommands(now: string): Command[] {
  const ev = (ppt: string) => ({ id: ulid(), kind: 'shop_declared' as const, finenessPpt: ppt, date: null, method: null, source: 'shop', simulated: false, enteredBy: 'jeweller' as const })
  const piece = (side: 'old' | 'new', description: string, grams: string, ppt: string): Piece => ({
    id: ulid(),
    side,
    description,
    grossWeight: { value: grams, unit: 'g' },
    netWeight: null,
    nonGold: 'none',
    evidence: [ev(ppt)],
  })
  const bangles = piece('old', 'bangles', '30', '833')
  const chain = piece('old', 'chain', '10', '916')
  const necklace = piece('new', 'necklace', '40', '916')

  return [
    { type: 'setRate', rate: { price: '14100', weightBasisGrams: '1', finenessBasisPpt: '1000', taxIncluded: false, source: 'sample rate', observedAt: now, synthetic: true } },
    { type: 'addPiece', piece: bangles },
    { type: 'addPiece', piece: chain },
    { type: 'addPiece', piece: necklace },
    {
      type: 'editQuote',
      n: 1,
      patch: {
        oldGold: [
          { kind: 'fineness_deduction', pieceId: bangles.id, deductionPct: '2', deductionBase: 'value' },
          { kind: 'fineness_deduction', pieceId: chain.id, deductionPct: '2', deductionBase: 'value' },
        ],
        newPieces: [{ pieceId: necklace.id, goldRupeesPerGram: null, making: { kind: 'pct_of_gold', pct: '12' }, wastagePctOfWeight: null }],
        gst: { kind: 'pct', pct: '3', base: 'gold_plus_making' },
        otherCharges: [],
        shopQuoted: { billTotal: '595977', credit: '471885', cash: '124093' },
      },
    },
  ]
}
