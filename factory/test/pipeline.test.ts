import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "../src/build.ts";
import { ensureCityApp, stopCityApp } from "../src/city-app.ts";
import { gateThenRepair } from "../src/build.ts";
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

test("the city app launcher reuses only an app whose health marker shows this city and the assembled versions", async (t) => {
  const dir = root(t);
  writeJson(dir, "bundles/testville/move-in.json", { ...bundleFor("testville/move-in"), version: 2 });
  let health: unknown = { app: "cityagent", city: "testville", procedures: ["testville/move-in@2"] };
  let status = 200;
  let redirect = false;
  const server = createServer((req, res) => {
    if (redirect) { res.writeHead(302, { Location: "http://127.0.0.1:1/" }); return res.end(); }
    if (req.url !== "/api/health") { res.writeHead(404); return res.end(); }
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(health));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const url = `http://127.0.0.1:${addr.port}`;
    assert.equal((await ensureCityApp(dir, "testville", url)).started, false, "this city with the assembled version: reuse");
    health = { app: "cityagent", city: "othertown", procedures: ["othertown/x@1"] };
    await assert.rejects(ensureCityApp(dir, "testville", url), /serving a different app/, "another city's app is never reused");
    health = { app: "cityagent", city: "testville", procedures: ["testville/move-in@1"] };
    await assert.rejects(ensureCityApp(dir, "testville", url), /older procedure versions/);
    status = 404;
    await assert.rejects(ensureCityApp(dir, "testville", url), /readiness marker/);
    status = 200;
    redirect = true;
    await assert.rejects(ensureCityApp(dir, "testville", url), /different app/, "redirects are refused");
    await assert.rejects(ensureCityApp(dir, "testville", "https://example.com:443"), /127\.0\.0\.1/);
    await assert.rejects(ensureCityApp(dir, "nothing-built", url), /Nothing assembled/);
  } finally {
    server.close();
  }
});

test("stopCityApp stops only the dev server it recorded, never an unrelated process", async (t) => {
  const dir = root(t);
  const { spawn } = await import("node:child_process");
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // A stand-in for the recorded dev server: same command shape, its own process group.
  const ours = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)", "run dev", "--port 4999"], { detached: true, stdio: "ignore" });
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: "ignore" });
  t.after(() => { for (const p of [ours, other]) try { process.kill(-p.pid!, "SIGKILL"); } catch { /* gone */ } });
  const record = (pid: number) => writeJson(dir, "runs/city-app-testville.json", { city: "testville", port: "4999", pid, command: "npm run dev -- --port 4999", started: "now" });
  record(other.pid!);
  assert.equal(stopCityApp(dir, "testville"), false, "a pid running something else is left alone");
  assert.ok(alive(other.pid!));
  record(ours.pid!);
  assert.equal(stopCityApp(dir, "testville"), true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(alive(ours.pid!), false);
});

test("gates run in parallel but repairs run one at a time, after every gate", async () => {
  const log: string[] = [];
  let repairing = 0;
  let maxRepairing = 0;
  let gatesDuringRepair = 0;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await gateThenRepair(["a", "b", "c", "d"], {
    gate: async (id) => { if (repairing) gatesDuringRepair++; log.push(`gate ${id}`); await wait(20); },
    repair: async (id) => {
      repairing++; maxRepairing = Math.max(maxRepairing, repairing);
      log.push(`repair ${id}`); await wait(15); repairing--;
    },
  });
  assert.equal(maxRepairing, 1);
  assert.equal(gatesDuringRepair, 0);
  assert.ok(log.findIndex((l) => l.startsWith("repair")) > log.findLastIndex((l) => l.startsWith("gate")));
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

test("a failed schema step fixes itself with a hint and a lesson; a skipped procedure never blocks the city's app", async (t) => {
  const dir = root(t);
  writeJson(dir, "bundles/testville/theme.json", { city: { en: "Testville City", ja: "テスト市" }, colors: { primary: "#1871bd", accent: "#1871bd" },
    site: "https://www.city.example.lg.jp/", primary_lang: "ja", name_source: { en: "official", ja: "official" } });
  writeFile(dir, "app/COMPONENTS.md", "fixture");
  const procedures = ["good", "flaky", "advice"].map((p) => ({ proc: p, url: `https://www.city.example.lg.jp/${p}.html` }));
  for (const { proc } of procedures) {
    const id = `testville/${proc}`;
    cache(dir, id);
    writeFile(dir, `tests/${id}.jsonl`, "{}\n");
    writeFile(dir, `holdouts/${id}.jsonl`, "{}\n");
  }
  const compiler = (): CompilerModel => ({
    generate: async () => { throw new Error("unused"); },
    generateJson: async (prompt) => {
      const id = prompt.match(/procedure (testville\/\w+)/)![1];
      // "flaky" only succeeds once the fixer's hint is in the prompt; "advice" never compiles.
      if (id.endsWith("/flaky") && !prompt.includes("Fix: Cite full clauses")) return "{}";
      if (id.endsWith("/advice")) return "{}";
      return JSON.stringify(bundleFor(id));
    },
  });
  const fixer = (): CompilerModel => ({
    generate: async (prompt) => prompt.includes("testville/advice")
      ? '{"action":"skip","reason":"This page is advice, not a procedure.","suggestion":"Link the official form page."}'
      : '{"action":"retry","hint":"Cite full clauses from the page for every field."}',
  });
  const never = () => ({ generate: async () => { throw new Error("tests are kept"); } });
  const steps = await build(dir, "testville", procedures, { compiler, author: never, fixer, runGates: false, log: () => {} });
  const compileOf = (p: string) => steps.find((s) => s.id === `testville/${p}` && s.stage === "compile + G1")!;
  assert.equal(compileOf("good").ok, true);
  assert.equal(compileOf("flaky").ok, true, "the hint fixed it");
  assert.match(compileOf("flaky").detail, /auto-fixed after 1 retry/);
  assert.equal(compileOf("advice").ok, false);
  assert.match(compileOf("advice").detail, /Skipped: This page is advice.*could improve with: Link the official form page/);
  assert.ok(steps.some((s) => s.stage === "assemble city app" && s.ok), "the city's app is built from what succeeded");
  // The app grew as procedures passed: one "added to app" event per built procedure.
  const { readdirSync, readFileSync } = await import("node:fs");
  const runDir = readdirSync(join(dir, "runs")).find((d) => d.endsWith("-build-testville"))!;
  const added = readFileSync(join(dir, "runs", runDir, "events.jsonl"), "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l)).filter((e) => e.stage === "added to app").map((e) => e.id).sort();
  assert.deepEqual(added, ["testville/flaky", "testville/good"]);
  const { lessonsFor } = await import("../src/fixer.ts");
  assert.deepEqual(lessonsFor(dir, "compile + G1"), ["Cite full clauses from the page for every field."], "the factory learned it");
});
