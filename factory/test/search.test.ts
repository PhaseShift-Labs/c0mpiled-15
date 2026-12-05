import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyCitations } from "../src/g1.ts";
import { createRuntime } from "../src/runtime.ts";
import { cachedSources } from "../src/sources.ts";
import { writeFile, writeJson } from "../src/storage.ts";
import type { RequestType } from "../src/types.ts";

test("search returns verbatim lines from the official page that pass G1 when cited", async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "search-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const id = "testville/child-allowance";
  const html = "<main><h2>支給日</h2><p>児童手当の支給日は偶数月の15日です。</p><p>受付時間は平日9時から17時までです。</p><p>Monthly amount: 15,000 yen for children under 3.</p></main>";
  writeFile(root, `sources/${id}/page.html`, html);
  const meta = { url: "https://www.city.testville.lg.jp/jido.html", fetched_at: "2026-12-05T00:00:00.000Z", sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
  const runtime = createRuntime(root);
  const [top] = await runtime.searchSources(id, "支給日");
  assert.equal(top.quote, "児童手当の支給日は偶数月の15日です。");
  assert.match((await runtime.searchSources(id, "monthly amount"))[0].quote, /15,000 yen/);
  assert.deepEqual(await runtime.searchSources(id, "passport"), []);
  const bundle = { department: { cite: "c1" }, channels: [], intake: [], documents: [], rules: [],
    citations: { c1: { source: top.source, quote: top.quote } } } as unknown as RequestType;
  assert.deepEqual(verifyCitations(bundle, await cachedSources(root, id)).errors, [], "a returned passage is a valid citation");
});
