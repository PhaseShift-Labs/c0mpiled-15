import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { saveGateReport } from "../src/compile.ts";
import { failureSummary, repair } from "../src/repair.ts";
import { createRuntime } from "../src/runtime.ts";
import { writeFile, writeJson } from "../src/storage.ts";
import type { GateReport, RequestType } from "../src/types.ts";

const id = "testville/permit-copy";
const source = `sources/${id}/page.html`;
const quote = "窓口で申請書を提出してください";
const proxyQuote = "代理人は委任状が必要です";

function bundle(version: number, withProxyRule: boolean): RequestType {
  return {
    id, version, effective_from: "2026-12-05", kind: "certificate",
    title: { ja: "写しの請求", en: "Copy request" },
    department: { name: { ja: "窓口課", en: "Counter" }, phone: "03-0000-0000", cite: "c1" },
    channels: [{ id: "window", fee_jpy: null, online: false, cite: "c1" }],
    intake: [{ key: "relation", type: "enum", options: ["self", "proxy"], label: { ja: "請求者", en: "Requester" }, required: true, cite: "c2" }],
    documents: [{ key: "power_of_attorney", label: { ja: "委任状", en: "Power of attorney" }, cite: "c2" }],
    rules: withProxyRule ? [{ id: "R1", when: "relation == 'proxy'", require: ["power_of_attorney"],
      explain: { ja: proxyQuote, en: "A proxy needs a power of attorney." }, severity: "blocking", cite: "c2" }] : [],
    citations: { c1: { source, quote }, c2: { source, quote: proxyQuote } },
  };
}

function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "repair-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const html = `<main><p>${quote}</p><p>${proxyQuote}</p></main>`;
  writeFile(root, source, html);
  const meta = { url: "https://www.city.example.lg.jp/copy", fetched_at: "2026-12-05T00:00:00.000Z",
    sha256: "" };
  // cachedSources verifies the hash.
  meta.sha256 = createHash("sha256").update(html).digest("hex");
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
  writeJson(root, `bundles/testville/theme.json`, {
    city: { ja: "テスト市", en: "Testville City" }, logo: "sources/testville/logo.svg",
    colors: { primary: "#1871bd", accent: "#1871bd" }, site: "https://www.city.example.lg.jp/",
    cite: { logo: "https://www.city.example.lg.jp/" }, primary_lang: "ja", name_source: { en: "official", ja: "official" },
  });
  writeFile(root, "app/COMPONENTS.md", "fixture");
  writeJson(root, `bundles/${id}.json`, bundle(1, false));
  return root;
}

const failed = (rules_check: "matched" | "not_run" | "mismatched"): GateReport["g2_holdouts"] => ({
  total: 4, passed: 2, failed: [
    { id: "hidden-1", class: "should_reject", reason: "Unexpected resident outcome", rules_check },
    { id: "hidden-2", class: "valid", reason: "Unexpected resident outcome", rules_check },
  ],
});

test("repair refuses unscored versions and won't recompile without evidence against the rules", async (t) => {
  const root = setup(t);
  const model = { generate: async () => { throw new Error("must not compile"); } };
  await assert.rejects(repair(root, id, model, async () => {}, () => {}), /no hidden-test score/);
  for (const check of ["matched", "not_run"] as const) {
    saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed(check));
    const result = await repair(root, id, model, async () => {}, () => {});
    assert.deepEqual([result.status, result.green], ["not_attributable", false]);
  }
});

test("repair sends only aggregate categories, keeps a non-regressing patch and rolls back a regression", async (t) => {
  const root = setup(t);
  saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("mismatched"));
  let prompt = "";
  const model = { generate: async (p: string) => { prompt = p; return JSON.stringify(bundle(2, true)); } };
  const score = (passed: number, total = 4) => async () => {
    const current = createRuntime(root).getRequestType(id);
    saveGateReport(root, current, { checked: 2, verbatim: 2 }, { total, passed, failed: passed < total
      ? [{ id: "hidden-9", class: "valid", reason: "Unexpected resident outcome", rules_check: "not_run" }] : [] });
  };
  assert.doesNotMatch(failureSummary(failed("mismatched")!.failed), /hidden-/);
  const kept = await repair(root, id, model, score(4), () => {});
  assert.match(prompt, /REPAIR/);
  assert.doesNotMatch(prompt, /hidden-/, "repair must never see hidden test ids");
  assert.deepEqual([kept.status, kept.to_version, kept.after?.passed, kept.green], ["kept", 2, 4, true]);
  assert.equal(createRuntime(root).getRequestType(id).version, 2);

  // A patch that scores lower is rolled back, and the city app is reassembled from the previous version.
  const reset = () => {
    writeJson(root, `bundles/${id}.json`, bundle(1, false));
    saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("mismatched"));
  };
  const live = () => {
    const runtime = createRuntime(root);
    const report = runtime.latestReport(id)!;
    return [runtime.getRequestType(id).version, report.version, report.g2_holdouts?.passed];
  };
  reset();
  const rejected = await repair(root, id, model, score(1), () => {});
  assert.deepEqual([rejected.status, rejected.green], ["rejected", false]);
  // The live bundle, its generated page and its latest report all go back to v1 at 2/4.
  assert.deepEqual(live(), [1, 1, 2]);
  assert.match(readFileSync(join(root, "app/generated/testville/pages/permit-copy.tsx"), "utf8"), /"version": 1/);
  assert.ok(readdirSync(join(root, "runs")).some((dir) => dir.endsWith("-repair") &&
    existsSync(join(root, "runs", dir, "rejected-bundle.json"))));
});

test("repair restores the live version when the suite size changes or the gate throws", async (t) => {
  const root = setup(t);
  const model = { generate: async () => JSON.stringify(bundle(2, true)) };
  saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("mismatched"));
  const resized = await repair(root, id, model, async () => {
    saveGateReport(root, createRuntime(root).getRequestType(id), { checked: 2, verbatim: 2 }, { total: 6, passed: 6, failed: [] });
  }, () => {});
  assert.deepEqual([resized.status, resized.green, resized.after?.total], ["not_comparable", false, 6]);
  assert.equal(createRuntime(root).getRequestType(id).version, 1);
  assert.equal(createRuntime(root).latestReport(id)?.version, 1);

  await assert.rejects(repair(root, id, model, async () => { throw new Error("browser crashed"); }, () => {}), /browser crashed/);
  const runtime = createRuntime(root);
  assert.deepEqual([runtime.getRequestType(id).version, runtime.latestReport(id)?.version], [1, 1]);
  assert.match(readFileSync(join(root, "app/generated/testville/pages/permit-copy.tsx"), "utf8"), /"version": 1/);
});
