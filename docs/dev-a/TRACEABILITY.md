# Developer A — requirement traceability

Source documents available to this review: **Kasauti — SDLC Plan (Checkpoint 1)** (REQ-01…REQ-31, TEST-01…TEST-44, P2.6
calculation contract, §C engine contract) and the **Kasauti Build Tracker** (task IDs, F-IDs). The plan states that the
**Kasauti Prototype Final Build Baseline** (5 Dec) overrides it where they differ; that file was **not available**, so
every rule below is verified against the plan only.

Status: **Verified** = test executed and passing · **Impl., not verified** = code exists, no executed evidence ·
**Blocked** = needs a missing document, another developer or a physical device · **N/A** = not Developer A's.

## Plan requirements owned or touched by A

| Req | Source | Implementation | Tests (executed) | Result | Limitations |
| --- | --- | --- | --- | --- | --- |
| REQ-02 unsupported pieces → UNAVAILABLE unless a separately quoted part is isolated (PARTIAL) | Plan P2.1, P2.6 | `engine/compute.ts` availability, `partial` | review.test TEST-12, TEST-27; oracle `unsupported-piece`, `unsupported-in-lump`, random | Verified | Which materials count as unsupported is from the plan list (stones, lac, filled, other); baseline not seen |
| REQ-04 "nothing known" is a valid state; basis shown; no basis → UNAVAILABLE | Plan P2.1, P2.6 | `basisByPiece`, availability | review.test TEST-10a, TEST-26, TEST-28, basis table | Verified | `family_statement` (B's kind) has no plan label; shown as "family statement" |
| REQ-05 conflicting evidence side by side, no average | Plan P2.1 | `Purity.conflict` keeps all values | engine.test conflicting purity | Verified | Whether a conflict should block the calculation is not stated; engine blocks dependent values (decision D-5) |
| REQ-10 engine computes G_old, G_new, credit, bill, signed cash, C, reconciliation; matches oracle TEST-01…07; returns availability and basis; quoted and calculated kept apart | Plan P2.1, §C | `computeBreakdown`, `fine`, `cost`, `adjustments` | oracle.test (421 cases), review.test TEST-01/04/06/07 | Verified for TEST-01, 04, 06, 07 | TEST-02 (rate far from cache), TEST-03 (karat), TEST-05 (deposit) need inputs B's model lacks or are B's parser (03 verified in A-10 block) |
| REQ-11 unitemised / contradictory amount on its own line | Plan P2.1 | `adjustments` (shop vs calculation), `gst_amount_unknown` | review.test TEST-14b | Partially verified | No "not itemised" residual line type in B's model; see dependency B-4 |
| REQ-12 rounding adjustment per identity | Plan P2.1, P2.6 | `displayAdjustments` (bill, credit, cash, cost) | review.test TEST-01, TEST-04; oracle (all 421 cases) | Verified | Credit identity added beyond the plan's three (display-only) |
| REQ-13 scenarios carry provenance; reference exposure and quote sensitivity separate | Plan P2.1, P2.6 | `engine/whatif.ts` `purityScenario`, `explainScenario` | review.test TEST-07, A-12 block | Verified | Only old-piece purity scenarios |
| REQ-14 one suggested question, deterministic, conflicts still listed | Plan P2.1, §C | `explain.ts` `suggested`, `questions` | explain.test, review.test A-17 | Verified (determinism) | Priority order is A's judgement (D-7); plan's "sensitivity" implemented as largest fine grams |
| REQ-15 unconfirmed values cannot enter the engine | Plan P2.1, TEST-44 | gate in `computeBreakdown` | engine.test gate, review.test A-01, TEST-44 | Verified | Forged confirmations in edited local data cannot be detected (no signatures in this design) |
| REQ-16 read-back in words with unit | Plan P2.1 | `speech` lines (B's `numberToWords`) | explain.test speech, review.test A-13 | Verified for breakdown lines | "one rupees" grammar is in B's helper (dependency B-5) |
| REQ-17 consequential statements from fixed templates | Plan P2.1, TEST-22 | `explain.ts` catalogue | explain.test, review.test A-13, A-17 | Verified (determinism, direction) | Native Hindi review pending (human) |
| REQ-18 Hindi/English read-aloud | Plan P2.1, TEST-34 | `speech` lines; C's `ReadAloud` | trial integration test (not committed) | Blocked | Needs physical phone (TEST-34) and C's branch merged |
| REQ-25 offline money path | Plan P2.1 | pure engine, no network | browser run offline (emulated) | Verified in emulation | Physical phone in airplane mode not tested |

## Tracker items owned by A

| Tracker | Task | Status | Evidence |
| --- | --- | --- | --- |
| 0-A1 | Confirmed-input schema, validators, parser | Covered by B's schema, confirmation and parser; A verifies through the engine | review.test A-01, A-10, A-26 |
| 0-A2 | Oracle fixtures | Verified | `scripts/oracle/oracle.py`, 421 cases |
| 0-A3 | Hindi/English template catalogue; name the native reviewer | Implemented; **reviewer not named** | explain.test |
| 1-A1 | Engine incl. per-identity adjustments | Verified | oracle.test, review.test |
| 1-A2 | Breakdown screen with availability and basis labels | Verified (render + browser) | BreakdownScreen.test, browser run |
| 2-A1 | Old versions unchanged after edits and new rate (F45) | **Blocked** | B's immutable snapshots (2-B1) are not on any branch yet |
| 3-A1 | One justified what-if + method question | Verified | review.test TEST-07, A-12 |
| 4-A1 | Adversarial numeric fixtures for extraction (F55) | **Blocked** | F55 definition not available; extraction is C's |
| REV | Native Hindi review | **Blocked (human)** | — |
| 5-A | Comprehension sessions | Not started (fieldwork) | — |

## F45–F55

The tracker names these IDs but their definitions are in the Final Build Baseline, which was not available. Owners
from the tracker: F45 (B 2-B1, A 2-A1), F46 and F47 (A 0-A2/1-A1), F48 (B), F49 (C), F50 (C), F51 (B), F53 (B),
F54 (B), F55 (C, B, A 4-A1). F52 is not referenced. **No substitute definitions were invented.** A's tests for
the oracle fixtures (0-A2) and engine (1-A1) exist and pass, but cannot be labelled F46/F47 until the definitions
are seen.

## Earlier A1 safety tests → current coverage (A-15)

| Earlier A1 safety rule (superseded package) | Current coverage |
| --- | --- |
| Indian grouping, Devanagari digits, ₹ prefix | B `numbers.test.ts`; review.test A-10 |
| Refuse malformed grouping, `1e5`, NaN, Infinity, zero-width, full-width, Bengali digits | review.test A-10 |
| Very long number silently changed | Not possible now: B keeps decimal strings, engine uses BigInt (review.test A-10 2^53+1, 400-digit price) |
| More than N decimals refused, not rounded | B parser `maxDecimals` per field; B schema dp limits |
| Leading zeros refused; Western grouping refused | **Policy changed by B**: normalised / accepted. Same digits, no ambiguity (review.test A-10) |
| Mixed Latin + Devanagari refused | **Policy changed by B**: accepted as the same digits (review.test A-10) |
| Unconfirmed value refused; edit clears confirmation | engine.test gate; review.test A-01; B `confirm.test.ts` |
| Shown text ≠ stored number | Not applicable: B stores one canonical string per field |
| Ranges: weight > 0, purity ≤ 1000, percent ≤ 100 | B schema; review.test A-26 |
| Confirmation time must be a real date | **Not enforced** (B `at: z.string()`); engine does not use it. Dependency B-6 |
| Duplicate piece ids | review.test A-26 (engine now refuses) |
| Max 50 old pieces | **Not present**; no plan limit. Exact arithmetic has no overflow; see A-14 |
| Credit forms (purity, per-gram, lump) | B schema; oracle named cases |
| Fixtures F1–F6 | oracle `golden`, `refund`, `per-gram-making`, `as-is-rate`, `lump-credit`, `missing-gst` |
