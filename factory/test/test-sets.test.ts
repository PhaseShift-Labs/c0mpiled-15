import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { authorTests, testSetPath } from "../src/holdout-author.ts";
import { writeFile, writeJson } from "../src/storage.ts";

const id = "testville/move-in";
const source = `sources/${id}/page.html`;
const fee = "転入届の手数料は無料です";
const deadline = "転入した日から14日以内に届け出てください";

test("the factory writes a visible test set with its evidence and a hidden set without it, both frozen", async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "sets-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const html = `<main><p>${fee}</p><p>${deadline}</p></main>`;
  writeFile(root, source, html);
  const meta = { url: "https://www.city.example.lg.jp/move.html", fetched_at: "2026-12-05T00:00:00.000Z",
    sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
  const scenarios = Array.from({ length: 8 }, (_, i) => ({
    lang: i % 2 ? "ja" : "en", class: i < 5 ? "valid" : i < 7 ? "incomplete" : "out_of_scope",
    input: `Question ${i}?`,
    expect: { outcome: i < 5 ? "valid" : i < 7 ? "needs_documents" : "out_of_scope", must_mention: i < 7 ? ["14"] : [], must_cite: i < 7 },
    evidence: i < 7 ? [{ source, quote: deadline }] : [],
  }));
  const model = { generate: async () => JSON.stringify({ scenarios }) };
  assert.equal(await authorTests(root, id, model, "visible"), 8);
  assert.equal(await authorTests(root, id, model, "hidden"), 8);
  const read = (set: "visible" | "hidden") => readFileSync(join(root, testSetPath(id, set)), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(read("visible")[0].id, "visible-1");
  assert.equal(read("visible")[0].evidence[0].quote, deadline, "visible cases show why");
  assert.equal(read("hidden")[0].id, "blind-1");
  assert.equal("evidence" in read("hidden")[0], false, "hidden cases keep only what the gate needs");
  assert.equal(statSync(join(root, testSetPath(id, "hidden"))).mode & 0o077, 0, "hidden set is private to the owner");
  await assert.rejects(authorTests(root, id, model, "visible"), /already exists/);
});
