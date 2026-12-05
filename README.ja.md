[English](README.md) | **日本語**

# c0mpiled-15 — SanFransokyo #3（PhaseShift チーム）

**イベント:** 2026-12-05（土）12:00–21:30 JST、DG Dragon Gate（Shibuya PARCO DG Bldg 18F）
**メイン案:** City Hall Software Factory（RFS: AI for Local Governments（地方自治体向け AI））。`docs/IDEATION.ja.md` 参照
**提出締切: 20:30 JST** — 90 秒のデモ動画 + GitHub URL（両方必須）
**チーム:** 2–4 名

## 課題文（原文）

> "Build an AI agent-powered Software Factory and use it to develop a product addressing one of the challenges outlined in Y Combinator's Requests for Startups (RFS)."
>
> 訳: AI エージェントで動く「Software Factory」を構築し、それを使って Y Combinator の Requests for Startups (RFS) に挙げられた課題のいずれかに取り組むプロダクトを開発すること。

> "Your challenge is to automate or reinvent one or more stages of the software development lifecycle."
>
> 訳: ソフトウェア開発ライフサイクルの 1 つ以上のステージを自動化、または再発明すること。

つまり、**2 つの成果物がセットで審査されます**:

1. **ファクトリー**: 1 つ以上の SDLC ステージ（下記）を自動化するエージェント群
2. **ファクトリーが作ったプロダクト**: YC RFS（Winter 2027）のいずれかに対応していること

**SDLC ステージ:** 1 Spec & Requirements（仕様・要件定義） · 2 Architecture & Design（アーキテクチャ・設計） · 3 Code Gen & AI Agents（コード生成・AI エージェント） · 4 Testing & QA（テスト・品質保証） · 5 Code Review & Security（コードレビュー・セキュリティ） · 6 Deployment & Infra（デプロイ・インフラ） · 7 Operations & Monitoring（運用・監視） · 8 Maintenance & Migration（保守・移行）

**RFS 一覧（W27）:** Cheap Access to Space（安価な宇宙アクセス） · $15/hour Experts（時給 15 ドルの専門家） · American-Made Robots（米国製ロボット） · LLMs That Write Well（文章力の高い LLM） · Plaid for Government Benefits（行政給付版の Plaid） · Financial Services for Physical Infrastructure（物理インフラ向け金融サービス） · Vertical Foundation Models（業界特化型基盤モデル） · **AI for Local Governments** · Data Center Supply Chain（データセンターのサプライチェーン） · AI for Air-Gapped Environments（エアギャップ環境向け AI） · Own Your Own Intelligence（自前の AI を所有する）

## リポジトリ構成

```
docs/PLAYBOOK.ja.md   ← まずここから: タイムライン、役割、Delta での進め方
docs/DELTA.ja.md      ← Delta 初回ガイド（スレッド、分岐、マージ）
アイデア採点（スコア＋判子）: https://claude.ai/artifact/UwdfsR36wHsdmaMagoZc2j
docs/IDEATION.ja.md   ← アイデア、未決事項、決定ログ
docs/SUBMISSION.ja.md ← 動画台本 + 提出チェックリスト
factory/              ← Software Factory 本体（discover → compile → gates → repair → generate app）
product/              ← 生成された自治体アプリ（住民ポータル + 職員コンソール）
demo/                 ← 動画素材、スクリーンショット、サンプル実行
```

## イベントのリソース
- Discord: https://discord.gg/cFj4xAjvD · Shisa AI のオープンモデル用 $50 クレジット（Qwen4 など、補助作業のみ） · Stripe $250 クレジット
- 主催者より: "Software Factory takes more time than you expect"（訳: Software Factory は想定以上に時間がかかる）。スコープは容赦なく絞る

## 不明確なルール
イベントページには、既存コードの持ち込み可否が書かれていません。このリポジトリの内容はすべて
イベント当日に着手したものです。この状態を守り、履歴で分かるようこまめにコミットしてください。
