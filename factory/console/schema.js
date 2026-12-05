// Schema view for the factory console: a compiled procedure drawn as
// what the resident answers → the rules → what the resident needs or gets,
// in plain words, with every card's official quote one click away.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ReactFlow, Controls, Handle, Position } from "@xyflow/react";
import ELK from "elkjs";
import htm from "htm";

const html = htm.bind(React.createElement);
const elk = new ELK();

const S = {
  en: {
    back: "← Back to the factory run", fields: "fields", rules: "rules", documents: "documents", deadlines: "deadlines", deadline1: "deadline", when: "If",
    verified: "quotes verified", answer: "Resident answers", rule: "Rule", needs: "Needs", deadline: "Deadline",
    required: "required", optional: "optional", always: "Always applies", and: " and ", or: " or ", yes: "Yes", no: "No",
    outOfScope: "Not this procedure (out of scope)", reject: "Can't be accepted", advice: "Advice only",
    quote: "Official source", pick: "Click a card to see the official text it comes from.",
    within: (n, e) => `Within ${n} days of ${e}`, loading: "Loading schema…", none: "No quote recorded.",
    events: { moving_in: "moving in", moving_out: "moving out", having_a_child: "having a child", starting_a_business: "starting a business",
      building_or_renovating: "building or renovating", taxes: "taxes", certificates: "certificates", other: "other" },
    lifeEvents: "Life events",
  },
  ja: {
    back: "← ファクトリーの実行に戻る", fields: "項目", rules: "ルール", documents: "書類", deadlines: "期限", deadline1: "期限", when: "条件:",
    verified: "件の引用を照合済み", answer: "住民の回答", rule: "ルール", needs: "必要", deadline: "期限",
    required: "必須", optional: "任意", always: "常に適用", and: " かつ ", or: " または ", yes: "はい", no: "いいえ",
    outOfScope: "この手続きの対象外", reject: "受付できません", advice: "参考情報",
    quote: "公式の出典", pick: "カードをクリックすると、根拠となる公式の文章を表示します。",
    within: (n, e) => `${e}から${n}日以内`, loading: "スキーマを読み込み中…", none: "引用の記録がありません。",
    events: { moving_in: "転入", moving_out: "転出", having_a_child: "出産・子育て", starting_a_business: "起業",
      building_or_renovating: "建築・改修", taxes: "税金", certificates: "証明書", other: "その他" },
    lifeEvents: "生活イベント",
  },
};

const style = `
.schema { position: absolute; inset: 0; display: flex; flex-direction: column; }
.schema-head { padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
.schema-head a { color: var(--text-3); cursor: pointer; font-size: 12.5px; text-decoration: none; }
.schema-head a:hover { color: var(--text); }
.schema-head h3 { margin: 2px 0 0; font-size: 26px; font-weight: 600; letter-spacing: -.025em; }
.schema-head h3 .counts { font-size: 14px; font-weight: 500; color: var(--text-3); letter-spacing: 0; margin-left: 6px; }
.schema-head .counts { color: var(--text-2); font-size: 14px; }
.schema-head .ev { font-size: 11px; font-weight: 600; border-radius: 999px; padding: 3px 9px; background: rgba(var(--ink), .07); color: var(--text-2); margin-left: 4px; }
.schema-canvas { position: relative; flex: 1; }
.scard { width: 240px; border-radius: 18px; background: var(--surface); padding: 12px 16px; font-size: 13px; box-shadow: var(--shadow-card); cursor: pointer;
  transition: transform .3s var(--ease), box-shadow .25s var(--ease); animation: cardIn .55s var(--ease) both; }
.scard:hover { transform: translateY(-2px); box-shadow: 0 1px 0 rgba(var(--ink), .05) inset, var(--shadow-lift); }
.scard .k { font-size: 11.5px; color: var(--c, var(--text-3)); font-weight: 600; display: flex; align-items: center; gap: 6px; }
.scard .k::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.scard .c { font-size: 12px; color: var(--text-2); margin-top: 6px; padding: 4px 8px; border-radius: 8px; background: rgba(var(--ink), .05); }
.scard .t { font-weight: 600; font-size: 14px; letter-spacing: -.01em; line-height: 1.35; margin-top: 6px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.scard.field { --c: var(--n-discover); }
.scard.rule { --c: var(--n-compile); }
.scard.doc { --c: var(--ok); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ok) 45%, transparent), var(--shadow-card); }
.scard.out, .scard.reject { --c: var(--bad); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--bad) 55%, transparent), var(--shadow-card); }
.scard.deadline { --c: var(--warn); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--warn) 50%, transparent), var(--shadow-card); }
.scard.advice { --c: var(--text-3); background: transparent; box-shadow: inset 0 0 0 1.5px rgba(var(--ink), .12); }
.scard.on { box-shadow: 0 0 0 1.5px rgba(var(--ink), .5), 0 0 0 6px rgba(var(--ink), .05), var(--shadow-lift); }
.schema-quote { position: absolute; right: 12px; bottom: 12px; z-index: 5; max-width: min(460px, calc(100% - 24px)); border-radius: 20px; padding: 14px 18px; font-size: 13px; line-height: 1.6;
  background: var(--elev); backdrop-filter: blur(20px) saturate(1.2); -webkit-backdrop-filter: blur(20px) saturate(1.2); box-shadow: var(--shadow-float); }
.schema-quote b { font-weight: 600; }
.schema-quote q { display: block; font-size: 15px; margin: 8px 0 6px; color: var(--text); }
.schema-quote small { color: var(--text-3); word-break: break-all; }
`;

function SCard({ data }) {
  return html`<div className=${`scard ${data.kind} ${data.on ? "on" : ""}`}>
    <${Handle} type="target" position=${Position.Left} style=${{ opacity: 0 }} />
    <div className="k">${data.kicker}</div>${data.cond && html`<div className="c">${data.cond}</div>`}<div className="t">${data.title}</div>
    <${Handle} type="source" position=${Position.Right} style=${{ opacity: 0 }} />
  </div>`;
}
const nodeTypes = { s: SCard };

// "requester_relation == 'proxy' && fee_paid != true" → "Who is applying = Proxy and Fee paid ≠ Yes"
function plainCondition(when, bundle, lang, s) {
  if (!when || when.trim() === "always") return { text: s.always, keys: [] };
  const fields = new Map(bundle.intake.map((f) => [f.key, f]));
  const docs = new Map(bundle.documents.map((d) => [d.key, d]));
  const keys = [];
  const clause = (part) => {
    const m = part.trim().match(/^([A-Za-z_][\w-]*)\s*(==|!=)\s*(.+)$/);
    if (!m) return part.trim();
    const [, key, op, raw] = m;
    keys.push(key);
    const field = fields.get(key);
    const label = field?.label?.[lang] ?? docs.get(key)?.label?.[lang] ?? key;
    let value = raw.trim().replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
    if (value === "true") value = s.yes;
    else if (value === "false") value = s.no;
    else value = field?.option_labels?.[value]?.[lang] ?? value;
    return `${label} ${op === "==" ? "=" : "≠"} ${value}`;
  };
  const text = when.split("||").map((or) => or.split("&&").map(clause).join(s.and)).join(s.or);
  return { text, keys };
}

function buildGraph(bundle, lang) {
  const s = S[lang];
  const nodes = [], edges = [];
  const node = (id, kind, kicker, title, cite, cond) => nodes.push({ id, type: "s", position: { x: 0, y: 0 }, data: { kind, kicker, title, cite, cond } });
  const edge = (a, b) => edges.push({ id: `${a}->${b}`, source: a, target: b, type: "smoothstep" });
  for (const f of bundle.intake) node(`f:${f.key}`, "field", `${s.answer} · ${f.required ? s.required : s.optional}`, f.label[lang], f.cite);
  const docKeys = new Set(bundle.documents.map((d) => d.key));
  for (const d of bundle.documents) node(`d:${d.key}`, "doc", s.needs, d.label[lang], d.cite);
  const shared = new Set();
  const sharedNode = (id, kind, title) => { if (!shared.has(id)) { shared.add(id); node(id, kind, "", title); } };
  for (const r of bundle.rules) {
    const { text, keys } = plainCondition(r.when, bundle, lang, s);
    const id = `r:${r.id}`;
    node(id, "rule", s.rule, r.explain[lang], r.cite, `${s.when} ${text}`);
    for (const key of new Set(keys)) {
      if (nodes.some((n) => n.id === `f:${key}`)) edge(`f:${key}`, id);
      else if (docKeys.has(key)) edge(`d:${key}`, id);
    }
    if (r.outcome === "out_of_scope") { sharedNode("o:out", "out", s.outOfScope); edge(id, "o:out"); }
    else if (r.require.length) for (const doc of r.require) { if (docKeys.has(doc)) edge(id, `d:${doc}`); }
    else if (r.severity === "blocking") { sharedNode("o:reject", "reject", s.reject); edge(id, "o:reject"); }
    else { sharedNode("o:advice", "advice", s.advice); edge(id, "o:advice"); }
  }
  for (const d of bundle.deadlines ?? []) {
    node(`t:${d.id}`, "deadline", s.deadline, `${d.label[lang]} · ${s.within(d.within_days, s.events[d.event] ?? d.event)}`, d.cite);
  }
  return { nodes, edges };
}

async function layout(nodes, edges) {
  const g = await elk.layout({
    id: "root",
    layoutOptions: { "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.layered.spacing.nodeNodeBetweenLayers": "64", "elk.spacing.nodeNode": "20" },
    children: nodes.map((n) => ({ id: n.id, width: 240, height: n.data.cond ? 118 : 84 })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const pos = new Map(g.children.map((c) => [c.id, { x: c.x, y: c.y }]));
  return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? { x: 0, y: 0 } }));
}

export function SchemaView({ id, lang, onBack }) {
  const s = S[lang];
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [graph, setGraph] = useState({ nodes: [], edges: [] });
  const [picked, setPicked] = useState(null);
  const flow = useRef(null);

  useEffect(() => {
    if (!document.getElementById("schema-style")) {
      const el = document.createElement("style");
      el.id = "schema-style";
      el.textContent = style;
      document.head.append(el);
    }
  }, []);
  useEffect(() => {
    setData(null); setError(""); setPicked(null);
    fetch(`/api/bundle?id=${encodeURIComponent(id)}`).then((r) => r.json().then((b) => r.ok ? setData(b) : setError(b.error ?? "error")))
      .catch((e) => setError(String(e)));
  }, [id]);
  const base = useMemo(() => data ? buildGraph(data.bundle, lang) : null, [data, lang]);
  useEffect(() => { if (base) layout(base.nodes, base.edges).then((nodes) => setGraph({ nodes, edges: base.edges })); }, [base]);
  // React Flow fits on mount once cards are measured; the laid-out graph arrives after the first render, so remount then.
  const layoutKey = graph.nodes.map((n) => `${n.id}@${Math.round(n.position.x)},${Math.round(n.position.y)}`).join("|");

  if (error) return html`<div className="empty">${error}</div>`;
  if (!data) return html`<div className="empty">${s.loading}</div>`;
  const { bundle, report } = data;
  const g1 = report?.version === bundle.version ? report.g1_citations : null;
  const shown = graph.nodes.map((n) => ({ ...n, data: { ...n.data, on: n.id === picked } }));
  const sel = graph.nodes.find((n) => n.id === picked);
  const cite = sel?.data.cite ? bundle.citations[sel.data.cite] : null;
  return html`<div className="schema">
    <div className="schema-head">
      <a onClick=${onBack}>${s.back}</a>
      <h3>${bundle.title[lang]} <span className="counts">v${bundle.version}</span></h3>
      <span className="counts">${bundle.intake.length} ${s.fields} · ${bundle.rules.length} ${s.rules} · ${bundle.documents.length} ${s.documents}${bundle.deadlines?.length ? ` · ${bundle.deadlines.length} ${bundle.deadlines.length === 1 ? s.deadline1 : s.deadlines}` : ""}${g1 ? ` · G1 ${g1.verbatim}/${g1.checked} ${s.verified}` : ""}</span>
      ${(bundle.life_events ?? []).length > 0 && html`<span className="counts">${s.lifeEvents}: ${bundle.life_events.map((e) => html`<span key=${e} className="ev">${s.events[e] ?? e}</span> `)}</span>`}
    </div>
    <div className="schema-canvas">
      <${ReactFlow} key=${layoutKey} nodes=${shown} edges=${graph.edges} nodeTypes=${nodeTypes} onInit=${(inst) => { flow.current = inst; }} minZoom=${0.2}
        fitView fitViewOptions=${{ padding: 0.12, maxZoom: 1.1 }}
        nodesDraggable=${false} nodesConnectable=${false} zoomOnDoubleClick=${false} proOptions=${{ hideAttribution: true }}
        onNodeClick=${(_, n) => setPicked(n.id)} onPaneClick=${() => setPicked(null)}>
        <${Controls} showInteractive=${false} position="bottom-left" />
      </${ReactFlow}>
      <div className="schema-quote" aria-live="polite">
        ${sel ? html`<div><b>${sel.data.title}</b></div>
          ${cite ? html`<q>${cite.quote}</q><small>${s.quote}: ${cite.source}</small>` : html`<small>${s.none}</small>`}`
          : html`<small>${s.pick}</small>`}
      </div>
    </div>
  </div>`;
}
