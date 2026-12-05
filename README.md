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
| `src/screens` | Screens (home now; entry + confirmation next) | B |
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
