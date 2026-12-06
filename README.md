# Kasauti

Helps a family understand a plain-gold jewellery exchange before they hand over their gold.
Prototype for the GAVS Hackathon 2026, Round 2.

Installable web app (PWA). Everything about money and the record runs on the phone; nothing is stored on a server.

## Run locally

```bash
npm install
npm run dev       # open the printed URL
npm test          # unit tests
npm run lint
npm run build     # production build into dist/
npm run preview   # serve the build (service worker active)
```

## What's in the code

| Folder | What | Owner |
| --- | --- | --- |
| `src/app` | App shell: update prompt, online status, flags, shared store instance | B |
| `src/store` | Local store: ExchangeDoc types, reducer, Dexie repository, persistent storage, tab lock | B |
| `src/screens` | Home screen | B |
| `src/screens/entry` | Typed entry + confirmation screen, number parsing and read-back in words | B |
| `public` | Icons for install | B |
| `src/engine` | Calculation engine: exact arithmetic, breakdown, what-if, oracle cases | A |
| `src/explain` | Fixed Hindi/English explanation templates, questions to ask the shop, read-aloud text | A |
| `src/screens/breakdown` | Breakdown screen (step 5 of the entry flow) | A |
| `scripts/oracle` | Independent Python oracle that generates `src/engine/oracle-cases.json` | A |

Other folders are added by their owner when their task starts.

## Store rules

- Screens change an exchange only through `repo.dispatch(docId, expectedRev, commandId, command)`.
- Create the `commandId` when a screen opens (`newCommandId()`), not on tap, so a double tap is ignored.
- Money, weight and fineness are decimal **strings**, never JS numbers. The store refuses to save anything else.
- `src/store/types.ts` is a temporary copy of the RFC schema. When `src/contracts` (A) merges, it becomes a re-export.

## Branches

- `main` stays working. One branch per task: `<a|b|c>/<task-id>-<short-name>`.
- Pull `main` before starting a task.

## Entry + confirmation (task 1-B1)

- Steps: Rate → Pieces → Terms → Confirm.
- Numbers accept Latin or Devanagari digits, Indian (1,24,093) or international (124,093) commas, `₹` and `%`.
  Anything ambiguous (`10,5`, `1e3`, `22K` for purity) is refused, never guessed or rounded.
- Every value that changes money is listed on the Confirm step with its read-back in Hindi and English words.
  A confirmation stores the exact value confirmed; editing the value anywhere clears it.
- Add `?flags=SAMPLE` to the URL to get a "Load sample exchange" button that fills the plan's golden case (still unconfirmed).

## Field keys (proposed for C's voice drafts)

The confirm screen and the store identify each value by a key. Voice drafts should map onto the same keys:

| Key | Value |
| --- | --- |
| `rate.price` | gold rate (with per-grams and purity basis) |
| `piece.<id>.grossWeight` / `piece.<id>.netWeight` | grams |
| `piece.<id>.nonGold` | none / stones / lac / filled / other |
| `piece.<id>.evidence.<id>.fineness` | purity, e.g. 916 |
| `quote.old.<pieceId>.deductionPct` / `.rupeesPerGram` · `quote.old.lump.<i>` | old-gold terms |
| `quote.new.<pieceId>.making` / `.wastagePct` / `.goldRate` | new-piece charges |
| `quote.gst` · `quote.other.<i>` | GST, other charges |
| `quote.shop.billTotal` / `.credit` / `.cash` | the shop's own totals |

## Engine and breakdown (A)

- `computeBreakdown(doc)` calculates only when the exchange is complete **and every material value is confirmed**.
  Otherwise it returns `not_ready` (what is missing) or `unconfirmed` (which keys). It never reads `drafts`.
- All money is exact fractions (BigInt); nothing is rounded until it is shown, always half-up.
- An amount that cannot be worked out is `unavailable` with reasons, never 0: stones/lac/filling (plain gold only),
  missing or conflicting purity, net weight missing, rate including GST, GST amount unknown.
- The shop's own totals are compared with the calculation: `match`, `rounding` (under ₹1), `differs`, or `cannot_check`.
- `explain(breakdown, doc, lang)` gives fixed sentences (`text` for the screen, `speech` with numbers in words for read-aloud)
  and up to 3 questions to ask the shop. Hindi wording needs native-speaker review (plan Q7).
- What-if (flag `WHATIF`): a different old-gold deduction %, always labelled as a scenario.
- Oracle: `python3 scripts/oracle/oracle.py` regenerates 14 plan cases + 400 seeded random cases;
  `src/engine/oracle.test.ts` checks the engine against every one, exactly.
