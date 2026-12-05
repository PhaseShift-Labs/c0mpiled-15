import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { assemble } from "../src/assemble.ts";
import { build } from "../src/build.ts";
import { compile } from "../src/compile.ts";
import { fillPdf, fillableFields } from "../src/forms.ts";
import { verifyCitations } from "../src/g1.ts";
import { authorHoldouts } from "../src/holdout-author.ts";
import { parseCondition, validateRules } from "../src/rules.ts";
import { checkBundle, createRuntime } from "../src/runtime.ts";
import { cachedSources, discover } from "../src/sources.ts";
import { repoRoot, writeFile } from "../src/storage.ts";
import { requestTypeSchema } from "../src/types.ts";
import type { RequestType } from "../src/types.ts";

const id = "shibuya/juminhyo-copy";
const pagePath = `sources/${id}/page.html`;
const pdfPath = `sources/${id}/form.pdf`;
const url = "https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html";
const copy = { ja: "住民票の写し", en: "Residence certificate copy" };
const proxy = { ja: "本人自筆・署名済みの委任状", en: "Power of attorney signed by the resident" };
const pattern: RequestType = {
  id, version: 1, effective_from: "2026-12-05",
  kind: "certificate", title: copy,
  department: { name: { ja: "住民戸籍課住民登録係", en: "Resident Registration" }, phone: "03-3463-1696", cite: "department" },
  channels: [{ id: "window", fee_jpy: 300, online: false, cite: "fee" }],
  intake: [
    { key: "requester_relation", type: "enum", options: ["self", "proxy"], label: copy, required: true, cite: "proxy" },
    { key: "subject_name", type: "text", label: { ja: "氏名", en: "Name" }, required: false, cite: "form" },
  ],
  documents: [{ key: "power_of_attorney", label: proxy, cite: "proxy" }],
  rules: [{ id: "R1", when: "requester_relation == 'proxy'", require: ["power_of_attorney"], explain: proxy, severity: "blocking", cite: "proxy" }],
  form: { pdf: pdfPath, fields: { "氏名": "subject_name" } },
  citations: {
    department: { source: pagePath, quote: "住民戸籍課住民登録係" },
    fee: { source: pagePath, quote: "住民票の写し 1通300円" },
    proxy: { source: pagePath, quote: proxy.ja },
    form: { source: pagePath, quote: "住民票関係請求書（窓口用）" },
  },
};

function scratch(t: { after: (fn: () => void) => void }): string {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "city-factory-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

async function mockFetcher() {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  doc.getForm().createTextField("氏名").addToPage(page);
  const pdf = await doc.save();
  const home = "https://www.city.shibuya.tokyo.jp";
  const html = `<main><p>住民戸籍課住民登録係</p>
    <p><strong>住民票の写し</strong>　１通３００円</p>
    <p>本人自筆・署名済みの<a>委任状</a></p>
    <a href="/forms/window.pdf">住民票関係請求書（窓口用）</a>
    <a href="/forms/sample.pdf">住民票関係請求書の記載例</a>
    <script>window.config={notEvidence:true}</script></main>`;
  const mock = (async (input: URL) => {
    switch (input.href) {
      case url: return new Response(html);
      case `${home}/forms/window.pdf`: return new Response(new Uint8Array(pdf));
      case `${home}/`: return new Response(`<html lang="ja"><link rel="stylesheet" href="/_nuxt/entry.demo.css">
        <footer><img src="/logo_symbol.svg" alt="渋谷区ロゴ"><p class="copyright">Shibuya City Office</p></footer>`);
      case `${home}/logo_symbol.svg`: return new Response("<svg />");
      case `${home}/_nuxt/entry.demo.css`: return new Response(":root{--vc-clr-primary:#000}.u-rich-editor-contents a{color:#4d65cb}");
      default: throw new Error(`Unplanned fetch ${input.href}`);
    }
  }) as typeof fetch;
  return mock;
}

async function mockDiscovery(root: string) {
  return discover(root, id, url, await mockFetcher());
}

test("G1 normalizes width and whitespace, but fails dangling or weak citations", async (t) => {
  const root = scratch(t);
  const { files, theme } = await mockDiscovery(root);
  assert.deepEqual(Object.keys(files), ["page.html", "form.pdf"]);
  // Black isn't a brand colour; the saturated link colour is.
  assert.ok(theme);
  assert.deepEqual(theme.colors, { primary: "#4d65cb", accent: "#4d65cb" });
  assert.deepEqual([theme.city, theme.name_source, theme.primary_lang],
    [{ ja: "渋谷区", en: "Shibuya City" }, { en: "official", ja: "official" }, "ja"]);
  assert.doesNotMatch(readFileSync(join(root, pagePath), "utf8"), /window.config/);
  const sources = await cachedSources(root, id);
  assert.deepEqual(verifyCitations(pattern, sources), { checked: 4, verbatim: 4, errors: [] });
  const broken = structuredClone(pattern);
  broken.citations.fee.quote = "住民票の写し 1通999円";
  broken.citations.proxy.quote = "委任状";
  delete broken.citations.department;
  const failure = verifyCitations(broken, sources);
  assert.equal(failure.checked, 4);
  assert.equal(failure.verbatim, 1);
  assert.equal(failure.errors.length, 3);
  writeFile(root, pagePath, "<main>changed</main>");
  await assert.rejects(cachedSources(root, id), /hash mismatch/);
});

test("discovery distinguishes blank workbooks from citeable reference PDFs", async (t) => {
  const root = scratch(t);
  const id = "example/road-occupancy";
  const site = "https://example.gov";
  const reference = await PDFDocument.create();
  reference.addPage().drawText("Published schedule");
  const bytes = await reference.save();
  const fetcher = (async (input: URL) => {
    if (input.pathname === "/road") return new Response(`<main>Permit instructions
      <a href="/permit.xlsx">道路占用許可申請書</a>
      <a href="/signs.pdf">申請書の作成要領</a></main>`);
    if (input.pathname === "/permit.xlsx") return new Response(Uint8Array.of(0x50, 0x4b, 0x03, 0x04));
    if (input.pathname === "/signs.pdf") return new Response(new Uint8Array(bytes));
    throw new Error("Unexpected source fetch");
  }) as typeof fetch;
  const { files } = await discover(root, id, `${site}/road`, fetcher, [`${site}/signs.pdf`]);
  assert.deepEqual(Object.keys(files), ["page.html", "form.xlsx", "reference-1.pdf"]);
  const sources = await cachedSources(root, id);
  assert.equal(sources.has(`sources/${id}/form.xlsx`), false);
  assert.match(sources.get(`sources/${id}/reference-1.pdf`)!, /Published schedule/);
});

test("compile retries a failed G1 and supplies the bundle to runtime, PDF and assembler", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-05T07:40:00Z") });
  const root = scratch(t);
  await mockDiscovery(root);
  const invalid = structuredClone(pattern);
  invalid.citations.fee.quote = "住民票の写し 1通999円";
  let calls = 0;
  const model = { generate: async (prompt: string) => {
    calls++;
    assert.match(prompt, /住民票の写し 1通300円/);
    if (calls === 1) return JSON.stringify(invalid);
    assert.match(prompt, /Previous response failed checks/);
    return JSON.stringify(pattern);
  } };
  const result = await compile(root, id, model);
  assert.equal(calls, 2);
  assert.equal(result.verbatim, 4);
  const runtime = createRuntime(root);
  assert.deepEqual(runtime.listRequestTypes("shibuya"), [result.bundle]);
  const runs = readdirSync(join(root, "runs"))
    .map((dir) => JSON.parse(readFileSync(join(root, "runs", dir, "report.json"), "utf8")).run);
  assert.equal(runs.length, 2);
  assert.notEqual(runs[0], runs[1], "attempt timestamps must differ even with a frozen clock");
  assert.equal(runtime.latestReport(id)?.g1_citations.verbatim, 4);
  const finding = runtime.check(id, { requester_relation: "proxy" });
  assert.equal(finding.outcome, "needs_documents");
  assert.deepEqual(finding.missing, ["power_of_attorney"]);
  assert.equal(finding.findings[0].cite, "proxy");
  assert.equal(runtime.check(id, { requester_relation: "proxy", power_of_attorney: true }).outcome, "valid");
  assert.equal(runtime.check(id, { requester_relation: "wrong" }).outcome, "incomplete");
  const filled = await runtime.fillForm(id, { subject_name: "Example Resident" });
  assert.equal((await PDFDocument.load(filled)).getForm().getTextField("氏名").getText(), "Example Resident");
  assert.throws(() => assemble(root, "shibuya"), /contract missing/);
  writeFile(root, "app/COMPONENTS.md", "Fixture app contract");
  assert.deepEqual(assemble(root, "shibuya"),
    { pages: 1, registry: "app/generated/shibuya/registry.ts", city: "app/generated/shibuya/city.json" });
  const cityApp = JSON.parse(readFileSync(join(root, "app/generated/shibuya/city.json"), "utf8"));
  assert.deepEqual([cityApp.name.en, cityApp.primary_lang, cityApp.logo], ["Shibuya City", "ja", "/generated/shibuya/logo.svg"]);
  assert.ok(existsSync(join(root, "app/public/generated/shibuya/logo.svg")));
  assert.match(readFileSync(join(root, "app/generated/shibuya/registry.ts"), "utf8"), /satisfies CityRegistry/);
  assert.match(readFileSync(join(root, "app/generated/shibuya/pages/juminhyo-copy.tsx"), "utf8"), /<ResidentApplication/);
});

test("failed compile never writes a bundle; invalid conditions are not evaluated", async (t) => {
  const root = scratch(t);
  await mockDiscovery(root);
  await assert.rejects(compile(root, id, { generate: async () => "{}" }));
  assert.equal(existsSync(join(root, `bundles/${id}.json`)), false);
  assert.throws(() => parseCondition("requester_relation == 'proxy' &&"), /Unsupported rule/);
  assert.equal(parseCondition("requester_relation != 'self'").match({}), false);
  assert.equal(parseCondition("channel == 'window' && count == 2 || urgent == true").match({ urgent: true }), true);
  const advisory = structuredClone(pattern);
  advisory.rules[0].severity = "advisory";
  const result = checkBundle(advisory, { requester_relation: "proxy" });
  assert.equal(result.outcome, "valid");
  assert.equal(result.findings.length, 1);
});

test("unstated or variable fees are null rather than an invented zero", () => {
  const channel = { ...pattern.channels[0], fee_jpy: null };
  assert.equal(requestTypeSchema.parse({ ...pattern, channels: [channel] }).channels[0].fee_jpy, null);
  assert.equal(requestTypeSchema.safeParse({ ...pattern, channels: [{ ...channel, fee_jpy: undefined }] }).success, false);
  assert.equal(requestTypeSchema.safeParse({ ...pattern, channels: [{ ...channel, fee_jpy: -1 }] }).success, false);
});

test("bilingual enum display labels preserve canonical values and match them exactly", () => {
  const bundle = structuredClone(pattern);
  const field = bundle.intake[0];
  validateRules(bundle); // Previously compiled bundles may omit the display map.
  const labels = { self: { en: "Myself", ja: "本人" }, proxy: { en: "Proxy", ja: "代理人" } };
  field.option_labels = labels;
  const localized = requestTypeSchema.parse(bundle);
  validateRules(localized);
  assert.deepEqual(localized.intake[0].option_labels, labels);
  assert.equal(checkBundle(localized, { requester_relation: "proxy" }).outcome, "needs_documents");
  assert.equal(checkBundle(localized, { requester_relation: "代理人" }).outcome, "incomplete");
  field.option_labels = { self: labels.self };
  assert.throws(() => validateRules(bundle), /match enum options exactly/);
  field.option_labels = { self: labels.self, agent: labels.proxy };
  assert.throws(() => validateRules(bundle), /match enum options exactly/);
  field.option_labels = { ...labels, proxy: { ...labels.proxy, ja: " " } };
  assert.equal(requestTypeSchema.safeParse(bundle).success, false);
  field.option_labels = labels;
  bundle.intake[1].option_labels = labels;
  assert.throws(() => validateRules(bundle), /match enum options exactly/);
});

test("rule literals must be values the same typed field accepts at runtime", () => {
  const bundle = structuredClone(pattern);
  bundle.intake.push(
    { key: "is_resident", type: "boolean", label: copy, required: false, cite: "proxy" },
    { key: "filing_date", type: "date", label: copy, required: false, cite: "proxy" },
    { key: "copy_count", type: "number", label: copy, required: false, cite: "fee" },
  );
  const rule = bundle.rules[0];
  for (const condition of [
    "requester_relation != 'agent'", "is_resident == 'true'", "filing_date == '2026-02-30'", "copy_count == '2'",
  ]) {
    rule.when = condition;
    assert.throws(() => validateRules(bundle), /Comparison value is not allowed/);
  }
  rule.when = "is_resident == true && filing_date == '2026-02-28' && copy_count == 2";
  validateRules(bundle);
  assert.equal(checkBundle(bundle, {
    requester_relation: "proxy", is_resident: true, filing_date: "2026-02-28", copy_count: 2,
  }).outcome, "needs_documents");
  assert.equal(checkBundle(bundle, {
    requester_relation: "proxy", is_resident: "true", filing_date: "2026-02-28", copy_count: 2,
  }).outcome, "incomplete");
});

test("cited permit scope takes priority over missing facts and documents", () => {
  const permit = structuredClone(pattern);
  permit.kind = "permit";
  assert.throws(() => validateRules(permit), /Permit needs a cited scope rule/);
  permit.intake.push({
    key: "changes_structure_or_use", type: "boolean", required: false,
    label: { en: "Changes structure or use", ja: "構造または用途の変更" }, cite: "scope",
  });
  const scope: RequestType["rules"][number] = {
    id: "scope", when: "changes_structure_or_use == true", require: [], severity: "blocking",
    outcome: "out_of_scope", cite: "scope",
    explain: { en: "Use a different permit for structural work.", ja: "構造変更には別の許可が必要です。" },
  };
  permit.citations.scope = { source: pagePath, quote: "対象条件について" };
  permit.rules.push(scope);
  assert.throws(() => validateRules(permit), /required intake/);
  permit.intake.at(-1)!.required = true;
  validateRules(permit);
  assert.deepEqual(checkBundle(permit, { changes_structure_or_use: true }), {
    outcome: "out_of_scope", missing: [],
    findings: [{ rule: "scope", cite: "scope", severity: "blocking", explain: scope.explain, missing: [] }],
  });
  assert.equal(checkBundle(permit, { requester_relation: "self" }).outcome, "incomplete");
  assert.equal(checkBundle(permit, { changes_structure_or_use: false, requester_relation: "proxy" }).outcome, "needs_documents");
  assert.equal(checkBundle(permit, { changes_structure_or_use: false, requester_relation: "self" }).outcome, "valid");
  scope.require = ["power_of_attorney"];
  assert.throws(() => validateRules(permit), /request no documents/);
});

test("private author sees only sources, retries unsupported evidence, and freezes its suite", async (t) => {
  const root = scratch(t);
  await mockDiscovery(root);
  const marker = "COMPILED_RESULT_MUST_STAY_OUT_OF_AUTHOR";
  writeFile(root, `bundles/${id}.json`, marker);
  const cases = [
    ["en", "valid", "valid", "How much does the counter copy cost?", "300"],
    ["ja", "valid", "valid", "窓口で写しを取るといくらですか？", "300"],
    ["en", "incomplete", "needs_documents", "I'm a proxy and have no written authorization. What is missing?", "authorization"],
    ["ja", "should_reject", "needs_documents", "代理人ですが委任状なしで窓口に行けますか？", "委任状"],
    ["en", "out_of_scope", "out_of_scope", "Can I renew a passport here?", ""],
    ["ja", "out_of_scope", "out_of_scope", "工事の道路占用許可はどこで取れますか？", ""],
    ["ja", "valid", "valid", "担当窓口の名前を教えてください。", "住民戸籍課"],
    ["en", "valid", "valid", "Is there a blank request form I can use?", "form"],
  ].map(([lang, kind, outcome, input, term], index) => ({
    lang, class: kind, input,
    expect: { outcome, must_mention: term ? [term] : [], must_cite: !!term },
    evidence: term ? [{ source: pagePath, quote: [
      "住民票の写し 1通300円", "住民票の写し 1通300円", proxy.ja, proxy.ja, "", "", "住民戸籍課住民登録係", "住民票関係請求書（窓口用）",
    ][index] }] : [],
  }));
  let calls = 0;
  const model = { generate: async (prompt: string) => {
    assert.doesNotMatch(prompt, new RegExp(marker));
    assert.match(prompt, /住民票の写し 1通300円/);
    calls++;
    if (calls === 1) {
      const unsupported = structuredClone(cases);
      unsupported[0].evidence[0].quote = "住民票の写し 1通999円";
      return JSON.stringify({ scenarios: unsupported });
    }
    assert.match(prompt, /evidence quote is not a contiguous verbatim span/);
    assert.doesNotMatch(prompt, /1通999円/);
    return JSON.stringify({ scenarios: cases });
  } };
  assert.equal(await authorHoldouts(root, id, model), 8);
  await assert.rejects(authorHoldouts(root, id, model), /already exists/);
  assert.equal(calls, 2);
});

test("private author reports a safe reason after both drafts fail", async (t) => {
  const root = scratch(t);
  await mockDiscovery(root);
  const marker = "PRIVATE_DRAFT_MUST_NOT_BE_LOGGED";
  await assert.rejects(authorHoldouts(root, id, { generate: async () => marker }), (error: Error) => {
    assert.match(error.message, /did not match the eight-case JSON schema/);
    assert.doesNotMatch(error.message, new RegExp(marker));
    return true;
  });
});

test("live Shibuya discovery, fixture compiler response, and CJK fill of the official PDF", {
  skip: !process.env.FACTORY_TEST_LIVE || !process.env.FACTORY_PDF_FONT,
}, async (t) => {
  const root = scratch(t);
  const { files, theme } = await discover(root, id, url);
  assert.deepEqual(Object.keys(files), ["page.html", "form.pdf"]);
  assert.equal(theme?.city.ja, "渋谷区");
  const result = await compile(root, id, { generate: async () => JSON.stringify(pattern) });
  assert.equal(result.verbatim, result.checked);
  const filled = await createRuntime(root).fillForm(id, { subject_name: "山田花子" });
  const { text } = await extractText(await getDocumentProxy(filled), { mergePages: true });
  assert.match(text, /山田花子/);
});

test("both official child allowance PDFs accept CJK claimant prefill", {
  skip: !process.env.FACTORY_PDF_FONT,
}, async () => {
  const font = readFileSync(process.env.FACTORY_PDF_FONT!);
  for (const city of ["shibuya", "shinjuku"]) {
    const id = `${city}/child-allowance`;
    const official = `sources/${id}/form.pdf`;
    assert.deepEqual(await fillableFields(repoRoot, official), ["請求者氏名", "請求者住所"]);
    const filled = await fillPdf(repoRoot, {
      ...pattern, id, kind: "benefit",
      channels: [{ id: "window", fee_jpy: null, online: false, cite: "window" }],
      form: { pdf: official, fields: { 請求者氏名: "name", 請求者住所: "address" } },
    }, { name: "山田花子", address: "一丁目一番地" }, font);
    const { text } = await extractText(await getDocumentProxy(filled), { mergePages: true });
    assert.match(text, /山田花子/);
    assert.match(text, /一丁目一番地/);
  }
});

test("one build command runs discover, blind authoring before compile, G1 and assembly for a city", async (t) => {
  const root = scratch(t);
  writeFile(root, "app/COMPONENTS.md", "Fixture app contract");
  const order: string[] = [];
  const evidence = { source: pagePath, quote: "住民票の写し 1通300円" };
  const scenarios = Array.from({ length: 8 }, (_, index) => ({
    lang: index % 2 ? "ja" : "en", class: index < 6 ? "valid" : "out_of_scope",
    input: index < 6 ? `Fee question ${index}?` : `Passport question ${index}?`,
    expect: { outcome: index < 6 ? "valid" : "out_of_scope", must_mention: index < 6 ? ["300"] : [], must_cite: index < 6 },
    evidence: index < 6 ? [evidence] : [],
  }));
  const steps = await build(root, "shibuya", [{ proc: "juminhyo-copy", url }], {
    fetcher: await mockFetcher(), runGates: false, log: () => {},
    author: () => ({ generate: async (prompt: string) => {
      order.push("author");
      assert.doesNotMatch(prompt, /"rules"|"intake"/, "the test author never sees a compiled schema");
      assert.match(prompt, /住民票の写し 1通300円/);
      return JSON.stringify({ scenarios });
    } }),
    compiler: () => ({ generate: async () => { order.push("compile"); return JSON.stringify(pattern); } }),
  });
  const failed = steps.filter((step) => !step.ok).map((step) => `${step.stage}: ${step.detail}`);
  // The author may reject a too-thin fixture suite; that must surface as a failed step, never stop compiling.
  assert.deepEqual(order.filter((s) => s === "compile").length, 1);
  assert.ok(order.includes("author"), "tests are written in the same run");
  assert.ok(steps.some((step) => step.stage === "compile + G1" && step.ok), failed.join("; "));
  assert.ok(steps.some((step) => step.stage === "assemble city app" && step.ok), failed.join("; "));
  assert.ok(existsSync(join(root, "app/generated/shibuya/city.json")));
  assert.ok(steps.some((step) => step.stage === "gate" && !step.ok && /not scored/.test(step.detail)),
    "an ungated build must not end green");
  assert.ok(readdirSync(join(root, "runs")).some((dir) => dir.endsWith("-build-shibuya")));
});
