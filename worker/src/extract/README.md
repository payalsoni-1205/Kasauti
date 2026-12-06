# C4 — transcript → unconfirmed drafts (`worker/src/extract`)

```
transcript ─► C3 parseQuantities ─► eligible candidates ─► mapper ─► validator ─► drafts (never confirmed)
                                                          rules (C4.1)
                                                          Lyzr  (C4.2, assigns ids only)
```

The mapper only says *which field* a candidate belongs to (`{candidateId, fieldId}`). **Values, units and spans come
only from C3** (INT-09). The validator (`buildDrafts`) is the only code that makes drafts, for both mappers.

## Draft (one item of B's `DraftSet.drafts`)

| field | meaning |
| --- | --- |
| `id` | `q<n>` (C3 quantity) or `z<n>` (spoken "none") |
| `key` | one of `FIELD_KEYS`; piece keys use `?` for the piece (`piece.?.grossWeight`) — the screen asks which piece |
| `value` | exact decimal string from C3 (`"62500"`, `"9.5"`, `"0"`). Never computed, rounded or converted |
| `unit` | B's FieldUnit: `grams` / `rupees` / `ppt` / `pct` |
| `kind` | making `pct_of_gold`/`per_gram`/`lump`, GST `pct`/`billed_amount` (B's kinds) |
| `basis` | rate only: `{ perGrams, finenessPpt: null, taxIncluded: null }` — purity and GST basis are never guessed |
| `side` | `old` / `new` / `null` from the words ("पुराना", "new"); both said → `null` + `side_unclear` |
| `percentBase` | making / deduction %: `gold_value` / `weight` only if spoken ("12% of gold", "5 प्रतिशत वजन पर"), else `null` + `confirm_percent_base` |
| `direction` | cash: `to_shop` ("देने हैं", "pay") / `to_family` ("मिलेंगे", "get"), else `null` → `review` |
| `sourceText`, `span` | the exact transcript words (INT-05) |
| `status` | `ready` may be prefilled · `conflict` never prefilled, show all values · `review` never prefilled, show reason |
| `issues` | blocking → `conflict`: `competing_values`, `several_statements`, `unresolved_evidence`, `unreadable_value`, `also_said_unknown`, `also_said_none` · blocking → `review`: `out_of_range`, `past_value`, `no_field_word`, `side_unclear`, `weight_kind_unclear`, `net_more_than_gross`, `hallmark_mismatch`, `confirm_direction`, `gst_inclusion_said`, `percent_base_unclear`, `percent_base_unsupported`, `not_verified` · informational (may stay `ready`): `confirm_rate_basis`, `confirm_percent_base`, `which_piece`, `gross_assumed`, `has_non_gold`, `repeated` |
| `origin` | `rules` / `lyzr` |
| `confirmed` | always `false` (INT-04) |

`Extraction` also returns `unused` (every number not turned into a draft, with a reason), `asks` (unknown purity,
karat-only…) and `refused` (C3 issues), so the screen can show them next to the transcript (INT-05, INT-07).

## What "ready" means

`ready` = may be **prefilled** for the family to confirm. It never means "may be calculated": nothing reaches A's
engine until the family confirms it (C9), and informational issues (`confirm_rate_basis`, `confirm_percent_base`,
`which_piece`, `has_non_gold`, `gross_assumed`) must be shown and resolved on the confirm screen.

## Validator rules

- **A mapper may only choose the field the spoken words point to** (`disagrees_with_words` otherwise). Lyzr can
  leave numbers out or pick a field only where the words name none — and those are never `ready` (`no_field_word`).
  So Lyzr can never make a claim safer than the rules would (Astra C410-03).
- **Every C3 number gets a deterministic claim** — field from its words plus its full meaning: value, unit, kind,
  rate denominator, side, cash direction, percent base, "GST included" — and its own blocking issues. Each draft is
  compared with every claim for its field, mapped or not. Same number with a different meaning → `competing_values`;
  the same claim again → its blocking issues carry over (Astra C410-01). Net > gross is checked against every weight
  claim, not only drafts (C410-04).
- Old/new said together → `side_unclear` for piece, purity, rate and quote fields (C410-05).
- Making "% of weight" → no `kind` and `percent_base_unsupported` (B has no such making kind); "of gold weight" is
  weight, not value (C410-02).
- Omitted numbers stay visible in `unused` (`not_mapped`, with the field their words point to).

- Candidate must exist and be C3-eligible: `stated`, not bare, not basis-unclear, not approximate, not a bound.
- Key must be in the allowlist; anything else in the mapper's object is ignored.
- Unit must fit the field (`accept`). Rate needs a spoken basis in grams; old-gold per-gram and making per-gram need
  exactly 1 g. Karat is never turned into fineness. Tola is never converted.
- Spoken words outrank the mapper: topic word (making / GST / …), old/new side and net/gross must not contradict the field.
  Grams in a sentence with a price and no weight word may be the price basis → not a weight.
- A field needs a spoken word that names it (topic word, or net/gross); only "22K916" fineness and "₹ per gram"
  rates name themselves. Otherwise `review` (`no_field_word`), never `ready`.
- **Evidence is checked against the whole transcript, not only what the mapper chose.** Every C3 number is given the
  field its words point to; another value, an ambiguous/approximate value, or a refused number for the same field
  blocks the draft even if the mapper left it out (Astra C41-01/13). Superseded and negated values do not block.
- One candidate → at most one field. One field → if values differ anywhere in the transcript, all `conflict` (INT-01).
  Piece fields said more than once stay separate (`several_statements`), even with equal values: they may be two pieces.
  A repeated non-piece value is kept once with the most cautious status and all issues (order does not matter).
- Spoken "none" gets the same side and past checks ("नए सोने पर कोई कटौती नहीं" → refused; "पहले कोई making charge नहीं था" → review).
- Net/gross and old/new are read before **and just after** the number (up to the next comma / "और" / number).
  A topic word before the last comma belongs to the previous number.
- Domain checks: net > gross → both `review`; hallmark karat vs fineness off by > 15 ppt ("22K999") → `review`.
- "not known" blocks every value of that topic (INT-02). Ranges in `RANGES` (INT-03) → `review`. Past words → `review` (INT-08).

## Known limits (fail safe)

- Two pieces in one transcript ("old 20 g and new 15 g") → weights conflict; the family picks per piece on the screen.
- Two rates (old gold / new gold) → both `conflict`; the old-gold rate is only separated when said per gram with "old".
- "पहले" means both "earlier" and "first": always treated as past (safer).
- GST on what base, "included in rate" vs "included in total", and making % base beyond gold/weight are not modelled: flagged, not guessed.
- A number with no unit ("बाकी 70,000 कैश") is not used; the family types it.
- Topic is the nearest topic word in the same sentence part; unusual phrasing gives `no_topic` (no draft), never a wrong field.

`npm run mutation:extract` removes 45 safety rules one at a time; each must make tests fail.

## C4.2 Lyzr client and C4.3 shadow mode

- `lyzr.ts` — `callLyzr` sends only this request's transcript, the eligible candidates **with a unit**, and the allowed
  keys; fixed `user_id`, new `session_id` per call, key only in the `x-api-key` header. No candidates → no call.
  Reply read up to 32 KB (streamed, cancelled past the cap), 8 s timeout, strict schema (`mappings` of exactly
  `{candidateId, fieldId}`, known ids and keys, no repeats, no other properties). Model notes are counted, never
  returned. Every failure is a value (`rate_limited`, `http_error`, `timeout`, `network`, `too_large`, `not_json`,
  `bad_shape`, …); provider error bodies are never read.
- `shadow.ts` + `LYZR_SHADOW=true` — after `/v1/extract/audio` has answered (via `waitUntil`), Lyzr runs on the same
  transcript and one metrics line is logged: candidates, outcome, ms, agree / differ / lyzrOnly / rulesOnly, validator
  rejections by reason, ready counts, model-note count, tokens. No transcript, values, reply text or keys.
  **The answer is always the rule drafts**; shadow cannot change or delay it, and a replayed request does not call Lyzr.
- `/v1/extract/text` — `{transcript, docRev}` → the same rule drafts, for a typed or corrected transcript (INT-07).
  Same gate as audio (kill switch, origin, token, rate limit); no provider is called.
- `test/fixtures/lyzr-probe/` — the live probe replies (6 Dec), replayed through the production validator in
  `lyzr-replay.test.ts` without API calls. Probes 1–3 are the exact saved replies. **Probe 4 is partial**: the probe
  saved only the first 300 characters, so the fixture keeps 4 of the 13 notes the live reply had (mappings were `[]`
  in both). The probe script now saves full replies and token counts; no new paid probe was made.
- **Credit guard:** at most `LYZR_SHADOW_MAX_PER_HOUR` (default 20, max 500; junk → 20) shadow calls per hour per
  worker instance; over it, no call and an `outcome: budget_exhausted` line. Per instance only — also set a hard
  limit in the Lyzr dashboard.
- **Deadlines (Astra R12-B01/B02):** Sarvam and Lyzr calls use one deadline for connect + headers + body
  (`src/net.ts`), which settles even if the transport ignores the abort signal; bodies are read with a byte cap and
  provider error bodies are never read.

## Astra's L01–L13 (original list) — coverage

| ID | Requirement | Where | Status |
|---|---|---|---|
| L01 | Invalid API key | `lyzr.test.ts` L09, `review12.test.ts` L02 | covered |
| L02 | Expired / revoked key → family still gets rule drafts | `review12.test.ts` "L02" (401, 403 end-to-end) | covered |
| L03 | 429 rate limit | `lyzr.test.ts` L09, `c43.test.ts` | covered |
| L04 | Timeout, incl. stalled body | `lyzr.test.ts` L08, `review12.test.ts` R12-B02 | covered |
| L05 | Malformed JSON | `lyzr.test.ts`, `c43.test.ts` | covered |
| L06 | Fabricated candidate id | `lyzr.test.ts`, `extract.test.ts` | covered |
| L07 | Duplicate mappings | same candidate twice → reply rejected; two candidates → one field → validator decides (`review12.test.ts` "L07") | covered |
| L08 | Right id, wrong financial field | `lyzr-replay.test.ts` probe 1, `review10.test.ts` T08/T09 | covered |
| L09 | Previous customer's data | fresh session per call, unknown ids rejected, live smoke test (probe 4) | **partial**: provider-side isolation is not established |
| L10 | Lyzr unavailable | `c43.test.ts` (network, 5xx) | covered |
| L11 | Empty candidate list → no call | `lyzr.test.ts` L03, `c43.test.ts` | covered |
| L12 | Oversized reply | `lyzr.test.ts` L06/L07 | covered |
| L13 | Sensitive provider error contents | `lyzr.test.ts` L13, `c43.test.ts` | covered |

## Known limits after audit 12 (documented, not fixed)

- `waitUntil`: the shadow call is started before the handler returns (a little synchronous parsing), but the answer
  never waits for Lyzr's network result.
- `/v1/extract/text` has no Idempotency-Key: it is deterministic and calls no provider, so a retry gives the same answer.
- Rate limit, idempotency and the credit guard are per worker instance (C7 adds Cloudflare-side limits).
- Provider privacy / retention / consent for sending transcripts to Lyzr: **not verified** → `LYZR_SHADOW=false`.
