# C3 — spoken-number parser (`worker/src/numbers`)

`parseQuantities(transcript)` reads every number in a Sarvam transcript, exactly, with its unit, rate basis and
the words it came from. It does **not** decide which field a number belongs to (C4) and **never confirms** anything
(C9): every result has `confirmed: false`.

```ts
parseQuantities('अड़सठ हज़ार नहीं, बासठ हज़ार पांच सौ रुपये दस ग्राम का')
// quantities: [
//   { value: '68000', unit: 'INR', per: { value: '10', unit: 'g' }, status: 'superseded', supersededBy: 1, unitInferred: true, ... },
//   { value: '62500', unit: 'INR', per: { value: '10', unit: 'g' }, status: 'stated', corrects: 0, ... } ]
```

| Part | Reads |
| --- | --- |
| C3.1 digits | `62,500`, `₹1,20,000.`, `१२.५`, `12.5`. Same rules as Developer A's `parseIndianNumber` (Indian grouping only, no mixed scripts, one decimal point). Invalid forms (`1,2,0,00`, `120,000`, `12.5.3`, `1२`) → `issues`, no value |
| C3.2 Hindi words | 0–99 (each its own word, with Sarvam's spelling variants), सौ, हज़ार, लाख, करोड़, दशमलव. "बासठ हज़ार पाँच सौ" → 62500 |
| C3.3 fractions | साढ़े +½, सवा +¼, पौने −¼ (also before सौ/हज़ार/लाख: सवा लाख = 125000), डेढ़ 1.5, ढाई 2.5, आधा 0.5 |
| C3.4 English | one…ninety-nine, hundred, thousand, lakh, crore, point, "and", hyphens |
| C3.5 units, basis | ₹/रुपये/Rs → INR · ग्राम/g/gm → g · तोला · %/प्रतिशत/परसेंट → percent · कैरेट/22k → karat · 22K916 → karat + ppt. Money basis: "10 ग्राम का", "per 10 gram", "प्रति ग्राम", "/g". Money followed by a weight **without** "का"/"per" → `basisUnclear` (not guessed) |
| C3.6 meaning | "X नहीं Y" / "not X, Y" → X superseded, Y stands · "X या Y", "X-Y", "X से Y", "दस बारह" → both ambiguous · "लगभग" → approximate · "पता नहीं" → `unknowns` · "कोई making charge नहीं", "no making charge", "मजदूरी माफ़" → `zeros` |

**Values are exact decimal strings** (`Dec`, BigInt-based). No floating point.

## What C4 may use

Pipeline: transcript (C2) → candidate quantities (C3) → **unconfirmed** drafts (C4) → family confirms (C9) → confirmed
inputs for A's engine. Only quantities with `status: 'stated'` may become draft candidates. `stated` is necessary,
not sufficient: C4 must still check the unit, basis and domain range for its field.

| status | meaning |
| --- | --- |
| `stated` | the speaker plainly said this value |
| `superseded` | corrected later ("10 नहीं 12", "not 10 but 12") — evidence only |
| `ambiguous` | `ambiguity.kind`: `or` / `range` / `adjacent` (alternatives, incl. "or maybe", "between X and Y", "10 to about 12"), `arithmetic` ("10 g + 2 g"), `unclear_correction` (English "10 not 12", or a "correction" between different units), `bound` (+ `bound: min/max/gt/lt`: "कम से कम", "at most", "से ज़्यादा", "से थोड़ा ज़्यादा", "तक", "or more", "exceeds"), `approximate` ("लगभग", "around", "के आसपास", "or so", "approximately"), `hedged` ("maybe", "शायद", "not exactly", "हो सकता है", "is not correct/final", "पक्का नहीं", and conditions: "if", "अगर", "मान लो", "suppose"), `basis_unclear` (money next to a weight with no clear "का"/"per" — both are ambiguous), `stone_carat` ("22ct diamond"), `conflicts_with_unknown` / `conflicts_with_zero` |
| `negated` | "not 22 karat", "22 कैरेट नहीं है", "₹500 प्रति ग्राम नहीं" |

A compact hallmark ("22K916") is one claim: karat and fineness are linked (`hallmark`) and always share one status.

**Qualifier scope.** A qualifier before or after a number reaches it across up to 4 subject words, linking verbs and
articles ("लगभग वजन 10", "weight is approximately 10", "10 grams is not correct", "₹500 per 10 g, maybe"), never across
a sentence end or another number. A correcting value ("10 नहीं 12") still gets its own qualifier/negation check.

`basisUnclear` — money next to a weight with no clear "का"/"per". `bare` — one small word, maybe not a number.

`issues` — text that looked like a number but was refused, **with no value returned**: `invalid_number` (malformed,
leading ".", "+", "एक दशमलव"), `negative_number`, `invalid_fraction`, `invalid_basis` (after "per": missing weight,
negative, zero, kg/mg, "per piece"), `unclear_unit` ("5k"), `unsupported_expression` (माशा, रत्ती, kg, kilograms, mg,
quintal, $, "1e3", "1/2", "12abc", "and a quarter").

**zeros vs unknowns.** A zero is recorded only when the speaker clearly and unconditionally says no charge applies: "no making charge",
"कोई … नहीं है", "बिना …", "… free / माफ़ / waived", "… नहीं लगेगा", "not applicable / लागू नहीं". Only charges (making,
deduction, GST, wastage) can be zero. Everything else — "GST not included", "making charge बताया नहीं", "no GST
information", a bare "GST नहीं", any negated purity/weight/rate — is **unknown**. "not waived", "माफ़ नहीं", "GST
included" record nothing. A zero claim in a clause with a hedge, condition, partial word or question ("maybe no GST",
"possibly waived", "should be waived", "free if total exceeds ₹500", "not fully waived", "GST waived?") is recorded as
**unknown**, never zero. A number for the same charge in the same clause marks both as conflicting (`conflict: true`).

**Rate basis.** A rate and its basis are one expression. If the basis after "per/प्रति//" is not exactly one positive
weight in g or tola ("per 10-12 grams", "per 1 / 2 gram", "per about 10 grams", "per 10 grams per day", "per 2 kg"),
the whole expression is refused (`invalid_basis`) and none of its parts become separate quantities.

Spans index the **original** transcript (no normalisation), so the confirm screen can highlight the exact words.

## Known limits (each fails safe: issue or non-'stated', tested in `review05.test.ts`)

- Traditional units (माशा, रत्ती, आना), kg, mg, ounces, dollars → `unsupported_expression`, no value; a number right
  after them ("12 kg 500 g") is part of the refused measurement.
- Signs: "-", "−", "–", "—", "+", "minus" before a number or number word → refused. "₹500 grams", "Rs 10 grams" → `unclear_unit`.
- "and a quarter", "and three quarters" → `unsupported_expression`. Only "and a half" is supported.
- Non-idiomatic stacks ("साढ़े सात सौ पचास", "डेढ़ हज़ार पाँच सौ") → split and marked ambiguous, never summed.
- English "X not Y" → ambiguous (it can mean either correction).
- Qualifiers are recognised from fixed word lists (bounds, approximation, hedges, conditions, "not included"…). An
  unlisted qualifier (a new idiom) is not detected; that number stays `stated` and is still only an unconfirmed draft
  until the family confirms it (C9).
- Past vs present ("12 ग्राम था, अब 10 ग्राम है") is not distinguished; both are `stated`.
- Competing values across sentences ("no GST. GST 3 percent", two different rates) are C4's job (explicit conflict).
- Which charge a number belongs to is decided in C4; C3 only uses nearby subject words to detect conflicts.
- Karat is not converted to fineness (domain rule for A/C4).
- Which field a number belongs to ("making charge 500") is decided in C4, not here.

`npm run mutation` re-introduces 57 known bugs one at a time (55 in `parse.ts`, 2 in `lexicon.ts`); each must make tests fail (an error does not count).
