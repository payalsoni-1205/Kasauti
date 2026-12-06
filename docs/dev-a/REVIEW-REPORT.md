# Developer A — review report (6 Dec 2026)

Branch `a/dev-a`. Starting commit `430c2b3`. Specification used: SDLC Plan (Checkpoint 1) + Build Tracker. The Final
Build Baseline that overrides the plan was **not available**; rules that only the baseline could settle are marked.
Requirement-by-requirement status: `TRACEABILITY.md`.

## Status of the 29 review items

| ID | Finding | Status | Fix or evidence | Dependency |
| --- | --- | --- | --- | --- |
| A-01 | B's confirmation binds key + exact value string (value strings carry unit, basis, kind). Edits outside the reducer, basis/kind changes, copied confirmations and AI drafts all fail the gate; reconfirm and reload work | VERIFIED | review.test A-01 (10 tests) | Forged confirmations in edited local data cannot be detected: no signatures in this architecture |
| A-02 | GST was computed on gold + **wastage** + making while the person confirmed "GST on gold + making" | FIXED | GST base = gold + making as confirmed; notice + question when wastage is charged | Baseline rule on wastage not seen |
| A-03 | Cost line called per-gram/lump gaps "deductions" (an inference shown as fact) | FIXED | "old gold credited below the rate"; questions ask, never assert | — |
| A-04 | R = price ÷ (per-grams × purity basis ÷ 1000) is the plan's rule; ₹10,000/g @916 → ₹10,917.03 | VERIFIED | review.test A-02/A-04; oracle `ibja-rate` | Rate-far-from-cache (TEST-02) needs a cached rate: B |
| A-05 | F45–F55 definitions are in the unavailable baseline | BLOCKED | Owners mapped from tracker; nothing invented | Baseline document |
| A-06 | No per-identity display adjustment: shown bill − credit = ₹1,24,092 vs cash ₹1,24,093 unexplained (REQ-12) | FIXED | `displayAdjustments` bill/credit/cash/cost; TEST-01 bill −1, cash +1, C 0; TEST-04 bill +1, C +1 | — |
| A-07 | Zero, missing, unknown, unconfirmed, invalid are distinct; nothing missing becomes 0 | VERIFIED | review.test A-07; engine.test never-zero | — |
| A-08 | Non-gold pieces stay out of scope (REQ-02). Added PARTIAL when such a piece is quoted separately | FIXED (PARTIAL) / VERIFIED (blocking) | TEST-12, TEST-27 | Baseline may allow confirmed net weight |
| A-09 | GST-inclusive rate blocks rate-dependent values with a question; included-unknown GST never added on top | VERIFIED | TEST-14b, `rate-includes-gst` | — |
| A-10 | B's parser keeps decimal strings (no precision loss); grouping/script differences from A1 are policy, not defects | VERIFIED | review.test A-10 | Policy to confirm with B |
| A-11 | One input model (B's `ExchangeDoc`), one result model (`engine/types.ts`), no import cycle | VERIFIED | `store` never imports `engine` | Contracts still in `src/store/types.ts`; plan gives them to A |
| A-12 | What-if was a deduction-% change the plan does not define | FIXED | Purity scenario per REQ-13 with provenance; isolation tests (frozen input, aliasing, reload) | — |
| A-13 | "You pay the shop ₹0" when cash was under 50 paise | FIXED | Direction follows the shown amount; settle-zero/±40p/±50p cases | — |
| A-14 | Limits come from B's schema; engine adds none (exact arithmetic) | VERIFIED | Table below | — |
| A-15 | Earlier A1 safety rules mapped to current tests | VERIFIED | TRACEABILITY.md | 2 rules not enforced (B-6, piece cap) |
| A-16 | Screen shows only engine values; no arithmetic in the UI | VERIFIED | BreakdownScreen.test; browser run | — |
| A-17 | Every ₹ figure identical in Hindi and English, line by line, all 421 cases | VERIFIED | review.test A-17 | Native Hindi review pending |
| A-18 | C's `ReadAloud` takes `lines[].speech`: actual breakdown only, words not digits, no zero for missing | VERIFIED (trial merge) | Integration test on a scratch branch | C's branch merge; physical phone |
| A-19 | Results recomputed from the stored doc on every render: no stale results; reload keeps confirmations | VERIFIED (A scope) | Browser reload; review.test A-01 | Multi-tab, interrupted save: B |
| A-20 | Engine, breakdown, scenario work offline (service worker) | VERIFIED (emulated) | Browser run offline | Physical phone |
| A-21 | A's added 5th step overflowed the tab bar at 320/360 px | FIXED | `.step` min-width/clamp; label "Result" | Back/हिंदी links 40 px tall (B) |
| A-22 | a/dev-a + b/voice-integration + c/dev-c merge with no conflicts; 896 tests, type check, lint, build pass | VERIFIED | Scratch merge, discarded | — |
| A-23 | Oracle is Python, imports nothing from the app; extended to availability, adjustments, fine grams | VERIFIED | 421 cases | Shared assumptions listed below |
| A-24 | 6 properties on seeded cases | VERIFIED | properties.test | — |
| A-25 | 24 mutations, 24 detected (M17 first survived → test added) | VERIFIED | Table below | — |
| A-26 | Forged docs: dangling reference crashed; new piece credited as old; piece credited twice; duplicate ids | FIXED | Structure check (reuses B's `checkReferences`) | One-word export in B's reducer |
| A-27 | Full regression | VERIFIED | Commands below | — |
| A-28 | Traceability | DONE | TRACEABILITY.md | — |
| A-29 | Documentation | DONE | This file, README | — |

## Confirmed defects

| # | Severity | Defect | Before | After |
| --- | --- | --- | --- | --- |
| D1 | High | Quote naming a missing piece (edited/imported doc with forged confirmations) | `TypeError` → breakdown screen crashes | `invalid` / `structure` |
| D2 | High | Old-gold quote on a new piece | New necklace credited as old gold: credit ₹9,78,176 | Refused |
| D3 | High | Piece priced twice | Credited twice: ₹8,17,197 | Refused |
| D4 | Medium | Two pieces with one id | Accepted | Refused |
| D5 | High (spec) | No display adjustments (REQ-12) | ₹5,95,977 − ₹4,71,885 = ₹1,24,092 shown beside ₹1,24,093 with no explanation | "+₹1 rounding adjustment, not a charge" |
| D6 | Medium | GST base included wastage, contrary to the confirmed "on gold + making" | GST higher than confirmed whenever wastage > 0 | Base as confirmed; question asks the shop |
| D7 | Medium | Cash under 50 paise | "You pay the shop ₹0" | "No cash changes hands (under one rupee: …)" |
| D8 | Medium (spec) | What-if not REQ-13 | Deduction % scenario, no provenance, no exposure/sensitivity | Purity scenario: exposure ₹35,109, sensitivity ₹0 on TEST-07 |
| D9 | Medium (spec) | No availability state, basis or G_old/G_new (REQ-02/04/10) | Missing | `availability`, `basisByPiece`, `fine` |
| D10 | Low | Shop difference worded as "more than the calculation" | Judging | "differs from Kasauti's calculation convention … does not mean either is wrong" |
| D11 | Medium | 5th step tab overflowed (from 430c2b3) | Page 382 px wide at 320 px | Fits at 320–430 px |
| D12 | Low | Reason order followed piece order | Same inputs reordered → different reason lists | Sorted |

Found and fixed during this review before commit: spoken "under ₹1" sentence had digits (caught by test); non-gold
piece showed basis "unknown" (caught on reading output).

## Changed files

| File | Why | Affects |
| --- | --- | --- |
| `src/engine/compute.ts` | D1–D7, D9, D12 | A |
| `src/engine/types.ts` | Availability, basis, fine grams, display adjustments, `invalid.code` | Result contract (C reads `explain`, not this) |
| `src/engine/whatif.ts` | D8: purity scenario replaces deduction what-if | A |
| `src/explain/explain.ts` | D5–D7, D10, A-03 wording, basis/fine/availability lines, one suggested question, scenario wording | C's read-aloud input (`speech`) |
| `src/screens/breakdown/BreakdownScreen.tsx` | Availability banner, suggested question, scenario panel | A |
| `src/engine/*.test.ts`, `src/explain/explain.test.ts`, `BreakdownScreen.test.tsx` | Regression, plan tests, properties | A |
| `scripts/oracle/oracle.py`, `src/engine/oracle-cases.json` | GST base, availability, adjustments, fine grams, 7 new named cases | A |
| `src/store/reducer.ts` | **B's file**: `export` added to `checkReferences` (one word) so the engine reuses B's rule | **B to approve** |
| `src/index.css` | **B's file**: `.step` can shrink (fix for A's added tab) | **B to approve** |
| `src/screens/entry/EntryScreen.tsx` | **B's file**: A's step label "Breakdown" → "Result" | **B to approve** |
| `docs/dev-a/*`, `README.md` | Documentation | — |

## Verification evidence (all executed in the cloud workspace on this commit)

| Check | Command | Result |
| --- | --- | --- |
| Baseline (430c2b3) | `npm test` | 710 passed |
| Final | `npm test` | **803 passed** (B 216, A 587), 0 failed |
| Type check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | 0 warnings, 0 errors |
| Build | `npm run build` | built; 16 precache entries |
| Oracle | `python3 scripts/oracle/oracle.py` + `oracle.test.ts` | 421/421 cases exact (Decimal and Fraction agree) |
| Random seeds | oracle 20261206 (400 cases); properties 1301 | pass |
| Mutation | 24 mutations, one at a time, source restored after each | 24/24 detected |
| Integration | scratch merge with b/voice-integration, c/dev-c | 896 passed, tsc/lint/build clean; discarded |
| Browser (emulated, Chrome 1.63 Playwright) | `vite preview` + `check.py` | Golden figures, refuse-before-confirm, scenario labelled and unsaved, reload, offline, 320/360/390/430 px both languages, keyboard reaches scenario controls, 0 console errors |
| Dependencies | `npm audit` | Production 0. Dev 4 moderate (glob, minimatch via B's `vite-plugin-pwa`; fix is a breaking upgrade) |

Not executed: physical phone, Hindi audio playback, native Hindi review, multi-tab and interrupted-save (B).

### Mutations

| # | Mutation | First detecting test |
| --- | --- | --- |
| M01 | Purity divisor 1000 → 100 | golden, oracle |
| M02 | Deduction added instead of subtracted | golden, TEST-01 |
| M03 | Rate basis ignored | oracle `ibja-rate` |
| M04 | Making % on gold + wastage | oracle random |
| M05 | GST base includes wastage | oracle random |
| M06 | GST added twice | golden |
| M07 | Missing value as 0 | never-zero tests |
| M08 | Refund sign | golden |
| M09 | Confirmation check removed | gate, screen |
| M10 | Rounding half-down | settle ±50p |
| M11 | Cost counts making twice | TEST-01 |
| M12 | Scenario writes to the exchange | A-12 frozen input |
| M13 | Structure check removed | A-26 |
| M14 | Adjustment sign flipped | TEST-01, oracle |
| M15 | Lump with non-gold piece → PARTIAL | TEST-27 |
| M16 | Direction by exact sign ("pay ₹0") | settle-plus-40p |
| M17 | Lab report labelled shop-declared | basis table (added after it survived) |
| M18 | Scenario ignores deduction | A-12 sensitivity |
| M19 | Conflicting purity ignored | conflict tests |
| M20 | Stones not blocked | unsupported tests |
| M21 | Net weight ignored | `net-weight-stated` |
| M22 | Premium sign | `shop-rate-wastage-other` |
| M23 | Rounding called "differs" | golden wording |
| M24 | GST-inclusive rate used | `rate-includes-gst` |

## Financial rules and golden case

Formulas (plan P2.6 and §C): R = price ÷ (per-grams × purity basis ÷ 1000); fine value = net weight × purity ÷ 1000 × R;
cash = bill − credit; C = R·G_old + cash − R·G_new (+ F_external, not in B's model) = deductions + shop gold premium +
wastage + making + GST + other charges. Rounding: exact fractions throughout; each shown amount rounded half-up once;
per-identity display adjustments.

| Golden (CHK-01, synthetic R ₹14,100) | Exact | Shown | Plan |
| --- | --- | --- | --- |
| Old-gold credit | 4,71,884.70 | ₹4,71,885 | ₹4,71,885 |
| Making | 61,994.88 | ₹61,995 | ₹61,995 |
| GST | 17,358.5664 | ₹17,359 | ₹17,359 |
| Bill | 5,95,977.4464 | ₹5,95,977 (lines 5,95,978 → −₹1) | ₹5,95,977, −₹1 |
| Family pays | 1,24,092.7464 | ₹1,24,093 (5,95,977 − 4,71,885 = 1,24,092 → +₹1) | ₹1,24,093, +₹1 |
| Cost C | 88,983.7464 | ₹88,984 (lines 88,984 → 0) | ₹88,984, 0 |
| Rate-basis trap | 40 × 14,100 − 5,16,624 | ₹47,376 | ₹47,376 |

The ₹1 gap is legitimate: each figure is rounded from its own exact value (1,24,092.7464 → 1,24,093), so the rounded
lines need not add up. The screen and read-aloud now say so as a "rounding adjustment, not a charge".

### Assumptions the oracle and engine share (not independently checkable without the baseline)

1. Making % is on the gold value without wastage (the confirmed label says "of gold value").
2. GST % is on gold + making (the confirmed label), not on wastage.
3. A rate that includes GST blocks rate-dependent values (no division by 1 + GST%).
4. Non-gold pieces are out of scope even with a stated net weight.
5. A conflict blocks values that depend on that piece's purity.
6. Wastage % of weight = gold value × wastage %.

## Input limits (A-14)

| Limit | Value | Where | Kind |
| --- | --- | --- | --- |
| Weight | > 0, ≤ 3 decimals (1 mg), unit g only | B schema | Plan (P2.6) |
| Net weight | ≤ gross | B schema | Physical |
| Purity | > 0, ≤ 1000, ≤ 1 decimal | B schema | Physical / plan |
| Percent | 0–100, ≤ 2 decimals | B schema | Plan |
| Rupees | ≤ 2 decimals | B schema | Plan |
| Pieces, rate, amounts maximum | None | — | No plan limit; exact arithmetic cannot overflow. An implementation-protection cap is B's call |
| Scenario purity | > 0, ≤ 1000, ≤ 1 decimal | `whatif.ts` | Same as B's purity |

## Dependencies

**Developer B**
1. Approve three small edits in B files (table above). Acceptance: B's tests still pass (they do: 216).
2. Move shared types to `src/contracts` when ready (plan gives contracts to A); A will then re-export. Acceptance: no consumer import changes.
3. 2-B1 immutable accepted snapshots, so A can write 2-A1/F45 tests. Acceptance: editing working data leaves version N's snapshot byte-identical.
4. A "not itemised / doesn't add up" residual line type (REQ-11) and an external-cost field (F_external) if the baseline requires them.
5. `numberToWords('1', 'en', 'rupees')` says "one rupees". Acceptance: "one rupee".
6. Optional: validate `Confirmation.at` as an ISO time; consider a cap on pieces.
7. `vite-plugin-pwa` dev advisories; Back/हिंदी links are 40 px tall (44 px target).
8. Cached reference rate for TEST-02 (rate far from cache → re-confirm) and deposits for TEST-05 (`cashDueAtCounter`).

**Developer C**
1. Merge `c/dev-c` (C8 read-aloud). Mount per C's README; A approves B adding the one `<ReadAloud>` line.

**Missing specification**: Final Build Baseline (F45–F55 definitions, wastage/making/GST conventions, non-gold policy).

**Human / physical device**: native Hindi review (REV) and reviewer name (0-A3); TEST-34 Hindi audio on the phone;
airplane-mode run on the real phone; 2-phone end-to-end run.

## Remaining risks

- Forged confirmations in edited local data pass the gate (only structure is checked). The design has no signatures.
- Assumptions 1–6 above may differ from the baseline.
- The suggested-question priority is A's judgement; the plan only says "deterministic sensitivity".
- Hindi wording is unreviewed.
- Browser checks were emulated, not on a phone.

## Verdict

**READY FOR REVIEW WITH DOCUMENTED BLOCKERS.** Not merged; not self-approved.
