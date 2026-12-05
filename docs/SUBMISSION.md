**English** | [日本語](SUBMISSION.ja.md)

# Submission

**Required:** 90-second demo video · GitHub URL · short project description. Deadline **20:30 JST**; our target is **20:00**.

## Short project description (draft; update numbers at 18:45)
**City Hall AI Factory** (YC RFS: AI for City Hall). Residents ask in plain words ("I'm moving to Shibuya and opening a café"); a City Hall AI finds the right procedures, asks only what matters, cites the city's own pages, fills the real official forms and submits them, and staff get AI pre-review with the rule behind every finding. Each city's AI is built by our software factory: it compiles official pages and PDFs into cited request types, tests them against hidden scenarios it never saw, repairs failures, and re-tests whenever a rule changes before anything goes live. SDLC stages: 01 spec, 03 code generation, 04 QA, 08 maintenance. Results: holdouts X/Y → Y/Y after repair, 0 uncited facts.

**日本語:** 住民が普通の言葉で相談すると、市役所AIが必要な手続きを特定し、公式ページを引用しながら必要事項だけを聞き、公式様式を記入して提出。職員には根拠付きのAI事前審査。各自治体のAIは私たちのソフトウェアファクトリーが、公式ページとPDFから生成し、見せていない隠しシナリオで検証・修復し、ルール改定のたびに再検証してから公開します。

## Checklist
- [ ] README top section: one-line pitch, named RFS, SDLC stages covered, how to run, demo video link
- [ ] `make demo` (or one command) reproduces the demo from a clean clone
- [ ] Repo access for judges. It's private: either make it public before submitting, or add the judges as
      collaborators. **Decide by 19:30.** Make sure no secrets are in the history before making it public.
- [ ] Video uploaded (unlisted YouTube or Loom), link tested in a private window
- [ ] Submitted via the event's form/channel (confirm the method at the 14:30 opening)
- [ ] **Bilingual:** English voiceover + Japanese subtitles (or the reverse); README has EN + JA (`README.ja.md`)
- [ ] Screenshots in `demo/`: gate FAIL → repair → PASS, the generated app in EN and JA, the staff diff

## 90-second video script (draft for the City Hall lead)
| Time | Shot | Line |
|---|---|---|
| 0–10s | Title | "1,718 cities in Japan, 19,000 in the US: same procedures, different PDFs, no engineers. RAG chatbots hallucinate fees." |
| 10–20s | Prompt: "Shinjuku: 児童手当, 転入届" | "Our factory finds the official pages and forms and compiles them into a typed spec where every fact cites its source." |
| 20–45s | Gates: hidden holdouts FAIL → auto-repair → PASS | "Hidden holdout scenarios it never saw catch a real error; it repairs itself until every gate is green." |
| 45–60s | Generated app, EN ⇄ JA | "Out comes a bilingual citizen app that cites or refuses. No made-up departments, ever." |
| 60–75s | Staff uploads amended form → diff → regression → publish | "When a rule changes, staff upload the new form; the factory diffs, re-tests, and stages it." |
| 75–90s | Number + close | "Holdouts 7/10 → 10/10, 0 uncited facts. AI for Local Governments: any city, launchable tomorrow." |

Record the screen at 1080p with voiceover. Do one take of the full flow first, then cut it.
