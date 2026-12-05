**English** | [日本語](IDEATION.ja.md)

# Ideation

## Where we are (sources, all from the Studio)
1. **Nov 26: "Hackathon idea ranking and feasibility"** (claude.ai, then a doc). Scored all **88 cells
   (11 RFS × 8 SDLC stages)** on verification fit, incumbent gap, 8h buildability, judge pull and team edge.
   Result: **#1 Air-gap update gate**, **#2 助成金 rules factory**, **#3 自治体 Fit&Gap**. Six RFS were dropped.
2. **Dec 4: City Hall spikes on the Studio** (Antigravity) plus the blueprint `c0mpiled15-city-hall-plan.md`.
   The team moved to **AI for Local Governments / City Hall**: a factory that compiles a city's official
   pages and PDFs into a verified citizen app and staff console.
3. **The spikes were weak.** The verdict was "a parameterized template, not a factory", running on local
   Qwen4-35B-A3B + Inkling-2-Mini. **Keep the learnings, not the code** (see below).

## Lead direction: City Hall Software Factory (AI for Local Governments)
> Prompt: *"Build a citizen portal + staff console for **City A** covering procedures **X, Y, Z**"* → the factory
> discovers official sources, compiles a verified, bilingual, polished app, and proves it with gates.

**Factory stages (pick 2–3, don't claim all 8):**
| Stage | What the factory does | Machine-checkable gate |
|---|---|---|
| 01 Spec | Official HTML/PDF → typed `CityBundle` (rules, fees, deadlines, forms, depts), every fact with a **verbatim citation** | **G1** deterministic citation check (NFKC-normalized, CJK ≥4 chars) |
| 04 QA | **Hidden holdout scenarios**, written *before* compiling and kept out of the compiler's context: counter-rejection traps, fee edge cases, **out-of-scope refusal traps** | **G2** holdouts + Playwright E2E on the generated app |
| 05 Review | Cross-family frontier auditor; blocking vs advisory issues | **G3** auditor must cite a clause for every blocking issue |
| 08 Maintenance | Staff uploads an amended PDF or photo → rule diff → regression holdouts → `effective_date` staging → 1-click publish | Old holdout fails, new one passes |

**Demo moment** ("壊して、検品ゲートで止める": break it and stop it at the inspection gate, from the Nov 26 lecture): compile Shinjuku live → a gate
catches a real error → auto-repair → green → app live. Then a staff member uploads an amended form → diff → regression → publish.

**Seed targets (verified HTTP 200 on Dec 4):** Shibuya 住民票の写し + form PDF, 児童手当; Shinjuku 児童手当; Boston
resident parking + form PDF. Avoid `sf.gov` (WAF). Cache raw pages and PDFs immediately (Wi-Fi insurance).

## Learnings to keep from the spikes (do not reuse their code)
- **Frontier models for everything that generates or answers.** Local models produced 中小企業supported課,
  mixed-language output, ignored refusals, and Inkling had a 6k-token reasoning loop. Shisa AI's $50 credits are for the
  *same* Qwen4-35B-A3B, so use them only for bulk/cheap side jobs, if at all.
- **A template that swaps JSON per city is not a factory.** The factory must *generate the app* (code + tests) per
  city/prompt. That's what judges score.
- **One source URL gives tunnel vision** (Boston "moved here" → assumed you have a car). Use multi-procedure
  life-event flows that *ask* (car? kids? renting?).
- **Cite-or-refuse is binary.** Out of scope → hard refuse + a "request this procedure" button, never freestyled steps.
- **Language lock:** answer in the language of the question; the UI is bilingual EN/JA with shared IDs.
- **Gate 2 must split blocking vs advisory**, and repair must be a surgical patch against the previous bundle, not a full recompile.
- **JSON reliability:** use `json_object` mode, enough token headroom, and retry on empty output.
- Filter PDF links by anchor text (`申請書`/`請求書`/`application`/`form`).

## Honest risks (from the Nov 26 ranking)
- Incumbents: Polimorphic, CivicPlus Agent, municipal ChatGPT wrappers (RAG chatbots); US permit review is crowded.
  **Our wedge is the factory and its verification, not the chatbot.**
- Lecture warning: UI-heavy work suits agents badly. Keep the generated UI on a fixed design system and make
  the *gates* the star.
- Buyers (自治体) are slow. "Launch tomorrow" = any ward can compile its own app from public pages today.

## Fallbacks (if lead is rejected at 15:00)
- **Air-gap update gate** (Nov 26 #1): an agent prepares a dependency or model update; gates: no-egress sandbox,
  allowlist, offline CVE check, a calibrated local decision model (held-out reliability plot); AUTOAPPROVE.md.
  Note: c0mpiled-13's 3rd place was an egress blocker called "Airlock".
- **助成金 rules factory** (Nov 26 #2): one grant's 支給要領 becomes rules with citations, checked against Q&A holdouts and re-run on each revision.

## Judges to design for
YC founders (Linzumi, GBrain, Riviera, Circleback, s2, Summer Engine, Liquid Energy) + investors. Past
c0mpiled winners showed **held-out numbers**, a **Japan-specific need**, a **complete workflow for a sharp user**, and a
**clear pitch**. Put a number on screen (e.g. "holdouts: 7/10 → 10/10 after repair; 0 uncited facts").

## Questions to settle (15:00–15:40)
1. Lock City Hall, or switch to a fallback?
2. Which city/procedures live (pre-compiled Shibuya + **live** Shinjuku?) and is there a US city for generality?
3. Which 2–3 stages do we claim (recommendation: 01 + 04 + 08, with 05 inside the gates)?
4. App generation: the factory emits Next.js from a fixed template/design system (safe), or free-form (risky)?
5. Roles and the cut line at 17:30.

## Decision log
| Time (JST) | Decision | Who |
|---|---|---|
| 14:40 | **Idea A: City Hall AI Factory, engine-first.** Panel + Claude survey: https://claude.ai/artifact/UwdfsR36wHsdmaMagoZc2j | Valli + Yuki |
| 14:40 | Contract = `RequestType` (docs/SPEC.md), replacing yesterday's `CityBundle` | Claude (to confirm) |
