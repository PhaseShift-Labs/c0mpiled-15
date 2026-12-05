**English** | [日本語](PLAYBOOK.ja.md)

# Playbook: City Hall AI Factory (idea A). Build, show, win.

**Decision (14:40):** A, built engine-first. **Submit by 20:00** (hard deadline 20:30: 90-second video + GitHub URL).
**One-liner:** *ChatGPT can talk about City Hall. We built a factory that makes City Hall AIs that can act, and proves they're right.*

## 1. What we're building
| Layer | Who | What it is |
|---|---|---|
| **Engine (the factory)** | Valli | Official pages/PDFs → `RequestType` with citations → gates (G1 citations, G2 hidden holdouts, G3 cross-model audit) → repair → publish; `amend` re-gates a rule change |
| **App (what the factory feeds)** | Yuki | Resident chat (finds procedures, asks only what matters, cites or refuses, fills the real PDF, submits) · staff queue with AI findings · factory view (runs, gates, holdout grid, diff) |
| **Holdouts** | Yuki | 8–10 hidden scenarios per procedure, written from the official pages. Valli's engine agent never sees them |

Contract: `docs/SPEC.md`. Stack: **TypeScript end to end**: Next.js + Tailwind (fixed design system, so the UI isn't the
risk), Anthropic SDK (**claude-opus-5-5** compile/repair, **claude-sonnet-5-5** resident chat for speed), a different model
family for G3 (OpenAI credits), `pdf-lib` + `@pdf-lib/fontkit` with Noto Sans JP for CJK form filling, Playwright for E2E. Keys in `.env` only.

**Procedures (Shibuya, sources checked 14:41):** 住民票の写し (certificate), 児童手当 (benefit), **one permit** (RFS says permits
first: pick by 15:20, e.g. 道路占用許可 or a 保健所 permit; must have a public page and PDF). **Live on stage:** Shinjuku 児童手当,
never compiled before. Fallback for generality: Boston resident parking.

## 2. Timeline (JST) and Delta moves
| Time | Valli (thread **engine**) | Yuki (thread **app**) | Delta / Git |
|---|---|---|---|
| 14:45–15:05 | Invite Yuki; dry-run fork + merge | Install Delta, sign in, join org, open kickoff | `docs/DELTA.md` §0 and §4 |
| 15:05–15:40 | Lock `docs/SPEC.md`; `discover` + cache all sources | Pick the permit; start holdouts; app skeleton on a hand-written stub bundle | Each forks a subthread from kickoff; merge the SPEC lock into kickoff |
| 15:40–16:30 | `compile` + G1 on 住民票 end to end | Resident chat: tools + cite-or-refuse + language lock on the stub | `thread send` when the contract changes |
| **16:30 merge** | G2 runner + repair loop | PDF fill (CJK) + submit | Merge both → kickoff, `git push` |
| 16:30–17:30 | All 3 procedures through the gates; G3 audit | Staff queue with findings; factory view reads `runs/` | |
| **17:30 checkpoint** | **Cut line** (below) | Start recording clips | Merge → push |
| 17:30–18:45 | `amend` flow; Shinjuku live compile dry-run ×2 | Polish EN/JA, numbers on screen, README | Merge → push |
| **18:45 feature freeze** | Fix only | Record video (script §4) | Final merge → push |
| 19:30 | Decide repo access: make public after a secret scan, or add judges | Upload video (unlisted), test the link | `git log`, `delta blame` for the "how we built it" slide |
| **20:00 submit** | README: pitch, RFS, stages, how to run, video link | Submit form | |

## 3. Cut line at 17:30 (decide in 2 minutes, in the kickoff thread)
- **Never cut:** hidden holdouts, the gate report with numbers, one live re-gate (amend or Shinjuku). Judges reward these.
- **Cut in this order:** G3 cross-model audit → the third procedure → staff queue polish → Boston.
- If resident chat + submit isn't working end to end: demo the factory view + one procedure + live amend, and show chat as a clip.

## 4. 90-second video (English voiceover, Japanese subtitles)
| s | Shot | Line |
|---|---|---|
| 0–10 | Title over the Shibuya site | "Japan has about 1,700 municipalities. Same procedures, different PDFs, no engineers. Chatbots guess fees." |
| 10–35 | Resident: "I'm moving to Shibuya and opening a café" | "Ask in plain words. It finds the procedures, asks only what matters, cites the city's own page, fills the real form, submits." |
| 35–45 | Staff queue | "Staff get AI pre-review: what's missing, and the rule behind it." |
| 45–70 | Factory view: Shinjuku compiled live → holdout FAIL → repair → PASS | "Every procedure is built by our factory and tested against hidden scenarios it never saw." |
| 70–82 | Amend: rule changed → old scenario fails → re-gated → staged | "When the rules change, it re-tests before anything goes live." |
| 82–90 | Numbers + RFS | "Holdouts 7/10 → 10/10. 0 uncited facts. AI for City Hall, for any city, tomorrow." |

## 5. Judge Q&A (prepared answers)
- **"Why can't ChatGPT do this?"** It can't speak for the city (no citations, stale), can't act (real forms, workflow), doesn't help staff, and doesn't know a rule changed. Setting up each city is the bottleneck. That's the factory.
- **"Would it handle a form you've never seen?"** Show Shinjuku compiled live, and an amend on a new PDF.
- **"Any hand edits?"** `git log` and `delta blame` show the bundles were written by the factory; humans wrote only holdouts and the contract.
- **"Are the holdouts really hidden?"** A different person wrote them, in a directory the engine agent is forbidden to read; repair gets only the failure class and the cited rule.
- **"Who pays?"** Municipal DX budgets; start with Tokyo wards and the procedures the national plan prioritises for online use. Be honest: no pilot yet.
- **"Incumbents?"** Govtech chatbots and permit-review tools are configured by hand per city and answer, but don't verify. Our wedge is the verified factory.

## 6. Winning checklist
English-first pitch with JA subtitles · a number on screen · a live re-gate, not a pre-baked diff · complete flow for one
sharp user (a new resident) · no dashboard-for-its-own-sake · say "factory" and show its gates, not just the app.

## 7. Assumptions we revisited (14:40)
| From yesterday | Status |
|---|---|
| Seed URLs (Shibuya ×3, Shinjuku, Boston ×2) | **Checked live: all HTTP 200** |
| 住民票 fees ¥300 / ¥200 / ¥10 / ¥0 (LINE, smart application) | **Checked on the live page** |
| Other "facts" the local models extracted (14-day 転入届 rule, 特例転入, 児童手当 details, Boston rules) | **Not trusted.** Holdout expectations are written from the official pages only |
| `CityBundle` schema (Antigravity blueprint) | **Replaced** by `RequestType` in `docs/SPEC.md`, shaped around the RFS flow |
| "1,718 municipalities" | 1,718 市町村 excludes the 23 special wards (Shibuya is one): say "about 1,700" or "1,741 local governments" |
| "31 priority procedures" | From a search snippet of the national DX plan; check the official page before showing it on screen |
| Incumbent names, judge bios, past-winner stats | Only cite what's in `docs/IDEATION.md` with a link; GBrain founder role is unverified |
| Spike tuning (Inkling token budgets, JSON mode) | Irrelevant with Claude; **keep**: NFKC/CJK quote normalisation, filtering PDF links by anchor text (`申請書`/`請求書`) |
| Delta fork/merge | **Untested**; dry-run at 14:45 (`docs/DELTA.md` §4) |
