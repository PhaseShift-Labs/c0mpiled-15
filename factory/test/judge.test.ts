import assert from "node:assert/strict";
import test from "node:test";
import { judgeCases } from "../src/judge.ts";
import { classifyCompileFailure, fixedBy, gateReportSchema, visibleCaseSchema, type VisibleCase } from "../src/types.ts";

const base: VisibleCase = visibleCaseSchema.parse({
  id: "visible-1", lang: "ja", input: "外国人の転入届はいつまでですか？",
  expected: { outcome: "valid", must_mention: ["14日"], must_cite: true },
  observed: "guidance", answer: "渋谷区に住みはじめた日から14日以内に届け出てください。",
  citations: [{ href: "https://www.city.shibuya.tokyo.jp/x.html", quote: "渋谷区に住みはじめた日から14日以内", label: "公式出典" }],
  checks: { outcome: true, wording: true, citation: true }, pass: true,
});

test("the judge gives an advisory verdict per visible case, retries once, and never changes the score", async () => {
  let calls = 0;
  const model = { generate: async (prompt: string) => {
    calls++;
    assert.match(prompt, /14日以内/);
    if (calls === 1) return "not json";
    return 'Sure: {"verdict":"agree","faithful":true,"helpful":true,"reason":"Quotes the 14-day rule from the official page."}';
  } };
  const [judged] = await judgeCases([base], model);
  assert.equal(calls, 2, "one retry after an unparseable reply");
  assert.deepEqual(judged.judge, { verdict: "agree", faithful: true, helpful: true, reason: "Quotes the 14-day rule from the official page." });
  assert.equal(judged.pass, true);

  const failing = { ...base, id: "visible-2", pass: false, checks: { outcome: false, wording: true, citation: true }, kind: "app_wrong_decision" as const };
  const broken = { generate: async () => { throw new Error("rate limited"); } };
  const [unsure] = await judgeCases([failing], broken);
  assert.deepEqual(unsure.judge, { verdict: "unsure", faithful: false, helpful: false, reason: "judge unavailable" });
  assert.equal(unsure.pass, false, "an agreeing or failing judge never flips the deterministic result");
});

test("visible cases are bounded and typed; hidden failures carry only aggregate fields", () => {
  assert.throws(() => visibleCaseSchema.parse({ ...base, answer: "x".repeat(1501) }));
  const report = gateReportSchema.parse({
    run: "2026-12-05T09:00:00.000Z", request_type: "shibuya/moving-in", version: 1,
    g1_citations: { checked: 1, verbatim: 1 },
    g2_holdouts: { total: 1, passed: 0, failed: [{ id: "blind-1", class: "valid", reason: "Unexpected resident outcome", kind: "app_wrong_decision" }] },
    g2_visible: { total: 1, passed: 1, failed: [], cases: [base] }, published: false,
  });
  assert.equal("cases" in report.g2_holdouts!, false);
  assert.equal(report.g2_visible?.cases?.[0].answer, base.answer);
  assert.equal(fixedBy.rule_wrong_decision.step, "repair");
  assert.equal(fixedBy.app_wrong_decision.step, "app");
  assert.equal(fixedBy.app_unreachable.step, "operations");
});

test("compile rejections are typed: a quote the source doesn't contain vs. an invalid schema", () => {
  assert.equal(classifyCompileFailure("Error: Missing citation / 引用なし: c7"), "quote_not_in_source");
  assert.equal(classifyCompileFailure("Citation c3 is not verbatim in sources/x/page.html"), "quote_not_in_source");
  assert.equal(classifyCompileFailure("Quote not verified / 引用を確認できません: c2 (sources/x/page.html)"), "quote_not_in_source");
  assert.equal(classifyCompileFailure("Unknown fillable PDF field / 記入できない PDF 項目: 氏名"), "schema_invalid");
  assert.equal(classifyCompileFailure("Unsupported rule condition: requester_relation == 'friend'"), "schema_invalid");
  assert.equal(classifyCompileFailure('ZodError: [{"code":"invalid_type","path":["intake",0,"type"]}]'), "schema_invalid");
});
