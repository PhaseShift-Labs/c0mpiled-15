// Visible tests view for the factory console: for each visible test, the resident's question, what the city app
// answered (with its official sources), the deterministic checks that make up the score, and an advisory judge's
// opinion. Hidden tests are never shown here: the factory reports them only as a score.
import React, { useEffect, useState } from "react";
import htm from "htm";

const html = htm.bind(React.createElement);

const T = {
  en: {
    back: "← Back to the factory run", title: "Visible tests", passed: (p, n) => `${p} of ${n} passed`,
    agrees: (n) => `judge agrees on ${n}`, all: "All", failed: "Failed", resident: "Resident", app: "City app",
    decision: "Decision", wording: "Wording", citation: "Citation", judge: "Judge", fixedBy: "Fixed by",
    expected: (e, s) => `expected ${e}, app said ${s}`, mustMention: (w) => `must mention ${w}`, mustCite: "must cite an official source",
    none: "No visible tests yet for this procedure.", notRun: "Not run yet: these are the questions the app will be tested on.",
    expectedOutcome: "Expected", evidence: "From the official page", hiddenScore: (p, n) => `Hidden validation: ${p} of ${n} passed`,
    hiddenWhy: "The hidden set is written the same way but never shown, so fixes can't be tuned to it: it measures whether the app generalises.",
    loading: "Loading tests…", noAnswer: "No answer recorded.", hiddenNote: "Hidden tests are scored separately and never shown.",
    verdict: { agree: "Agrees", disagree: "Disagrees", unsure: "Unsure" }, faithful: "faithful to the source", helpful: "answers the question",
    outcome: { valid: "valid", guidance: "guidance", incomplete: "needs more details", needs_documents: "needs documents",
      should_reject: "can't be accepted", out_of_scope: "out of scope", none: "no answer" },
    kinds: { rule_wrong_decision: "The compiled rules decided wrongly", app_wrong_decision: "The app decided wrongly",
      app_missing_wording: "The answer left out a required item", app_missing_citation: "The answer showed no official source",
      app_unreachable: "The app did not answer" },
    fix: { repair: "Factory repair", app: "City app", operations: "Operations" },
  },
  ja: {
    back: "← ファクトリーの実行に戻る", title: "公開テスト", passed: (p, n) => `${n}件中${p}件合格`,
    agrees: (n) => `判定モデルの同意 ${n}件`, all: "すべて", failed: "不合格", resident: "住民", app: "自治体アプリ",
    decision: "判定", wording: "必要な語句", citation: "出典", judge: "判定モデル", fixedBy: "対応",
    expected: (e, s) => `期待: ${e}／アプリ: ${s}`, mustMention: (w) => `「${w}」への言及が必要`, mustCite: "公式出典の提示が必要",
    none: "この手続きの公開テストはまだありません。", notRun: "未実行: アプリはこれらの質問で検証されます。",
    expectedOutcome: "期待される結果", evidence: "公式ページより", hiddenScore: (p, n) => `非公開の検証テスト: ${n}件中${p}件合格`,
    hiddenWhy: "非公開テストは同じ方法で作成しますが内容は表示しません。修正がテストに合わせ込まれないようにし、アプリが汎用的に正しく動くかを測ります。",
    loading: "テストを読み込み中…", noAnswer: "回答の記録がありません。", hiddenNote: "非公開テストは別に採点し、内容は表示しません。",
    verdict: { agree: "同意", disagree: "不同意", unsure: "判断保留" }, faithful: "出典に忠実", helpful: "質問に回答",
    outcome: { valid: "適合", guidance: "案内", incomplete: "情報不足", needs_documents: "書類が必要",
      should_reject: "受付不可", out_of_scope: "対象外", none: "回答なし" },
    kinds: { rule_wrong_decision: "コンパイル済みルールの判定が誤り", app_wrong_decision: "アプリの判定が誤り",
      app_missing_wording: "回答に必要な項目がない", app_missing_citation: "回答に公式出典がない", app_unreachable: "アプリが応答しない" },
    fix: { repair: "ファクトリーの修復", app: "自治体アプリ", operations: "運用" },
  },
};

// Who fixes each kind of failure (mirrors fixedBy in factory/src/types.ts).
const FIX = { rule_wrong_decision: "repair", app_wrong_decision: "app", app_missing_wording: "app", app_missing_citation: "app", app_unreachable: "operations" };

const style = `
.tests { position: absolute; inset: 0; overflow: auto; padding: 4px 16px 40px; }
.tcase .expect { font-size: 12.5px; color: var(--text-2); display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 8px; }
.tcase .ev { margin-top: 8px; font-size: 12.5px; color: var(--text-2); padding: 8px 10px; border-radius: 10px; background: rgba(var(--ink), .04); }
.tcase .ev span { display: block; font-size: 12px; color: var(--text-3); margin-bottom: 2px; }
.tests .hidden-box { max-width: 880px; margin: 0 0 14px; padding: 12px 14px; border-radius: 12px; background: rgba(var(--ink), .04); font-size: 13px; }
.tests .hidden-box p { margin: 4px 0 0; color: var(--text-3); font-size: 12.5px; }
.tests-head { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
.tests-head a { color: var(--text-3); cursor: pointer; font-size: 12.5px; text-decoration: none; }
.tests-head h1 { font-size: 22px; margin: 0; letter-spacing: -.01em; }
.tests-head .sub { color: var(--text-2); font-size: 13px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.tests-filter { display: inline-flex; gap: 4px; padding: 3px; border-radius: 999px; background: rgba(var(--ink), .06); }
.tests-filter button { border: 0; background: transparent; color: var(--text-2); padding: 4px 12px; border-radius: 999px; font: inherit; font-size: 12.5px; cursor: pointer; }
.tests-filter button.on { background: var(--surface); color: var(--text-1); box-shadow: var(--shadow-card); }
.tcase { background: var(--surface); border-radius: 16px; box-shadow: var(--shadow-card); padding: 14px 16px; margin: 0 0 12px; max-width: 880px; }
.tcase .row { display: flex; gap: 10px; align-items: flex-start; margin: 8px 0; }
.tcase .who { flex: 0 0 74px; font-size: 11.5px; color: var(--text-3); padding-top: 9px; }
.tcase .bubble { flex: 1; border-radius: 12px; padding: 9px 12px; font-size: 13.5px; line-height: 1.6; background: rgba(var(--ink), .05); white-space: pre-wrap; }
.tcase .bubble.app { background: rgba(var(--ink), .025); box-shadow: inset 0 0 0 1px rgba(var(--ink), .08); }
.tcase .lang { font-size: 10.5px; color: var(--text-3); margin-left: 6px; }
.tcase .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.tcase .chip { font-size: 11.5px; padding: 3px 9px; border-radius: 999px; background: rgba(var(--ink), .06); color: var(--text-2); text-decoration: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tcase a.chip:hover { color: var(--text-1); }
.tcase .checks { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(var(--ink), .07); font-size: 12.5px; }
.tcase .check { display: inline-flex; gap: 6px; align-items: center; }
.tcase .check .mark { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; }
.tcase .check.ok .mark { background: rgba(46, 160, 98, .16); color: #2ea062; }
.tcase .check.bad .mark { background: rgba(220, 70, 60, .16); color: #dc463c; }
.tcase .note { color: var(--text-3); font-size: 12px; }
.tcase .kind { margin-top: 8px; font-size: 12.5px; color: var(--text-2); }
.tcase .judge { margin-top: 8px; font-size: 12.5px; color: var(--text-2); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.tcase .judge b { font-weight: 600; color: var(--text-1); }
.tests .empty-note { color: var(--text-3); font-size: 13px; padding: 24px 0; }
`;

const mark = (ok) => html`<span className="mark">${ok ? "✓" : "✕"}</span>`;

// One visible test: the question, what is expected (with the official evidence), and, once the app was tested,
// its answer, the three checks that make the score, who fixes a failure, and the judge's opinion.
function Case({ c, r, t, lang }) {
  const expected = t.outcome[c.expect.outcome] ?? c.expect.outcome;
  const said = r ? (t.outcome[r.observed ?? "none"] ?? r.observed ?? t.outcome.none) : null;
  return html`<article className="tcase">
    <div className="row"><span className="who">${t.resident}<span className="lang">${c.lang.toUpperCase()}</span></span>
      <div className="bubble">${c.input}</div></div>
    <div className="expect"><span>${t.expectedOutcome}: <b>${expected}</b></span>
      ${c.expect.must_mention.length > 0 && html`<span>${t.mustMention(c.expect.must_mention.join(lang === "ja" ? "・" : ", "))}</span>`}
      ${c.expect.must_cite && html`<span>${t.mustCite}</span>`}</div>
    ${c.evidence.filter((e) => e.quote).map((e, i) => html`<div className="ev" key=${i}><span>${t.evidence}</span>“${e.quote}”</div>`)}
    ${r && html`<div className="row"><span className="who">${t.app}</span>
      <div className="bubble app">
        <span className=${`pill ${r.pass ? "passed" : "failed"}`}>${said}</span>
        <div style=${{ marginTop: 6 }}>${r.answer || t.noAnswer}</div>
        ${(r.citations ?? []).length > 0 && html`<div className="chips">${r.citations.map((x, i) => x.href
          ? html`<a key=${i} className="chip" href=${x.href} target="_blank" rel="noopener" title=${x.quote ?? x.label}>${x.quote ? `“${x.quote}”` : x.label}</a>`
          : html`<span key=${i} className="chip" title=${x.label}>${x.quote ? `“${x.quote}”` : x.label}</span>`)}</div>`}
      </div></div>
    <div className="checks">
      <span className=${`check ${r.checks.outcome ? "ok" : "bad"}`}>${mark(r.checks.outcome)}${t.decision}
        ${!r.checks.outcome && html`<span className="note">${t.expected(expected, said)}</span>`}</span>
      <span className=${`check ${r.checks.wording ? "ok" : "bad"}`}>${mark(r.checks.wording)}${t.wording}</span>
      <span className=${`check ${r.checks.citation ? "ok" : "bad"}`}>${mark(r.checks.citation)}${t.citation}</span>
    </div>
    ${r.kind && html`<div className="kind">${t.kinds[r.kind]} · ${t.fixedBy}: <b>${t.fix[FIX[r.kind]]}</b></div>`}
    ${r.judge && html`<div className="judge"><span>${t.judge}:</span>
      <span className=${`pill ${r.judge.verdict === "agree" ? "passed" : r.judge.verdict === "disagree" ? "failed" : "waiting"}`}>${t.verdict[r.judge.verdict]}</span>
      <span className="note">${[r.judge.faithful && t.faithful, r.judge.helpful && t.helpful].filter(Boolean).join(" · ")}</span>
      <span>${r.judge.reason}</span></div>`}`}
  </article>`;
}

export function TestsView({ id, lang, onBack, procedures, onPick }) {
  const t = T[lang];
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [only, setOnly] = useState("all");

  useEffect(() => {
    if (!document.getElementById("tests-style")) {
      const el = document.createElement("style");
      el.id = "tests-style";
      el.textContent = style;
      document.head.append(el);
    }
  }, []);
  useEffect(() => {
    if (!id) return;
    setData(null); setError("");
    fetch(`/api/tests?id=${encodeURIComponent(id)}`).then((r) => r.json().then((b) => r.ok ? setData(b) : setError(b.error ?? "error")))
      .catch((e) => setError(String(e)));
  }, [id]);

  const results = new Map((data?.visible?.cases ?? []).map((c) => [c.id, c]));
  const cases = data?.cases ?? [];
  const merged = cases.map((c) => ({ c, r: results.get(c.id) }));
  const shown = only === "failed" ? merged.filter(({ r }) => r && !r.pass) : merged;
  const agrees = [...results.values()].filter((c) => c.judge?.verdict === "agree").length;
  const title = data?.title?.[lang] ?? id;

  return html`<div className="tests">
    <div className="tests-head">
      ${onBack && html`<a onClick=${onBack}>${t.back}</a>`}
      ${procedures?.length > 1 && html`<label className="field" style=${{ maxWidth: 520 }}><select value=${id} onChange=${(e) => onPick?.(e.target.value)}>
        ${procedures.map((p) => html`<option key=${p.id} value=${p.id}>${p.title}</option>`)}</select></label>`}
      <h1>${t.title} · ${title}</h1>
      <div className="sub">
        ${data?.visible ? html`<span>${t.passed(data.visible.passed, data.visible.total)}${results.size && [...results.values()].some((c) => c.judge) ? ` · ${t.agrees(agrees)}` : ""}</span>
          <span className="tests-filter">
            <button className=${only === "all" ? "on" : ""} onClick=${() => setOnly("all")}>${t.all}</button>
            <button className=${only === "failed" ? "on" : ""} onClick=${() => setOnly("failed")}>${t.failed} (${[...results.values()].filter((c) => !c.pass).length})</button>
          </span>` : data && cases.length ? html`<span>${t.notRun}</span>` : ""}
      </div>
    </div>
    ${data?.hidden && html`<div className="hidden-box"><b>${t.hiddenScore(data.hidden.passed, data.hidden.total)}</b><p>${t.hiddenWhy}</p></div>`}
    ${!data?.hidden && data && html`<div className="hidden-box"><p style=${{ margin: 0 }}>${t.hiddenWhy}</p></div>`}
    ${error ? html`<p className="err">${error}</p>` : !id ? null : !data ? html`<p className="empty-note">${t.loading}</p>`
      : !cases.length ? html`<p className="empty-note">${t.none}</p>`
      : shown.map(({ c, r }) => html`<${Case} key=${c.id} c=${c} r=${r} t=${t} lang=${lang} />`)}
  </div>`;
}
