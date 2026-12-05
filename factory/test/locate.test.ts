import assert from "node:assert/strict";
import test from "node:test";
import { citySlug, locateCity } from "../src/locate.ts";
import { officialUrl } from "../src/sources.ts";

function site(pages: Record<string, { status?: number; url?: string; body?: string }>) {
  return (async (input: string | URL) => {
    const href = String(input);
    const page = pages[href];
    if (!page) throw new Error(`offline: ${href}`);
    const response = new Response(page.body ?? "", { status: page.status ?? 200 });
    Object.defineProperty(response, "url", { value: page.url ?? href });
    return response;
  }) as typeof fetch;
}

test("locate finds a Japanese city's official site by its naming pattern and ranks life-event guides", async () => {
  const fetcher = site({
    "https://www.city.shibuya.lg.jp/": { status: 404 },
    "https://www.shibuya.lg.jp/": { url: "https://example.com/parked" },
    "https://www.city.shibuya.tokyo.jp/": { body: `<title>渋谷区</title><main>Shibuya City Office
      <a href="/kurashi/kifu/furusato.html">ふるさと納税</a>
      <a href="/contents/case/hikkoshi.html">引っ越し</a>
      <a href="/about.html">区長室</a>
      <a href="https://example.com/x">外部の手続き</a></main>` },
  });
  const found = await locateCity("Shibuya", "Japan", fetcher);
  assert.equal(found.city, "shibuya");
  assert.equal(found.home, "https://www.city.shibuya.tokyo.jp/");
  assert.deepEqual(found.name, { en: "Shibuya City", ja: "渋谷区" });
  assert.deepEqual(found.guides.map((g) => g.title), ["引っ越し", "ふるさと納税"], "life-event guide first; no external or unrelated links");
});

test("locate verifies a US city on .gov, falls back to the home page as guide, and fails clearly", async () => {
  const boston = await locateCity("Boston", "United States", site({
    "https://www.boston.gov/": { body: "<title>Boston.gov</title><footer>CITY OF BOSTON</footer>" },
  }));
  assert.deepEqual([boston.city, boston.name.en, boston.guides], ["boston", "City of Boston", [{ title: "City of Boston", url: "https://www.boston.gov/" }]]);
  // A site that doesn't name the city isn't accepted, and an unknown city says what happened.
  await assert.rejects(locateCity("Atlantis", "Japan", site({ "https://www.city.atlantis.lg.jp/": { status: 404 }, "https://www.atlantis.lg.jp/": { body: "<title>Other</title>" } })), /No official site found for Atlantis/);
  await assert.rejects(locateCity("Paris", "France", site({})), /Unsupported country/);
  assert.equal(citySlug(" New York "), "new-york");
});

test("official URLs accept the .jp names reserved for municipalities and nothing broader", () => {
  for (const ok of ["https://www.city.osaka.lg.jp/", "https://www.city.yokohama.kanagawa.jp/x", "https://city.kyoto.kyoto.jp/",
    "https://www.city.sendai.jp/", "https://www.town.hakone.kanagawa.jp/", "https://www.vill.example.nagano.jp/"]) officialUrl(ok);
  for (const bad of ["https://www.city.shibuya.tokyo.jp.evil.com/", "http://www.city.osaka.osaka.jp/", "https://sendai.jp/",
    "https://www.city-sendai.jp/", "https://city.sendai.com/", "https://www.mycity.sendai.jp/"]) {
    assert.throws(() => officialUrl(bad), /official/, bad);
  }
});

test("a designated city on city.<name>.jp is found even when its page names it only in Japanese", async () => {
  const fetcher = site({
    "https://www.city.sendai.lg.jp/": { status: 404 },
    "https://www.city.sendai.jp/": { body: `<title>仙台市</title><main><a href="/kurashi/index.html">くらしの情報</a></main>` },
  });
  const found = await locateCity("Sendai", "Japan", fetcher);
  assert.equal(found.home, "https://www.city.sendai.jp/");
  assert.equal(found.name.ja, "仙台市");
});

test("a page already cached for the city keeps its procedure slug, so its frozen tests are reused", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writeJson } = await import("../src/storage.ts");
  const { cachedSlugs, withCachedSlugs } = await import("../src/console.ts");
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "slugs-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const foreign = "https://www.city.shibuya.tokyo.jp/kurashi/gaikokujin/jumin/f_t_tennyu.html";
  writeJson(root, "sources/shibuya/moving-in-foreign/source.json", { url: foreign, fetched_at: "2026-12-05T00:00:00.000Z", sha256: "0".repeat(64), files: {} });
  const cached = cachedSlugs(root, "shibuya");
  assert.equal(cached.get(foreign), "moving-in-foreign");
  const entries = withCachedSlugs([
    { proc: "f-t-tennyu", title: "転入届（外国人住民）", url: foreign },
    { proc: "moving-in-foreign", title: "別のページ", url: "https://www.city.shibuya.tokyo.jp/other.html" },
    { proc: "t-tennyu", title: "転入届", url: "https://www.city.shibuya.tokyo.jp/kurashi/jumin/ido/t_tennyu.html" },
  ], cached);
  assert.deepEqual(entries.map((e) => e.proc), ["moving-in-foreign", "moving-in-foreign-new", "t-tennyu"]);
  assert.equal(cachedSlugs(root, "boston").size, 0);
});
