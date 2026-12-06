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
- **Recording**: WebM/Opus only, stops at 25 s, ≈100 KB. Support is detected with
  `MediaRecorder.isTypeSupported`, never guessed from the browser name. A browser that cannot make WebM
  (some iPhone Safari versions make only MP4) gets manual entry and the demo samples; no browser switch is promised. Recording needs the family's consent box ticked;
  un-ticking it, switching to demo or forgetting the code throws the recording away unsent.
- **Read-aloud**: the phone's own voice first. The cloud voice (`/v1/tts`) only if the phone has no voice
  for that language and the family ticked "read aloud from the internet".

- **Uploads and retries**: a network failure is retried once with the same `Idempotency-Key`, so the
  worker can replay instead of calling Sarvam again. The worker keeps keys in memory per instance, so this
  lowers the risk of a double charge; it is not exactly-once billing.
- **Precision**: a draft's `value` is the normalised number (`18.45`); `sourceText` keeps the words as heard
  (`18.450 ग्राम`). Whether the trailing zero should become part of the stored value is A's contract decision.
- **ReadAloud (C8)**: reads A's breakdown sentences. "Read all" uses only the phone's voice; if the phone has
  none, per-line buttons appear, which use the cloud voice only with the family's consent.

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

### Breakdown read-aloud (A / B)

```tsx
import { ReadAloud } from '../../voice'
// in BreakdownScreen, after `const e = explain(b, doc, lang)`:
{isOn('VOICE') && <ReadAloud texts={e.lines.map((l) => l.speech)} lang={lang} />}
```

## Settings

- `VITE_VOICE_API_URL` (build time, optional): worker address. Default `https://kasauti-worker.kasauti-c.workers.dev`.
  Not a secret. The demo code is never a build setting.
- The worker must list the app's exact origin in `ALLOWED_ORIGINS` (`https://kasauti-ochre.vercel.app`).

## Tests

`npm test` runs `src/voice/*.test.ts(x)`. The worker's `src/voice-fixtures.test.ts` checks that
`fixtures.ts` still equals what the extractor gives, and that `ISSUE_TEXT` covers every issue code.
