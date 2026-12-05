import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build, type BuildEvent } from "../src/build.ts";
import { catalog } from "../src/catalog.ts";

test("catalog lists official procedure pages from a city index, ignoring navigation and other sites", async () => {
  const html = `<header><a href="/kurashi/nav.html">Navigation link</a></header>
    <main>
      <a href="/kurashi/jumin/ido/t_tennyu.html">転入届</a>
      <a href="/kurashi/gaikokujin/jumin/f_t_tennyu.html#top">転入届（外国人住民）</a>
      <a href="/kurashi/jumin/ido/t_tennyu.html">転入届</a>
      <a href="/kurashi/">住民票・戸籍</a>
      <a href="https://example.com/x.html">External</a>
      <a href="/other/t_tennyu.html">別の転入ページ</a>
    </main><footer><a href="/sitemap.html">Sitemap</a></footer>`;
  const fetcher = (async () => new Response(html)) as typeof fetch;
  const list = await catalog("https://www.city.shibuya.tokyo.jp/contents/case/hikkoshi.html", fetcher);
  assert.deepEqual(list.map((e) => [e.proc, e.title]), [
    ["t-tennyu", "転入届"], ["f-t-tennyu", "転入届（外国人住民）"], ["t-tennyu-2", "別の転入ページ"]]);
  assert.equal(list[1].url, "https://www.city.shibuya.tokyo.jp/kurashi/gaikokujin/jumin/f_t_tennyu.html");
  await assert.rejects(catalog("https://example.com/index.html", fetcher), /official/);
  const boston = (async () => new Response(`<main><a href="/permitting/permits/short-form-permit">Short Form Permit</a>
    <a href="/departments">Departments</a><a href="/permitting/">Permitting</a><a href="/files/form.pdf">Form PDF</a></main>`)) as typeof fetch;
  assert.deepEqual((await catalog("https://www.boston.gov/pay-and-apply", boston)).map((e) => e.proc), ["short-form-permit"]);
});

test("catalog drops site-wide navigation repeated on the home page and lists procedure-like pages first", async () => {
  const nav = `<div class="top"><a href="/sitemap.html">サイトマップ</a><a href="/foreign/index.html">Foreign Language</a></div>`;
  const pages: Record<string, string> = {
    "https://www.city.sendai.jp/": `${nav}<a href="/kurashi/index.html">くらし</a>`,
    "https://www.city.sendai.jp/kurashi/index.html": `${nav}<div>
      <a href="/kurashi/news/gomi.html">年末年始のごみ収集</a>
      <a href="/kurashi/shimin/tennyu.html">転入届の手続き</a></div>`,
  };
  const fetcher = (async (input: URL) => new Response(pages[input.href] ?? "", { status: pages[input.href] ? 200 : 404 })) as typeof fetch;
  const list = await catalog("https://www.city.sendai.jp/kurashi/index.html", fetcher);
  assert.deepEqual(list.map((e) => e.title), ["転入届の手続き", "年末年始のごみ収集"]);
});

test("build streams stage events the factory console can draw live", async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "events-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const fetcher = (async () => new Response("unreachable", { status: 503 })) as typeof fetch;
  const never = () => ({ generate: async () => { throw new Error("not reached"); } });
  await build(root, "testville", [{ proc: "move-in", url: "https://www.city.example.lg.jp/move.html" }],
    { compiler: never, author: never, runGates: false, fetcher, log: () => {} });
  const dir = readdirSync(join(root, "runs")).find((d) => d.endsWith("-build-testville"))!;
  const events: BuildEvent[] = readFileSync(join(root, "runs", dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(events.map((e) => `${e.stage}:${e.status}`), ["run:started", "discover:started", "discover:failed", "run:failed"]);
  assert.match(events[2].detail ?? "", /503/);
  assert.ok(events.every((e) => !Number.isNaN(Date.parse(e.at))));
});
