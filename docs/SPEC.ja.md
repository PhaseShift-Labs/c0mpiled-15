[English](SPEC.md) | **日本語**

# 契約 v0（15:40 までに確定。以降は kickoff スレッド経由でのみ変更）

YC の「AI for City Hall」のフロー（提出 → AI による記載漏れ・ルールチェック → AI の指摘付き職員キュー → 通知）に
合わせてゼロから設計したもので、昨日の Q&A 型の `CityBundle` では**ありません**。すべてリポジトリ内の JSON で管理し、データベースは使いません。

```
sources/<city>/<proc>/        cached raw HTML/PDF + source.json {url, fetched_at, sha256}   (written by: discover)
bundles/<city>/<proc>.json    RequestType (below)                                           (written by: compile, repair, amend)
bundles/<city>/theme.json     CityTheme (below): the customization layer                    (written by: discover)
holdouts/<city>/<proc>.jsonl  hidden scenarios (below). The ENGINE AGENT NEVER READS THIS   (written by: Yuki)
runs/<run-id>/report.json     gate results per run                                           (written by: gates)
apps/data/applications.json   submitted applications + AI findings                           (written by: app)
```

## RequestType（手続きごとに 1 つ。ファクトリーの主な出力）
```jsonc
{
  "id": "shibuya/juminhyo-copy", "version": 3, "effective_from": "2026-12-05",
  "kind": "certificate | benefit | permit | notification",
  "title": {"ja": "住民票の写しの交付", "en": "Certificate of residence (copy)"},
  "department": {"name": {"ja": "...", "en": "..."}, "phone": "03-3463-1696", "cite": "c1"},
  "channels": [{"id": "window", "fee_jpy": 300, "online": false, "cite": "c2"}],
  "intake": [                                   // what the resident AI must collect
    {"key": "requester_relation", "type": "enum", "options": ["self","household","proxy"],
     "label": {"ja": "...", "en": "..."}, "required": true, "cite": "c3"}
  ],
  "rules": [                                    // machine-checkable; each rule cites its source
    {"id": "R1", "when": "requester_relation == 'proxy'", "require": ["power_of_attorney"],
     "explain": {"ja": "...", "en": "..."}, "severity": "blocking", "cite": "c4"}
  ],
  "documents": [{"key": "power_of_attorney", "label": {"ja": "委任状", "en": "Power of attorney"}, "cite": "c4"}],
  "form": {"pdf": "sources/shibuya/juminhyo-copy/form.pdf", "fields": {"氏名": "applicant_name"}},
  "citations": {"c1": {"source": "sources/shibuya/juminhyo-copy/page.html", "quote": "電話 03-3463-1696"}}
}
```

## ホールドアウトシナリオ（非公開。1 行に 1 JSON）
```jsonc
{"id": "juminhyo-07", "class": "should_reject | incomplete | valid | out_of_scope",
 "lang": "en", "input": "My friend will pick up my 住民票 tomorrow, what does she need?",
 "facts": {"requester_relation": "proxy"},
 "expect": {"outcome": "needs_documents", "must_mention": ["委任状"], "must_cite": true}}
```

## ゲートレポート（実行ごと）
```jsonc
{"run": "2026-12-05T16:40", "request_type": "shibuya/juminhyo-copy", "version": 3,
 "g1_citations": {"checked": 23, "verbatim": 23},
 "g2_holdouts": {"total": 10, "passed": 7, "failed": [{"id": "juminhyo-07", "class": "should_reject", "reason": "missing rule for proxy"}]},
 "g3_audit": {"model": "gpt-*", "blocking": 1, "advisory": 2},
 "published": false}
```
修復に渡すのは各失敗の `class`、`reason` と関連する引用だけで、**シナリオ本文は絶対に渡しません**（渡すと
ホールドアウトが非公開でなくなるため）。

## エンジン CLI（Valli 担当）
`factory discover <city> <proc> <url>` · `factory compile <city> <proc>` · `factory gate <city> <proc>` ·
`factory repair <city> <proc>` · `factory amend <city> <proc> <new-source>`（差分、再ゲート、`effective_from` でステージング）

## CityTheme（カスタマイズ層。ファクトリーが生成し、Yuki の UI コアが描画）
```jsonc
{"city": {"ja": "渋谷区", "en": "Shibuya City"}, "logo": "sources/shibuya/logo.svg",
 "colors": {"primary": "#...", "accent": "#..."}, "site": "https://www.city.shibuya.tokyo.jp/",
 "cite": {"logo": "<page url the emblem came from>"}}
```
紋章はデモで自治体を識別する目的にのみ使い、出典を明記します。テーマがない場合は UI コアのニュートラルなデフォルトを使います。

## ランタイムライブラリ（Valli: `factory/runtime`、アプリから import。バンドルに対する純粋関数）
`listRequestTypes(city)`、`getRequestType(id)`、`check(id, facts)` → `{outcome, missing[], findings[{rule, explain, cite}]}`、
`fillForm(id, facts)` → PDF バイト列、`getTheme(city)`、`latestReport(id)`。

## アプリ API（Yuki 担当。ランタイムを呼び出し、バンドルは編集しない）
住民エージェントのツール: `list_request_types()`、`get_request_type(id)`、`check(id, facts)` → `{outcome, missing[], findings[]}`、
`fill_form(id, facts)` → PDF、`submit(id, facts)`。職員: `GET /api/queue`、`POST /api/applications/:id/{approve|return}`。
