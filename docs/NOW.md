# NOW: what each of us runs (living note) · いま各自がやること

Update this file whenever the plan changes; it's the one place to look. Full plan: `docs/PLAYBOOK.md` · contract: `docs/SPEC.md` · Delta help: `docs/DELTA.md`.
計画が変わったらこのファイルを更新。迷ったらここを見る。

**Checkpoints / 節目:** 15:40 contract locked · 16:30 first merge · 17:30 cut line · 18:45 feature freeze · 20:00 submit
**Deliverables / 提出物:** 90-second demo video · GitHub URL · short project description (draft in `docs/SUBMISSION.md`)

## Who owns what · 担当
| Valli: **engine** thread | Yuki: **app** thread |
|---|---|
| The factory: discover → compile → gates → repair → amend (`factory/`) | **UI/UX core** every city app is built from: design tokens + components (chat, form, document checklist, staff queue, gate report, holdout grid, diff) (`app/`) |
| `factory/runtime`: `check`, `fillForm`, `getTheme`… the app calls these | **Theme layer**: renders `bundles/<city>/theme.json` (city name, emblem, colours) so each city's app looks like its own |
| Gate reports + numbers in `runs/` | Resident, staff and factory screens assembled from the core |
| `theme.json` extracted by `discover` from the city site | Hidden holdouts (by hand) · **deliverables**: 90-s video, short project description, README top |

Folders don't overlap: `factory/` = Valli, `app/` + `holdouts/` = Yuki. Nobody touches a root `package.json` or the other's folder.
フォルダは重ねない。Valli は `factory/`、Yuki は `app/` と `holdouts/`。

## Valli → thread **engine**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `factory/` only (its own package.json, TypeScript). First write `factory/src/types.ts` from the RequestType, Holdout and GateReport shapes in SPEC.md and commit it. Then build `factory discover` (also writes `bundles/shibuya/theme.json`: city name, emblem, colours from the official site) and `factory compile` for Shibuya 住民票の写し (https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html): cache sources in `sources/`, write `bundles/shibuya/juminhyo-copy.json`, and implement G1 (every citation quote appears verbatim in the cached source, NFKC-normalised). Use claude-opus-5-5. Also expose `factory/runtime` (`listRequestTypes`, `getRequestType`, `check`, `fillForm`, `getTheme`, `latestReport`) as pure functions over `bundles/`. Never read `holdouts/`.

## Yuki → thread **app**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `app/` only (Next.js + Tailwind, TypeScript). First build the **UI/UX core**: design tokens (overridable by a CityTheme) and components for chat with citations, intake form, document checklist, staff queue item with findings, gate report, holdout grid and rule diff. Then the **theme layer** that applies `bundles/<city>/theme.json` (name, emblem, colours), using a hand-written stub at `app/fixtures/` until the engine produces real ones. Then assemble the screens: resident chat (claude-sonnet-5-5 calling the runtime functions in SPEC.md; cite or refuse; answer in the question's language; EN/JA UI), `/staff`, `/factory`. Until `factory/runtime` lands, use a local stub with the same signatures.

## Yuki, by hand · Yukiが手作業で
Hidden scenarios in `holdouts/shibuya/<procedure>.jsonl`, 8–10 per procedure, format in SPEC.md, taken from the official pages.
AI may draft, but **check every expected answer against the page yourself**: these are our proof to the judges.
隠しシナリオは公式ページから。AIで下書きしてもよいが、期待値は必ず自分でページと照合する。

## Watch out for · 注意点
- **Holdouts stay out of the engine thread.** After holdouts land, never merge kickoff → engine; run `factory gate` in the **kickoff** thread. (So "the engine never saw them" is literally true.)
  ホールドアウトが入った後は kickoff → engine にマージしない。ゲートは kickoff スレッドで実行。
- **Contract changes:** update SPEC.md and tell the other thread: `delta thread send <thread> "..."`. Never change a shape silently.
- **`.env` keys** stay per machine, never committed. APIキーはコミットしない。
- **Don't gold-plate the UI.** Gates and the live re-check win, not pixels. UIの作り込みは後回し。
- **Commit every ≤30 min.** 16:30: `delta thread merge <engine|app> --into <kickoff>` → `git push`. If merge misbehaves for >5 min, fall back to git branches.
- **No new tools today** (gstack/GBrain): only revisit GBrain after 17:30 if a GBrain prize was announced at the opening.

## Status log · 状況ログ (newest first; one line each)
- 15:00 Split: Valli = factory + runtime; Yuki = UI/UX core + city theme layer + holdouts + video/description.
- 14:55 Plan set: A engine-first; threads engine/app ready.
