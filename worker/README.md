# kasauti-worker (Developer C)

Small Cloudflare Worker that turns a short voice recording into **draft** fields.
The phone app stays fully usable without it: typing always works, and every draft must be confirmed by the family.
Drafts never go straight into the calculation.

## Routes

### `GET /v1/health`
`{ ok, service, version, extraction: "enabled" | "disabled", tts: "enabled" | "disabled", sttConfigured }`

### `POST /v1/extract/audio`

```http
Authorization: Bearer <DEMO_TOKEN>
Idempotency-Key: <ULID from the app, new per recording>
Content-Type: multipart/form-data
  audio: WebM/Opus (what Chrome on Android records), ≤ 256 KB, ≤ 30 s   (WAV accepted for test fixtures)
  meta:  {"lang":"hi-IN"|"en-IN","consentId":"<ULID>","docRev":7,"clientVersion":"0.1.0"}
```

`200 { ok, requestId, docRev, transcript, languageCode, durationMs, drafts, unused, asks, refused, mapper: "rules", warnings }`
(drafts: see `src/extract/README.md`; every draft is `confirmed: false`. The app must drop the answer if `docRev` ≠ its
current revision.)

### `POST /v1/extract/text`
`{ "transcript": "...", "docRev": 7 }` → the same drafts for a typed or corrected transcript. Same gate (kill switch,
origin, token, rate limit); no provider is called; no Idempotency-Key (deterministic).

### Rate limits and spending protection (C7.2)
Three layers. What each one really protects:
1. **In-memory, per worker instance** (checked before any body is read): extract 6/min per client and 30/min overall;
   TTS 20/min per client; hourly guards `TTS_MAX_PER_HOUR` (60) and `LYZR_SHADOW_MAX_PER_HOUR` (20). One instance only.
2. **Cloudflare rate-limit bindings** (`[[ratelimits]]` in `wrangler.toml`), checked **right before every paid call**
   (Sarvam STT, Sarvam TTS on a cache miss, Lyzr): STT 6/min per client IP and 30/min per location; TTS 20/min per
   client and 60/min per location; Lyzr uses the extraction per-location binding under its **own key** (`lyzr:all`), so STT
   (`stt:all`) and Lyzr each get their own 30/min counter — they do not share one allowance. Each Cloudflare location has
   its own counters and short overshoot is possible. Cloudflare counts
   **per location and eventually consistently** — a backstop against one phone or script, **not a global quota and
   not a spending cap**. Keys use `CF-Connecting-IP` (set by Cloudflare), never caller-chosen ids. **Fail closed:** if
   a binding is missing or fails, the paid call is refused (503 `protection_unavailable`). `/v1/health` reports
   `edgeRateLimit: true` only when all four bindings are present. `/v1/extract/text` calls no provider and is not
   edge-limited.
3. **Provider side** (Sarvam / Lyzr dashboards): what limits exist there (hard cap vs alert only, prepaid vs postpaid)
   must be checked in each dashboard and written down — an alert is not a cap.

**CORS is not authentication.** `ALLOWED_ORIGINS` only tells browsers which site may read answers; anyone can send
requests directly. The demo token is the access control.

**Identity limits.** Rate-limit keys use the client IP: phones on the same Wi-Fi or carrier NAT share one bucket, and an
IP is not a user identity. Fine for a closed demo; real customer use needs per-user/device authentication.

**Replays.** A replayed recording costs no provider call (its in-memory hit is refunded), but every audio request —
fresh or replay — first spends a separate non-refundable ingress allowance (20/min per client, 100/min per instance),
because parsing, inspecting and hashing still cost CPU.

**Demo token and the web app.** Sarvam and Lyzr keys exist only as Worker secrets, never in the web app. The demo
token must not be built into the public bundle either: the operator types it once per phone (stored on that phone),
it expires at `DEMO_TOKEN_EXPIRES_AT` (set to the demo day) and is rotated after the demo. Check a build with
`npm run secret-scan -- ../dist`: it takes the values from `.dev.vars` or environment variables (CI), searches every file
including source maps for each value and its base64 / URL-encoded forms, never prints them, and exits 2 (INCOMPLETE)
if any of the three values is unknown or a file cannot be read. A clean result means "these values were not found",
not "no leak is possible".

Requirements for the app (C5): the token is never put in a URL, console log, analytics event, error message or the
build; it is kept in memory or `sessionStorage` (not `localStorage`) with a "forget token" button; it stops working at
`DEMO_TOKEN_EXPIRES_AT` (set to the demo day) and is replaced after each demo with `npx wrangler secret put DEMO_TOKEN`.

**Logs:** `logpush = false` and `[observability] enabled = false` — Cloudflare stores no request logs or console
lines. `npx wrangler tail` still shows live lines while someone is watching. The only console output the worker
writes is the Lyzr shadow metric line (`console.log`, only when `LYZR_SHADOW=true`): counts and outcome codes, no
transcript, values, reply text or keys (tested with the real default logger).

### `POST /v1/tts` (C6 read-aloud)
`{ "text": "बासठ हज़ार पाँच सौ रुपये प्रति दस ग्राम", "lang": "hi-IN" | "en-IN" }` → `audio/wav`.
- Own kill switch `TTS_ENABLED` (exactly `true`; `false` in `wrangler.toml`), then origin, token, rate limit (20/min per client).
- Text: 1–300 characters, no control characters. Build it with `speakValue()` (`src/tts/speak.ts`), which writes numbers
  as words ("62500" → "बासठ हज़ार पाँच सौ") so TTS never guesses; every phrase is checked by reading it back with C3.
- **Credits:** the same sentence again within 10 min comes from memory (`X-TTS-Cache: hit`, no Sarvam call);
  at most `TTS_MAX_PER_HOUR` (default 60) new sentences per hour per instance, then 429 and the screen shows the text.
- Sarvam `bulbul:v3`, one 15 s deadline for headers + body, reply capped at 2 MB and checked to be a WAV.
- Failures: 503 `tts_disabled` / `provider_not_configured`, 429, 502 `provider_error`, 504 `timeout` — the app then
  just shows the text.

Errors: `{ ok:false, requestId, error:{ code, message }, retryAfterS? }`. Every message tells the family to record again or type.

Checks, in this order:

| # | Check | Failure |
| --- | --- | --- |
| 1 | Kill switch: `EXTRACTION_ENABLED` must be exactly `true` | 503 `extraction_disabled` |
| 2 | Browser `Origin`, if sent, must be in `ALLOWED_ORIGINS` | 403 `origin_not_allowed` |
| 3 | Demo token valid and not expired (missing server config fails closed) | 401 `bad_token` |
| 4 | Rate limit: 6/min per client IP, 30/min overall (per instance, best effort). A cache replay is refunded, so retries do not use it up | 429 `rate_limited` + `Retry-After` |
| 5 | `Idempotency-Key` is a ULID; it is scoped to the client (IP), so one phone's key never reaches another's answer | 400 `missing_idempotency_key` |
| 6 | Same key still running (same client) | 409 `duplicate_in_flight` |
| 7 | Body read with a hard cap (also when `Content-Length` is missing or wrong) | 413 `too_large` |
| 8 | Multipart with exactly one `audio` file part and one `meta` part | 400 `invalid_body` |
| 9 | `meta` fields valid; unknown fields refused | 400 `invalid_meta` |
| 10 | Real format from the file's bytes (not the label): WebM with Opus, or 16-bit PCM WAV | 415 `bad_codec` / 422 `audio_rejected` |
| 11 | Real duration ≤ 30 s, ≥ 0.5 s. WebM: the largest of the **Opus frame count** (what a decoder plays), block timestamps and the Duration header, so forged timestamps cannot hide audio. WAV: data size | 422 `too_long` / `too_short` |
| 12 | Silence never sent to Sarvam: WAV by loudness; WebM by Opus packet density (≥ 95 % of packets ≤ 0.25 bytes/ms; Chrome writes 8-byte packets for silence) | 422 `no_speech` |
| 13 | Same key + same audio + same `meta` → stored answer replayed (60 s), no second Sarvam call. Anything else under that key refused, with no transcript | 422 `idempotency_key_reused` |
| 14 | Sarvam `saaras:v4`, `codemix`, 20 s timeout; gold key-word list (`keyterms`) when `STT_KEYTERMS=true` (default in `wrangler.toml`; live A/B: "Priority" → "शुद्धता", the meaning preserved) | see below |
| 15 | Filler-only transcript (Sarvam returned "हाँ।" for 3 s of silence) | 422 `no_speech` |

| Sarvam result | Worker answer |
| --- | --- |
| transcript | 200 |
| empty / filler-only transcript | 422 `no_speech` |
| 400 / 413 / 422 | 422 `audio_rejected` |
| 429 | 429 `rate_limited` + `Retry-After: 60` |
| 401 / 403 / bad JSON / other errors | 502 `provider_error` (details never shown) |
| no answer / network down | 504 `timeout` |
| no key on server | 503 `provider_not_configured` |
| any unexpected crash | 500 `internal` (no details) |

## What these controls do *not* guarantee

- **Rate limit and duplicate protection live in memory per Worker instance.** Cloudflare can run several instances or restart one, so they are best effort, not exactly-once or a hard quota. The C7.2 Cloudflare bindings are per location and eventually consistent, so also not a quota. A real spending ceiling exists only if a provider dashboard offers a hard cap (to be verified there); otherwise the exposure is bounded only approximately.
- **CORS is not security.** Scripts and curl ignore it; the demo token is the access control.
- **Privacy:** the worker never keeps audio. The JSON answer (including the transcript) **can be replayed for 60 seconds** so a retry gets the same answer; after that it is never served again, but it is removed from memory **lazily** (on a later request or when the instance stops), not exactly at 60 s. It is never written to disk or a database. Sarvam's and Lyzr's own retention, deletion and training use are **not yet verified** — use synthetic recordings only, and keep `LYZR_SHADOW=false`, until they are.
- **Silence detection** catches digital or near-digital silence only. A noisy shop is not "silent", and Sarvam may still turn noise into a word or number. That is why every value must be confirmed on screen (C9); the worker never confirms anything.
- **Kill switch and token are checked before any cached answer is served.**
- **Client identity = Cloudflare's `CF-Connecting-IP`.** On the deployed Worker, Cloudflare sets it at the edge and overwrites anything the caller sends, so a caller cannot pick another phone's identity. Phones behind one network (shop Wi-Fi, mobile carrier NAT) share an IP: they share the rate limit, but their keys stay separate because keys are random ULIDs and a replay also needs the exact same audio and `meta`. Under `wrangler dev` there is no such header, so all local callers share one bucket.
- **Silence check calibration (real Chrome encoder):** only exact digital zero gives 8-byte packets. Speech-like sound down to -80 dBFS and room noise at -70 dBFS give 110–179-byte packets and are always sent to Sarvam.
- **Sarvam can mishear numbers** (live: ₹62,500 once came back as ₹68,500 with HTTP 200). The worker passes text through unchanged — no hard-coded replacements — and every number must be confirmed by the family (C9).
- **Duration** is read from WebM block timestamps. A file can still contain audio the parser does not see only if it is malformed, in which case it is refused.
- iPhone Safari records MP4/AAC, which is refused by design (demo phones are Android).

## Run

The Cloudflare entry point is `src/worker.ts`; it must export only `default` (the runtime refuses any other
named export). Node **24 LTS** (or 22.12+) — see `.nvmrc` and `engines` in `package.json`. Node 25 works but is outside vitest's supported range.

```bash
cd worker
npm install
npm test            # 1024 tests, no network
npm run smoke       # boots the worker in the REAL Workers runtime (wrangler dev, local) and calls it; no provider calls
npm run mutation    # C3: 57 known bugs re-introduced one at a time; each must make tests fail
npm run mutation:extract   # C4/C6/C7 safety rules removed one at a time; each must make tests fail
# Both mutation runners work in a temporary COPY of the worker: src/ is only read, so an interrupted run
# (even a forced kill) cannot leave a mutated file behind.
npm run typecheck
cp .dev.vars.example .dev.vars   # fill in locally; never commit or paste keys
npm run dev         # http://localhost:8787/v1/health
```

## Laptop probe (real Sarvam calls)

```bash
node scripts/sarvam-probe.mjs check        # key works?
node scripts/sarvam-probe.mjs roundtrip    # 7 Hindi gold sentences: TTS → STT, both modes
node scripts/sarvam-probe.mjs negative     # wrong key, empty, garbage, silence
node scripts/sarvam-probe.mjs stt my.m4a [hi-IN|en-IN|unknown] [codemix|transcribe]
npm run dev   # then, in a second terminal:
node scripts/sarvam-probe.mjs worker scripts/out/rate.wav    # through the worker, incl. a retry
node scripts/sarvam-probe.mjs keyterms "C:\path\V12.m4a"     # with vs without the gold key-word list
```

## Real end-to-end test through the worker (your voice, real Sarvam)

Two terminals in `worker/`:
```bash
npm run dev          # terminal 1: the worker on http://localhost:8787
npm run recorder     # terminal 2: test page on http://localhost:5173
```
Open http://localhost:5173 in Chrome or Edge, allow the microphone, press **Record**, speak, press **Stop**.
The page records exactly like the phone app will (WebM/Opus, 24 kbps, stops at 25 s), sends it with `meta` and an
`Idempotency-Key`, and shows the answer. **Send again** must show "replayed from cache, no Sarvam call".
Generated audio goes to `scripts/out/` (git-ignored). The key is read from `.dev.vars` and never printed.

## Number parser (C3)

`src/numbers/` reads numbers, units, rate basis, corrections, ambiguity, unknown and zero values from a transcript. See `src/numbers/README.md`. It is a library for C4; the `/v1/extract/audio` response is unchanged (`drafts: []`).

## Test fixtures

`test/fixtures/` holds synthetic audio only (tones and Chrome's fake microphone), never real voices:
`chrome-3s.webm`, `chrome-31s.webm` (real Chrome MediaRecorder output: unknown-size elements, no Duration header),
`chrome-silence-3s.webm`, `chrome-hiss-3s.webm`, `chrome-voicelike-3s.webm` (real Chrome Opus encoder fed by WebAudio),
`ff-silence-3s.webm`, `ff-hiss-6k.webm`, `tone-*.webm` (ffmpeg), `tone-3s.ogg`, `tone-3s.m4a` (refused formats).

Deploy (C7, C's own Cloudflare account): `npx wrangler login`, `npx wrangler secret put SARVAM_API_KEY` (and `DEMO_TOKEN`, `DEMO_TOKEN_EXPIRES_AT`), `ALLOWED_ORIGINS` in `wrangler.toml` is B's app, `https://kasauti-ochre.vercel.app` (exact origin, no path or trailing slash), then `npm run deploy`.
For local work, `worker/.dev.vars` overrides it with `ALLOWED_ORIGINS=http://localhost:5173` (that file is gitignored and never deployed).
