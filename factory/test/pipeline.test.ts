import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "../src/build.ts";
import { ensureCityApp } from "../src/city-app.ts";
import { compile } from "../src/compile.ts";
import { authorTests } from "../src/holdout-author.ts";
import type { CompilerModel } from "../src/model.ts";
import { writeFile, writeJson } from "../src/storage.ts";

const quote = "転入した日から14日以内に届け出てください";
const fee = "転入届の手数料は無料です";

function root(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "pipeline-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function cache(dir: string, id: string) {
  const html = `<main><p>${quote}</p><p>${fee}</p></main>`;
  writeFile(dir, `sources/${id}/page.html`, html);
  const meta = { url: "https://www.city.example.lg.jp/move.html", fetched_at: "2026-12-05T00:00:00.000Z",
    sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(dir, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
}

function bundleFor(id: string) {
  const source = `sources/${id}/page.html`;
  return {
    id, version: 1, effective_from: "2026-12-05", kind: "notification",
    title: { ja: "転入届", en: "Moving-in notification" },
    department: { name: { ja: "窓口", en: "Counter" }, phone: "03-0000-0000", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c2" }],
    intake: [], rules: [], documents: [],
    citations: { c1: { source, quote }, c2: { source, quote: fee } },
  };
}

test("compile and the test author use forced structured output when the model offers it", async (t) => {
  const dir = root(t);
  const id = "testville/move-in";
  cache(dir, id);
  const schemas: string[] = [];
  const compiler: CompilerModel = {
    generate: async () => { throw new Error("free text must not be used"); },
    generateJson: async (_prompt, name, schema) => {
      schemas.push(name);
      assert.equal(schema.type, "object");
      assert.equal("$schema" in schema, false, "tool schemas carry no $schema marker");
      return JSON.stringify(bundleFor(id));
    },
  };
  const { verbatim, checked } = await compile(dir, id, compiler);
  assert.deepEqual([verbatim, checked], [2, 2]);
  assert.deepEqual(schemas, ["procedure_schema"]);

  // The author gets three drafts: two bad ones, then a valid suite.
  const scenarios = Array.from({ length: 8 }, (_, i) => ({
    lang: i % 2 ? "ja" : "en", class: i < 5 ? "valid" : i < 7 ? "incomplete" : "out_of_scope", input: `Question ${i}?`,
    expect: { outcome: i < 5 ? "valid" : i < 7 ? "needs_documents" : "out_of_scope", must_mention: i < 7 ? ["14"] : [], must_cite: i < 7 },
    evidence: i < 7 ? [{ source: `sources/${id}/page.html`, quote }] : [],
  }));
  let calls = 0;
  const author: CompilerModel = {
    generate: async () => { throw new Error("free text must not be used"); },
    generateJson: async (_prompt, name) => {
      assert.equal(name, "test_suite");
      calls++;
      return calls < 3 ? JSON.stringify({ scenarios: scenarios.slice(0, 3) }) : JSON.stringify({ scenarios });
    },
  };
  assert.equal(await authorTests(dir, id, author, "visible"), 8);
  assert.equal(calls, 3);
});

test("the city app launcher reuses an app that is already answering", async () => {
  const server = createServer((_req, res) => res.end("ok"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const app = await ensureCityApp(process.cwd(), "testville", `http://127.0.0.1:${addr.port}`);
    assert.equal(app.started, false);
    await assert.rejects(ensureCityApp(process.cwd(), "testville", "https://example.com:443"), /127\.0\.0\.1/);
  } finally {
    server.close();
  }
});

test("build compiles procedures in parallel up to the concurrency limit", async (t) => {
  const dir = root(t);
  const procedures = Array.from({ length: 6 }, (_, i) => ({ proc: `p${i}`, url: `https://www.city.example.lg.jp/p${i}.html` }));
  for (const { proc } of procedures) {
    const id = `testville/${proc}`;
    cache(dir, id);
    // Frozen test sets already exist, so build keeps them and only compiles.
    writeFile(dir, `tests/${id}.jsonl`, "{}\n");
    writeFile(dir, `holdouts/${id}.jsonl`, "{}\n");
  }
  let active = 0;
  let peak = 0;
  const compiler = (): CompilerModel => ({
    generate: async () => { throw new Error("unused"); },
    generateJson: async (prompt) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 60));
      active--;
      const id = prompt.match(/procedure (testville\/p\d+)/)![1];
      return JSON.stringify(bundleFor(id));
    },
  });
  const never = () => ({ generate: async () => { throw new Error("tests are kept"); } });
  const steps = await build(dir, "testville", procedures, { compiler, author: never, runGates: false, log: () => {}, concurrency: 3 });
  assert.equal(peak, 3, "three procedures compile at once, never more");
  assert.equal(steps.filter((s) => s.stage === "compile + G1" && s.ok).length, 6);
});

test("by default tests and schema start together; --tests-first freezes the tests before any bundle exists", async (t) => {
  const dir = root(t);
  const id = "testville/move-in";
  cache(dir, id);
  const scenarios = Array.from({ length: 8 }, (_, i) => ({
    lang: i % 2 ? "ja" : "en", class: i < 5 ? "valid" : i < 7 ? "incomplete" : "out_of_scope", input: `Question ${i}?`,
    expect: { outcome: i < 5 ? "valid" : i < 7 ? "needs_documents" : "out_of_scope", must_mention: i < 7 ? ["14"] : [], must_cite: i < 7 },
    evidence: i < 7 ? [{ source: `sources/${id}/page.html`, quote }] : [],
  }));
  const timeline: string[] = [];
  const author = (): CompilerModel => ({
    generate: async () => { throw new Error("unused"); },
    generateJson: async () => {
      timeline.push("author:start");
      await new Promise((resolve) => setTimeout(resolve, 80));
      timeline.push("author:end");
      return JSON.stringify({ scenarios });
    },
  });
  const compiler = (): CompilerModel => ({
    generate: async () => { throw new Error("unused"); },
    generateJson: async () => {
      timeline.push("compile:start");
      return JSON.stringify(bundleFor(id));
    },
  });
  const procedures = [{ proc: "move-in", url: "https://www.city.example.lg.jp/move.html" }];
  await build(dir, "testville", procedures, { compiler, author, runGates: false, log: () => {} });
  assert.ok(timeline.indexOf("compile:start") < timeline.indexOf("author:end"), `overlapped: ${timeline.join(", ")}`);

  // Strict order: a fresh root, tests first, and no bundle exists while they are written.
  const strict = root(t);
  cache(strict, id);
  timeline.length = 0;
  const checkingAuthor = (): CompilerModel => ({
    generate: async () => { throw new Error("unused"); },
    generateJson: async (prompt) => {
      assert.equal(existsSync(join(strict, `bundles/${id}.json`)), false, "tests are authored before any bundle exists");
      assert.doesNotMatch(prompt, /"rules"|"intake"/, "the test author never sees a compiled schema");
      timeline.push("author:end");
      return JSON.stringify({ scenarios });
    },
  });
  await build(strict, "testville", procedures, { compiler, author: checkingAuthor, runGates: false, log: () => {}, testsFirst: true });
  assert.ok(timeline.lastIndexOf("author:end") < timeline.indexOf("compile:start"), `strict: ${timeline.join(", ")}`);
});
