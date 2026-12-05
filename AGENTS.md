# Agent instructions (Claude, Codex, Delta threads)

Hackathon repo: c0mpiled-15, submission at 20:30 JST today. Speed matters, but it has to work.

- Read `docs/NOW.md` (who does what right now), `docs/SPEC.md` and `docs/IDEATION.md` (decision log) before starting. Build only what's decided.
- Keep the kickoff thread runnable. In Delta, your subthread *is* your branch: stay in your folder (`factory/` engine, `app/` app); merge into kickoff with `delta thread merge`. Use git branches only if Delta merge fails.
- Every change ends with a **gate proof** in the PR or commit message: commands run and their output
  (tests, a demo run). No proof means not done.
- Never commit secrets, API keys or `.env`. The repo may be made public for judging.
- Prefer small, boring dependencies. TypeScript end to end (see docs/PLAYBOOK.md).
- Build with frontier models. Do not import code from earlier PhaseShift prototypes (Company OS plugin,
  brain-search, etc.); start fresh here. Keep the factory's model client behind one interface so
  local and cloud models are interchangeable.
- **Bilingual (EN/JA):** user-facing text (product UI, dossier, README, demo) ships in English and Japanese.
  Team docs have a `*.ja.md` twin; when you change one, update the other in the same commit.
- **Holdouts are hidden:** never read, list, grep or summarise anything under `holdouts/` unless you are the gate runner
  (`factory gate`). Repair only sees a failure's class, reason and cited rule. Breaking this invalidates our demo.
- The contract is `docs/SPEC.md`. Change it only via the kickoff thread, and tell the other track (`delta thread send`).
- Write down any decision you make in `docs/IDEATION.md` → Decision log.

## 日本語サマリー
- 作業前に `docs/NOW.md`（いま誰が何をするか）、`docs/SPEC.md`、`docs/IDEATION.md`（決定ログ）を読む。決定済みのものだけを作る。
- kickoff スレッドは常に動く状態に保つ。Delta ではサブスレッドがブランチ代わり: 自分のフォルダ（engine は `factory/`、app は `app/`）だけを触り、`delta thread merge` で kickoff に統合。Delta のマージが失敗したときだけ git ブランチを使う。
- 変更ごとに PR またはコミットメッセージに**ゲート proof**（実行したコマンドと出力）を残す。proof がなければ未完了。
- シークレット、API キー、`.env` は絶対にコミットしない（審査のためリポジトリを公開する可能性あり）。
- 依存は小さく枯れたものを選ぶ。言語は TypeScript で統一（docs/PLAYBOOK.md 参照）。
- フロンティアモデルで作り、過去の PhaseShift プロトタイプのコードは持ち込まない。モデルクライアントは 1 つのインターフェースの裏に置き、ローカル／クラウドを差し替え可能にする。
- **ホールドアウトは非公開:** ゲートランナー（`factory gate`）以外は `holdouts/` 配下を読む・一覧する・grep する・要約することを禁止。修復が見られるのは失敗の分類、理由、引用ルールのみ。破るとデモが無効になる。
- 契約は `docs/SPEC.md`。変更は kickoff スレッド経由でのみ行い、もう一方のトラックに伝える（`delta thread send`）。
- ユーザー向けテキストは英語と日本語の両方で出す。チームドキュメントは `*.ja.md` の対訳があり、片方を変えたら同じコミットでもう片方も更新する。決定事項は `docs/IDEATION.md` の決定ログに記録する。
