import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkForUpdates, publishUpdate, stageUpdate } from "../src/maintain.ts";
import { createRuntime } from "../src/runtime.ts";
import { safeSnapshot } from "../src/sources.ts";
import { writeFile, writeJson } from "../src/storage.ts";
import { requestTypeSchema, type RequestType } from "../src/types.ts";

const id = "testville/move-in";
const url = "https://www.city.example.lg.jp/move.html";
const page = (days: number) => `<main><p>転入届は窓口で受け付けます</p><p>引っ越した日から${days}日以内に届け出てください</p></main>`;

function bundle(days: number, version = 1): RequestType {
  return requestTypeSchema.parse({
    id, version, effective_from: "2026-12-05", kind: "notification",
    title: { ja: "転入届", en: "Moving-in notification" },
    department: { name: { ja: "住民課", en: "Residents" }, phone: "03-0000-0000", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c1" }],
    intake: [], rules: [], documents: [], life_events: ["moving_in"],
    deadlines: [{ id: "notify", label: { ja: "転入届の期限", en: "Moving-in notification due" }, event: "moving_in", within_days: days, cite: "c2" }],
    citations: { c1: { source: `sources/${id}/page.html`, quote: "転入届は窓口で受け付けます" },
      c2: { source: `sources/${id}/page.html`, quote: `引っ越した日から${days}日以内に届け出てください` } },
  });
}

function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "maintain-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const html = safeSnapshot(page(14));
  writeFile(root, `sources/${id}/page.html`, html);
  const meta = { url, fetched_at: "2026-12-05T00:00:00.000Z", sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
  writeJson(root, `bundles/${id}.json`, bundle(14));
  writeJson(root, "bundles/testville/theme.json", {
    city: { ja: "テスト市", en: "Testville City" }, logo: "sources/testville/logo.svg",
    colors: { primary: "#1871bd", accent: "#1871bd" }, site: "https://www.city.example.lg.jp/",
    cite: { logo: "https://www.city.example.lg.jp/" }, primary_lang: "ja", name_source: { en: "official", ja: "official" },
  });
  writeFile(root, "app/COMPONENTS.md", "fixture");
  return root;
}

test("maintenance: detect a changed official page, stage a new schema beside the live one, then publish it", async (t) => {
  const root = setup(t);
  let days = 14;
  const fetcher = (async () => new Response(page(days))) as typeof fetch;

  // Unchanged page: nothing staged.
  assert.deepEqual((await checkForUpdates(root, id, fetcher)).map((r) => r.status), ["unchanged"]);
  assert.equal(existsSync(join(root, `sources/${id}/.candidate`)), false);
  await assert.rejects(stageUpdate(root, id, { generate: async () => "{}" }, () => {}), /check-updates/);
  assert.throws(() => publishUpdate(root, id), /Nothing staged/);

  // The city changes the deadline: a candidate snapshot and a readable text diff, live cache untouched.
  days = 30;
  const [check] = await checkForUpdates(root, id, fetcher);
  assert.equal(check.status, "changed");
  assert.deepEqual(check.textDiff, { added: ["引っ越した日から30日以内に届け出てください"], removed: ["引っ越した日から14日以内に届け出てください"] });
  assert.match(readFileSync(join(root, `sources/${id}/page.html`), "utf8"), /14日以内/);

  // Stage: the compiler sees the candidate sources; G1 runs against them; live keeps serving v1.
  let prompt = "";
  const staged = await stageUpdate(root, id, { generate: async (p) => { prompt = p; return JSON.stringify(bundle(30)); } }, () => {});
  assert.match(prompt, /30日以内/);
  assert.deepEqual([staged.live_version, staged.staged_version, staged.g1_citations.verbatim], [1, 2, 2]);
  assert.ok(staged.schema_diff.some((line) => /Deadline "Moving-in notification due": 14 → 30 days/.test(line.en)));
  assert.ok(staged.schema_diff.some((line) => /14日 → 30日/.test(line.ja)));
  const runtime = createRuntime(root);
  assert.equal(runtime.getRequestType(id).version, 1);
  assert.deepEqual(runtime.listRequestTypes("testville").map((b) => b.id), [id], "staged bundles are not listed as live");

  // Publish: live v2, candidate sources promoted, city app reassembled, publish recorded.
  const published = publishUpdate(root, id);
  assert.deepEqual([published.from_version, published.to_version], [1, 2]);
  assert.equal(createRuntime(root).getRequestType(id).deadlines?.[0].within_days, 30);
  assert.match(readFileSync(join(root, `sources/${id}/page.html`), "utf8"), /30日以内/);
  assert.equal(existsSync(join(root, `sources/${id}/.candidate`)), false);
  assert.match(readFileSync(join(root, "app/generated/testville/pages/move-in.tsx"), "utf8"), /"version": 2/);
  assert.ok(readdirSync(join(root, "runs")).some((d) => d.endsWith("-publish-testville-move-in")));
  assert.equal(createRuntime(root).latestReport(id)?.version, 2);
  assert.deepEqual((await checkForUpdates(root, id, fetcher)).map((r) => r.status), ["unchanged"], "the new page is now the baseline");
  assert.throws(() => publishUpdate(root, id), /Nothing staged/);
});

test("maintenance: a removed official page is reported as gone", async (t) => {
  const root = setup(t);
  const fetcher = (async () => new Response("not found", { status: 404 })) as typeof fetch;
  assert.deepEqual((await checkForUpdates(root, id, fetcher)).map((r) => r.status), ["gone"]);
});
