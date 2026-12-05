# NOW: what each of us runs (living note) · いま各自がやること

Update this file whenever the plan changes; it's the one place to look. Full plan: `docs/PLAYBOOK.md` · contract: `docs/SPEC.md` · Delta help: `docs/DELTA.md`.
計画が変わったらこのファイルを更新。迷ったらここを見る。

**Checkpoints / 節目:** 15:40 contract locked · 16:30 first merge · 17:30 cut line · 18:45 feature freeze · 20:00 submit

## Folders: no overlap · フォルダは重ねない
`factory/` = Valli (engine) · `app/` = Yuki (app) · `holdouts/` = Yuki, written by hand. Nobody touches a root `package.json` or the other's folder.

## Valli → thread **engine**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `factory/` only (its own package.json, TypeScript). First write `factory/src/types.ts` from the RequestType, Holdout and GateReport shapes in SPEC.md and commit it. Then build `factory discover` and `factory compile` for Shibuya 住民票の写し (https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html): cache sources in `sources/`, write `bundles/shibuya/juminhyo-copy.json`, and implement G1 (every citation quote appears verbatim in the cached source, NFKC-normalised). Use claude-opus-5-5. Never read `holdouts/`.

## Yuki → thread **app**: paste this to the agent
> Run `git pull origin main`, then read AGENTS.md, docs/PLAYBOOK.md and docs/SPEC.md. You own `app/` only (Next.js + Tailwind, TypeScript). Make a hand-written stub RequestType at `app/fixtures/stub.json` following SPEC.md. Build the resident chat (claude-sonnet-5-5 with tools `list_request_types`, `get_request_type`, `check`, `fill_form`, `submit`): cite or refuse, answer in the language of the question, EN/JA UI. Then the staff queue at `/staff`. Read bundles from `bundles/` when they exist, otherwise the stub.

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
- 14:55 Plan set: A engine-first; threads engine/app ready.
