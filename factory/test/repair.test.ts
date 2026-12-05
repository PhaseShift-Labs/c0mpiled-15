import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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

const failed = (rules_check: "matched" | "not_run"): GateReport["g2_holdouts"] => ({
  total: 4, passed: 2, failed: [
    { id: "hidden-1", class: "should_reject", reason: "Unexpected resident outcome", rules_check },
    { id: "hidden-2", class: "valid", reason: "Unexpected resident outcome", rules_check },
  ],
});

test("repair refuses unscored versions and leaves app-layer failures to the app", async (t) => {
  const root = setup(t);
  const model = { generate: async () => { throw new Error("must not compile"); } };
  await assert.rejects(repair(root, id, model, async () => {}, () => {}), /no hidden-test score/);
  saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("matched"));
  const result = await repair(root, id, model, async () => {}, () => {});
  assert.equal(result.status, "app_layer");
  assert.equal(result.green, false);
});

test("repair sends only aggregate categories, keeps a non-regressing patch and rolls back a regression", async (t) => {
  const root = setup(t);
  saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("not_run"));
  let prompt = "";
  const model = { generate: async (p: string) => { prompt = p; return JSON.stringify(bundle(2, true)); } };
  const score = (passed: number) => async () => {
    const current = createRuntime(root).getRequestType(id);
    saveGateReport(root, current, { checked: 2, verbatim: 2 }, { total: 4, passed, failed: passed < 4
      ? [{ id: "hidden-9", class: "valid", reason: "Unexpected resident outcome", rules_check: "not_run" }] : [] });
  };
  assert.doesNotMatch(prompt + failureSummary(failed("not_run")!.failed), /hidden-/);
  const kept = await repair(root, id, model, score(4), () => {});
  assert.match(prompt, /REPAIR/);
  assert.doesNotMatch(prompt, /hidden-/, "repair must never see hidden test ids");
  assert.deepEqual([kept.status, kept.to_version, kept.after?.passed, kept.green], ["kept", 2, 4, true]);
  assert.equal(createRuntime(root).getRequestType(id).version, 2);

  // A patch that scores lower is rolled back, and the city app is reassembled from the previous version.
  writeJson(root, `bundles/${id}.json`, bundle(1, false));
  saveGateReport(root, bundle(1, false), { checked: 2, verbatim: 2 }, failed("not_run"));
  const rejected = await repair(root, id, model, score(1), () => {});
  assert.deepEqual([rejected.status, rejected.green], ["rejected", false]);
  assert.equal(createRuntime(root).getRequestType(id).version, 1);
  assert.match(readFileSync(join(root, "app/generated/testville/pages/permit-copy.tsx"), "utf8"), /"version": 1/);
});
