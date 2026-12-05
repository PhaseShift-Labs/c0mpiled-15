**English** | [日本語](EVIDENCE.ja.md)

# Factory evidence: from official sources to a tested app

**The factory is the tool that builds and checks city apps. The RFS product is the resident and staff app it builds.** The dashboard displays the evidence; it does not generate that evidence.

| Layer | What it owns | What to inspect |
|---|---|---|
| **Factory** | Cache official evidence; compile it to a cited procedure; generate procedure code; author private scenarios separately; run gates | [`src/cli.ts`](src/cli.ts), [`src/compile.ts`](src/compile.ts), [`src/holdout-author.ts`](src/holdout-author.ts), [`src/gate.ts`](src/gate.ts) |
| **Generated output** | A procedure bundle and city-specific page + registry, not a page written by hand for Shibuya | `bundles/shibuya/juminhyo-copy.json`, `app/generated/shibuya/` after `compile` and `assemble` |
| **RFS product — AI for Local Governments** | A resident workflow for checking documents and filling an official form, plus a staff queue; reusable across cities | The app in `app/`, with Shibuya as the verified example so far |

The separation is visible in the workflow: `discover` → `author-holdouts` on an independent source-only path → `compile` + G1 → `assemble` → `gate` on the running app. Only the gate reads private test cases. Neither the compiler nor a City Hall customer has to write them by hand.

## Failure → fix → retest

### 1. The factory rejected an invented fee quote and retried automatically

The reproducible regression test feeds the compiler a fixture response containing a fee quote that does not appear in the cached page. G1 rejects it at **3/4** verified citations. The compiler sends only the validation error back to its model and retries. The next fixture response passes **4/4**; only the accepted bundle is written. A separate test confirms that a compile with no accepted attempt writes no bundle.

This proves the **automatic validation and retry path**. The two model responses are fixtures, so it is not evidence that a live model corrected an invented fee during the demo.

```sh
cd factory
npm ci
node --test --test-name-pattern='compile retries|failed compile' test/engine.test.ts
```

### 2. The generated app failed at the runtime boundary; the integration gate caught it

In a clean checkout containing both tracks, assembly generated the Shibuya page and registry, but the app's `tsc` rejected the factory runtime: `check()` returned a read-only `missing` array where the app expected `string[]`. The engine fix in `4ebccc8` aligned that return type and made the G2 gate run the app's own typecheck script so registry generation happens before `tsc`.

**Retest:** the combined app typecheck and Next.js production build passed; the generated procedure rendered in English and Japanese; a proxy application returned `needs_documents` with its official citation URL. This was an **agent-assisted code fix**, not an automatic G2 repair.

### 3. A fast retry could make the dashboard show the rejected attempt

Compilation can reject one response and accept the next within the same millisecond. Both reports could have the same timestamp, so the dashboard's `latestReport` could show **3/4** after the factory had already accepted **4/4**. The engine fixed the timestamp ordering in `b03166f`. The regression test now freezes the clock and proves that the reports remain ordered and the accepted report is returned. The dashboard reflects the factory result; it does not compute the result itself.

### 4. A PDF passed text extraction but dropped glyphs in a native viewer

While verifying the two new child-allowance forms, text extraction found the full test name and address, but CoreGraphics rendered some Japanese characters blank. A minimal PDF reproduced the problem with a **subset of the variable Noto Sans JP font**. The runtime now embeds the full font. Both official forms were rendered again: the complete synthetic name and address appeared inside the claimant fields. This was a manual visual check in addition to the automated extraction test. Full embedding makes the downloaded PDF larger.

### 5. Hidden tests exposed a permit scope that lived only in a quote

Boston's Short-Form Building Permit compiled with **G1 23/23**, but its structural-work boundary existed only in citation text, with no typed intake field or rule. A resident doing structural work could be told the short form applied. The frozen hidden suite scored **2/8**. The engine added a typed, cited `out_of_scope` rule that runs before document checks, and now refuses to compile a permit without one (`6782d11`, SPEC "Permit preflight"). After recompiling, the **same frozen suite** scored **4/8** (G1 25/25). The fix was agent-made, not automatic repair; the tests did not change.

### 6. The gate showed which part failed: rules or chat

Scores then stalled, so the gate began recording, for each hidden failure, whether the **compiled rules alone** gave the expected decision (`rules_check`) and what the app showed (`observed`). Neither records hidden text. The remaining Boston and Shibuya child-allowance failures were all **chat-only** cases (`not_run`), and none showed a compiled-rule mismatch. Reading public source code then showed a contract mismatch: the test author expects a cited answer to a general question to count as `valid`, but the app labels it `guidance`. The rubric was fixed in `abd741f`. Repair recompiles only when a failure points at the rules, so it correctly did nothing here. **Open:** the next rerun (Boston 3/8, Shibuya child allowance 2/8) still fails chat-only cases. That's a measured result, not a pass.

### 7. A public multi-turn journey caught a chat that threw away a proven result

The public Boston journey replays three turns in one browser: missing documents, a follow-up, then a scope correction. On the app at that time it scored **1/3**, because a cited `needs_documents` check was replaced by a generic refusal whenever the model's final message was malformed. After app fix `bd56521`, the same journey passed **3/3** (`npm run factory -- journey boston-short-form`). These were agent-assisted fixes. (Shinjuku's hidden suite later moved from **4/8** to **5/8**, but that rerun is not attributed to this fix.)

### 8. City apps were named after their slugs

The generated Boston and Shinjuku apps showed `boston` and `shinjuku`, because only Shibuya's identity had been discovered, and that discovery was hard-coded. Discovery now reads each city's official homepage for its English and Japanese names, emblem, brand colours (at least 3:1 contrast on white) and main language. A name in only one language is completed with a translation labelled `translated`. Assembly refuses to build a city app without a discovered identity (`4417002`). Live: Shibuya City / 渋谷区, Shinjuku City / 新宿区, City of Boston.

## Results across cities (frozen hidden suites, same suite on each rerun)

| Procedure | G1 quotes | Hidden suite |
|---|---|---|
| Shibuya residence certificate | 23/23 | 7/8 |
| Shibuya child allowance | 15/15 | 3/8 → 2/8 after a chat change; open |
| Shinjuku child allowance | 25/25 | 4/8 → 5/8 |
| Boston short-form building permit | 23/23 → 25/25 | 2/8 → 4/8 (scope rule), 3/8 on the latest rubric |
| Shibuya moving-in (Japanese / foreign residents) | 17/17 | suites frozen before compile; scoring pending |

Hidden scores are reported as measured, including regressions. None is claimed as a green gate.

## Live Shibuya proof

- At **15:39 JST**, the live compile on the official residence-certificate source passed **G1: 23/23 citations present verbatim** (`2026-12-05T06:39:02.665Z`). Assembly emitted one page plus its registry. No rejected attempt was observed in this live run.
- On the generated app, public-input Chromium smoke verified bilingual rendering, an official citation, a proxy document re-check, and a downloadable official PDF with Japanese text. CJK fill required Noto Sans JP in the **app process**.
- The independent author created one frozen suite of **eight private cases** from the official cache. At **15:56 JST** (`2026-12-05T06:56:45.543Z`), the app typecheck passed, G1 stayed at **23/23**, and G2 Playwright passed **7/8** (exit 1). The failed case had an unexpected resident outcome. This is a measured baseline, not a green gate. Public smoke and fixture tests are **not** private G2 results; keep the exact same private suite for reruns.

See the [engine README](README.md) for the commands. G1 verifies that the quoted text exists in cached evidence, not that every rule is legally correct. This record demonstrates source compilation, code generation, and testing; it does not claim fully autonomous repair, production deployment, or a city pilot.
