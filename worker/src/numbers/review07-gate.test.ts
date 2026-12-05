// Astra's independent review 07 gate — copied VERBATIM from the review (do not edit).
import { describe, it, expect } from 'vitest'
import { parseQuantities as p, type ParseResult } from './index'
const cases: [string, string, (r: ParseResult) => boolean][] = [
["qualifier","approximately, 10 grams",r=>!r.quantities.some(q=>q.status==="stated")],
["qualifier","लगभग वजन 10 ग्राम",r=>!r.quantities.some(q=>q.status==="stated")],
["negation","10 grams is not correct",r=>!r.quantities.some(q=>q.status==="stated")],
["negation","making charge ₹500 is not final",r=>!r.quantities.some(q=>q.status==="stated")],
["correction","10 grams नहीं 12 grams नहीं",r=>!r.quantities.some(q=>q.status==="stated")],
["correction","10 grams नहीं 12 karat",r=>!r.quantities.some(q=>q.corrects!==undefined)],
["range","between roughly 10 and 12 grams",r=>!r.quantities.some(q=>q.status==="stated")],
["range","10 grams to about 12 grams",r=>!r.quantities.some(q=>q.status==="stated")],
["range","10 से करीब 12 ग्राम",r=>!r.quantities.some(q=>q.status==="stated")],
["basis","₹500 per 10-12 grams",r=>r.issues.length>0&&!r.quantities.some(q=>q.status==="stated")],
["basis","₹500 per 1/2 gram",r=>r.issues.length>0&&!r.quantities.some(q=>q.status==="stated")],
["basis","₹500 per 10 grams approximately",r=>!r.quantities.some(q=>q.status==="stated")],
["basis","₹500 per 10 grams per day",r=>!r.quantities.some(q=>q.status==="stated")],
["unsupported","1 / 2 gram",r=>r.issues.length>0&&!r.quantities.some(q=>q.status==="stated")],
["sign","₹ + 500",r=>r.issues.length>0&&!r.quantities.some(q=>q.status==="stated")],
["sign","—500 rupees",r=>r.issues.length>0&&!r.quantities.some(q=>q.status==="stated")],
["zero","making charge possibly waived",r=>r.zeros.length===0],
["zero","maybe no GST",r=>r.zeros.length===0],
["zero","GST free if total exceeds ₹500",r=>r.zeros.length===0],
["zero","GST will not be fully waived",r=>r.zeros.length===0],
["control","one point 05 grams",r=>r.quantities.length===1&&r.quantities[0]?.value==="1.05"&&r.quantities[0]?.status==="stated"],
["control","9007199254740993.000000000000000001 grams",r=>r.quantities[0]?.value==="9007199254740993.000000000000000001"],
["control","१०.०५ ग्राम",r=>r.quantities[0]?.value==="10.05"],
["control","१2 ग्राम",r=>r.quantities.length===0&&r.issues[0]?.code==="invalid_number"],
["control","12 oz",r=>r.quantities.length===0&&r.issues[0]?.code==="unsupported_expression"],
["control","₹500 per 0 grams",r=>r.quantities.length===0&&r.issues[0]?.code==="invalid_basis"],
["control","10–12 grams",r=>r.quantities.length===2&&r.quantities.every(q=>q.status==="ambiguous")],
["control","not 22K916",r=>r.quantities.length===2&&r.quantities.every(q=>q.status==="negated")],
["control","no GST information",r=>r.zeros.length===0&&r.unknowns[0]?.subject==="gst"],
["control","not 10 grams, 12 grams",r=>r.quantities[0]?.status==="superseded"&&r.quantities[1]?.status==="stated"],
["control","₹500 per gram",r=>r.quantities[0]?.per?.value==="1"&&r.quantities[0]?.per?.unit==="g"],
["control","10 grams and 20 karat",r=>r.quantities.every(q=>q.status==="stated")&&r.quantities.map(q=>q.unit).join(",")==="g,karat"]
];
describe('Independent review07 prototype gate', () => {
  for (const [group, text, check] of cases) {
    it(group + ': ' + text, () => {
      const r = p(text)
      expect(r.confirmed).toBe(false)
      expect(check(r), JSON.stringify(r)).toBe(true)
      for (const item of [...r.quantities, ...r.zeros, ...r.unknowns, ...r.issues]) {
        expect(text.slice(item.span.start, item.span.end)).toBe(item.span.text)
      }
    })
  }
})
