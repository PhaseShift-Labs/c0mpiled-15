**English** | [日本語](SPEC.ja.md)

# Contract v0 (lock by 15:40, then change only via the kickoff thread)

Designed fresh around the YC "AI for City Hall" flow (submit → AI completeness and rule check → staff queue with AI
findings → notify), **not** yesterday's Q&A-shaped `CityBundle`. Everything lives as JSON in the repo, with no database.

```
sources/<city>/<proc>/        cached raw HTML/PDF + source.json {url, fetched_at, sha256}   (written by: discover)
bundles/<city>/<proc>.json    RequestType (below)                                           (written by: compile, repair, amend)
holdouts/<city>/<proc>.jsonl  hidden scenarios (below). The ENGINE AGENT NEVER READS THIS   (written by: Yuki)
runs/<run-id>/report.json     gate results per run                                           (written by: gates)
apps/data/applications.json   submitted applications + AI findings                           (written by: app)
```

## RequestType (one per procedure; the factory's main output)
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

## Holdout scenario (hidden; one JSON per line)
```jsonc
{"id": "juminhyo-07", "class": "should_reject | incomplete | valid | out_of_scope",
 "lang": "en", "input": "My friend will pick up my 住民票 tomorrow, what does she need?",
 "facts": {"requester_relation": "proxy"},
 "expect": {"outcome": "needs_documents", "must_mention": ["委任状"], "must_cite": true}}
```

## Gate report (per run)
```jsonc
{"run": "2026-12-05T16:40", "request_type": "shibuya/juminhyo-copy", "version": 3,
 "g1_citations": {"checked": 23, "verbatim": 23},
 "g2_holdouts": {"total": 10, "passed": 7, "failed": [{"id": "juminhyo-07", "class": "should_reject", "reason": "missing rule for proxy"}]},
 "g3_audit": {"model": "gpt-*", "blocking": 1, "advisory": 2},
 "published": false}
```
Repair gets each failure's `class`, `reason` and the related citation, **never the scenario text** (otherwise the
holdouts stop being hidden).

## Engine CLI (Valli's track)
`factory discover <city> <proc> <url>` · `factory compile <city> <proc>` · `factory gate <city> <proc>` ·
`factory repair <city> <proc>` · `factory amend <city> <proc> <new-source>` (diff, re-gate, stage with `effective_from`)

## App API (Yuki's track; reads bundles, never edits them)
Resident agent tools: `list_request_types()`, `get_request_type(id)`, `check(id, facts)` → `{outcome, missing[], findings[]}`,
`fill_form(id, facts)` → PDF, `submit(id, facts)`. Staff: `GET /api/queue`, `POST /api/applications/:id/{approve|return}`.
