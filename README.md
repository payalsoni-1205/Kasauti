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
