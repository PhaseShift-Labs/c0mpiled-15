[English](DELTA.md) | **日本語**

# Delta の使い方：Valli + Yuki 向け初回ガイド

Delta は **エージェントのスレッド**（Claude との会話と、それが触るコード）を保持し、スレッドごとの
**ワークツリー**（このリポジトリのコピー）を2人のマシン間で同期します。提出用の正本は GitHub のままです。

**キックオフスレッド:** https://delta.dev/join/thread_01m929sy1907sxrv9vptzrh37y （PhaseShift 組織、リポジトリ接続済み）
**アイデア採点（スコア＋判子）:** https://claude.ai/artifact/UwdfsR36wHsdmaMagoZc2j

## 0. 初回セットアップ（今すぐ、約10分）
| 誰 | やること |
|---|---|
| Yuki | Delta をインストール: `curl -fsSL https://delta.dev/install.sh -o delta-install.sh && sh delta-install.sh`、続けて `delta auth login` |
| Valli | `delta org invite <Yukiのメール>`（PhaseShift 組織） |
| Yuki | 招待を承認し、`delta org switch` で PhaseShift を選択。`delta org current` で確認 |
| 2人 | `delta open https://delta.dev/join/thread_01m929sy1907sxrv9vptzrh37y` でキックオフスレッドをアプリで開く |
| 2人 | Codex に一度ログイン: `codex` |

## 1. 作業の分け方
- **キックオフスレッド＝本線。** 決定事項、統合ビルド、デモ。ここでは直接作業しない。
- **トラックごと・人ごとにサブスレッド**をキックオフから分岐。それぞれ専用のワークツリーを持つので、2つのエージェントが同じファイルを同時に編集しない:
  `delta thread fork --subthread <キックオフのリンク>`（アプリでは **Fork**）。名前はトラック名に（例: "engine"、"app"）。
- **トラックのチェックが通ったら本線へマージ:** `delta thread merge <サブスレッド> --into <キックオフ>`。衝突は通常の競合マーカーで届くので、キックオフスレッドで解消。
- **マイルストーンごとに GitHub へ push**（キックオフのワークツリーから `git push`）。審査員が見るのは GitHub。

## 2. スレッド間のやりとり
- 他トラックのエージェントへ連絡: `delta thread send <スレッドのリンク> "Engine: CityBundle のスキーマを docs/SPEC.md で確定"`
- 過去の決定を探す: `delta thread ask "カットラインはどう決めた？" --thread <キックオフのリンク>`
- 全体検索: `delta thread search "holdout"`

## 3. ピッチ用
- `delta blame <ファイル>` で、どのエージェントのどのターンがどの行を書いたかが分かる。「ファクトリーが自らを作った」説明にそのまま使える。

## 4. 本番前に5分の予行演習
サブスレッドを分岐し、そのエージェントに `docs/IDEATION.md` へ1行追加させ、キックオフにマージし、もう1人から見えるか確認する。
**Delta は今回が初めてで、上の流れは CLI のヘルプに基づくもので、実際には未検証です。** fork や merge がうまく動かなければ、
通常の git ブランチ（`factory/*`、`gates/*`、`product/*`）と PR に切り替え、Delta は共有スレッド用に使う。

## 5. おかしいと思ったら
- `delta worktree list` で各チェックアウトの状態を確認。"inactive" は同期されていない状態: アプリでスレッドを開く
  （またはターミナルで `delta thread mount --owner <自分> <スレッドのリンク>` を動かし続ける）。
- `delta auth status` でサインイン確認、`delta update` でアプリ更新。
