# NOW: what each of us runs (living note) · いま各自がやること

Update this file whenever the plan changes; it's the one place to look. Full plan: `docs/PLAYBOOK.md` · contract: `docs/SPEC.md` · Delta help: `docs/DELTA.md`.
計画が変わったらこのファイルを更新。迷ったらここを見る。

**Checkpoints / 節目:** 15:40 contract locked · 16:30 first merge · 17:30 cut line · 18:45 feature freeze · 20:00 submit
**Deliverables / 提出物:** 90-second demo video · GitHub URL · short project description (draft in `docs/SUBMISSION.md`)

## Who owns what · 担当
| Valli: **engine** thread | Yuki: **app** thread |
|---|---|
| The factory: discover → compile → **assemble** → gates → repair → amend (`factory/`). **Assemble** writes each city's app code into `app/generated/<city>/` from Yuki's parts | **Platform (built once):** UI parts library = design tokens + components (chat, form, document checklist, staff queue, gate report, holdout grid, diff) with a documented props API in `app/COMPONENTS.md` (`app/`, never `app/generated/`) |
| `factory/runtime`: `check`, `fillForm`, `getTheme`… the app calls these | **Theme layer**: renders `bundles/<city>/theme.json` (city name, emblem, colours) so each city's app looks like its own |
| Gates on the generated app: typecheck + Playwright E2E driven by holdouts; reports in `runs/` | App shell: routing, chat runtime, staff queue, factory view. It loads whatever is in `app/generated/` |
| `theme.json` extracted by `discover` from the city site | Hidden holdouts (by hand) · **deliverables**: 90-s video, short project description, README top |

Folders don't overlap: `factory/` = Valli; `app/` (except `app/generated/`) + `holdouts/` = Yuki; **`app/generated/` = written only by the factory, never by hand**. Nobody touches a root `package.json`.
フォルダは重ねない。Valli は `factory/`、Yuki は `app/`（`app/generated/` を除く）と `holdouts/`。`app/generated/` はファクトリーだけが書く（手編集禁止）。

**Second contract, lock by 16:00:** `app/COMPONENTS.md` (Yuki): each part's name, props and an example. The assembler generates against it.
**第2の契約（16:00までに確定）:** `app/COMPONENTS.md`（Yuki）。各部品の名前・props・使用例。ファクトリーはこれに対して生成する。

## Valli → thread **engine**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `factory/` only (its own package.json, TypeScript). First write `factory/src/types.ts` from the RequestType, Holdout and GateReport shapes in SPEC.md and commit it. Then build `factory discover` (also writes `bundles/shibuya/theme.json`: city name, emblem, colours from the official site) and `factory compile` for Shibuya 住民票の写し (https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html): cache sources in `sources/`, write `bundles/shibuya/juminhyo-copy.json`, and implement G1 (every citation quote appears verbatim in the cached source, NFKC-normalised). Use claude-opus-5-5. Then (after Yuki's `app/COMPONENTS.md` lands, ~16:00) build `factory assemble <city>`: generate `app/generated/<city>/` (one page per request type, using only components from COMPONENTS.md, plus a registry file), and gate it with `tsc` + Playwright. Also expose `factory/runtime` (`listRequestTypes`, `getRequestType`, `check`, `fillForm`, `getTheme`, `latestReport`) as pure functions over `bundles/`. Never read `holdouts/`.

## Yuki → thread **app**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `app/` only (Next.js + Tailwind, TypeScript). First build the **UI parts library** the factory will assemble city apps from: design tokens (overridable by a CityTheme) and components for chat with citations, intake form, document checklist, staff queue item with findings, gate report, holdout grid and rule diff. **By 16:00 write `app/COMPONENTS.md`** (each component's name, props, one usage example) and tell the engine thread. Never write into `app/generated/` (the factory owns it); the shell should load a registry from there and show an empty state if it's missing. Then the **theme layer** that applies `bundles/<city>/theme.json` (name, emblem, colours), using a hand-written stub at `app/fixtures/` until the engine produces real ones. Then the app shell: resident chat (claude-sonnet-5-5 calling the runtime functions in SPEC.md; cite or refuse; answer in the question's language; EN/JA UI), `/staff`, `/factory`. Until `factory/runtime` lands, use a local stub with the same signatures.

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
- 15:25 Permit picked: **Shibuya 道路占用許可 (road occupancy permit), case: café 突出看板/日よけ** https://www.city.shibuya.tokyo.jp/kankyo/doro-kasen/doro-shinsei/senyo.html. Form is Excel (道路占用許可申請書.xlsx), so fill it as xlsx or render a PDF. Procedures: 住民票の写し + 児童手当 + 道路占用許可 (Shibuya), 児童手当 (Shinjuku, live).
  許可は渋谷区「道路占用許可申請」（カフェの突出看板・日よけ）。区道のみ区が担当、都道・国道は他機関（out_of_scope のホールドアウトに使える）。警察の道路使用許可も別途必要。
- 15:05 Factory builds the app: Yuki = parts library + shell (+ `app/COMPONENTS.md` by 16:00); Valli's factory gains `assemble` → `app/generated/<city>/`.
- 15:00 Split: Valli = factory + runtime; Yuki = UI/UX core + city theme layer + holdouts + video/description.
- 14:55 Plan set: A engine-first; threads engine/app ready.
