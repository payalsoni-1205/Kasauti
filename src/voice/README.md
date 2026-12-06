# src/voice — C's voice module (C5, C9, C10)

Owned by C. B mounts it; nothing in `src/store` or `src/screens` is changed by this folder.

## What it does

- **VoicePanel**: the family speaks (or types) what the shop said. The panel shows what was heard,
  each draft value with its words, the reason it may be unsure, and a "Save as drafts (not confirmed)"
  button that sends `{ type: 'addDraftSet' }` through B's `send`. Nothing is ever confirmed here.
- **Demo mode** (default when no code is entered): four synthetic sample sentences with the worker's
  real drafts (`fixtures.ts`). No network, no microphone, no credits. Shown with "Sample — not from this shop".
- **Live mode**: the demo code is typed in (password field), kept in memory, and only kept in
  `sessionStorage` if "remember until this tab closes" is ticked. "Forget demo code" clears both.
  The code is sent only in the `Authorization` header.
- **Recording**: WebM/Opus only, stops at 25 s, ≈100 KB. Browsers that can only make MP4 (older
  iPhone Safari) are told to type or use Chrome. Recording needs the family's consent box ticked;
  un-ticking it, switching to demo or forgetting the code throws the recording away unsent.
- **Read-aloud**: the phone's own voice first. The cloud voice (`/v1/tts`) only if the phone has no voice
  for that language and the family ticked "read aloud from the internet".

## Mounting (B)

```tsx
import { isOn } from '../../app/flags'
import { VoicePanel } from '../../voice'

{isOn('VOICE') && <VoicePanel doc={doc} send={send} busy={busy} lang={lang} onSaved={() => setStep('confirm')} />}
```

Where: EntryScreen, above the step content (or on the Rate / Terms steps). Then on the Confirm step,
B reads `doc.drafts.at(-1)` and, for each draft, `matchFields(draft, doc)` from this module:

- one match → show the draft next to that field as a suggestion (never prefilled as confirmed);
- several → "which piece?" picker;
- none → "add this piece or term first".

Only `status: 'ready'` drafts may be offered as a one-tap fill; `conflict` and `review` are shown with their reasons, never filled.

## Settings

- `VITE_VOICE_API_URL` (build time, optional): worker address. Default `https://kasauti-worker.kasauti-c.workers.dev`.
  Not a secret. The demo code is never a build setting.
- The worker must list the app's exact origin in `ALLOWED_ORIGINS` (`https://kasauti-ochre.vercel.app`).

## Tests

`npm test` runs `src/voice/*.test.ts(x)`. The worker's `src/voice-fixtures.test.ts` checks that
`fixtures.ts` still equals what the extractor gives, and that `ISSUE_TEXT` covers every issue code.
