import assert from "node:assert/strict";
import test from "node:test";
import { explore } from "../src/explore.ts";
import type { CompilerModel } from "../src/model.ts";

const site = "https://www.city.testville.lg.jp";
const pages: Record<string, string> = {
  "/robots.txt": `User-agent: *\nDisallow: /private\nSitemap: ${site}/sitemap.xml\n`,
  "/sitemap.xml": `<urlset><url><loc>${site}/kurashi/tennyu.html</loc></url><url><loc>${site}/private/secret.html</loc></url>
    <url><loc>${site}/news/2026.html</loc></url><url><loc>https://evil.example/x.html</loc></url></urlset>`,
  "/": `<title>テスト市</title><main><a href="/kurashi/index.html">くらし・手続き</a><a href="https://www.city.other.lg.jp/a.html">隣の市</a>
    <a href="https://evil.example/b.html">外部</a></main>`,
  "/kurashi/index.html": `<main><a href="/kurashi/tennyu.html">転入届</a><a href="/kurashi/advice.html">暮らしのヒント</a></main>`,
  "/kurashi/tennyu.html": `<title>転入届</title><main><h1>転入届</h1><p>引っ越した日から14日以内に届け出てください。</p>
    <p>必要なもの: 本人確認書類、転出証明書</p></main>`,
  "/kurashi/advice.html": `<title>暮らしのヒント</title><main><h1>暮らしのヒント</h1><p>冬は暖かくして過ごしましょう。</p></main>`,
  "/private/secret.html": `<main>should never be fetched</main>`,
};

function fixture() {
  const fetched: string[] = [];
  const fetcher = (async (input: URL | string) => {
    const url = new URL(String(input));
    fetched.push(url.href);
    const body = url.origin === site ? pages[url.pathname] : undefined;
    return body === undefined ? new Response("not found", { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return { fetched, fetcher };
}

test("without a model the explorer finds procedure pages by keywords, honours robots.txt and never leaves the site", async () => {
  const { fetched, fetcher } = fixture();
  const events: string[] = [];
  const result = await explore(`${site}/`, { fetcher, onProgress: (e) => events.push(`${e.kind}:${new URL(e.url).pathname}`) });
  assert.equal(result.sitemap, true);
  assert.deepEqual(result.procedures.map((p) => [p.proc, p.title]), [["tennyu", "転入届"]]);
  assert.match(result.procedures[0].evidence, /必要なもの/);
  assert.ok(events.includes("found:/kurashi/tennyu.html"));
  assert.ok(fetched.every((href) => href.startsWith(site)), `stayed on the site: ${fetched.join(", ")}`);
  assert.ok(!fetched.some((href) => href.includes("/private/")), "robots.txt Disallow honoured");
  assert.ok(!fetched.some((href) => href.includes("/news/")), "news is never opened");
});

test("with a model, a procedure claim needs verbatim evidence from the page; the page budget is respected", async () => {
  const { fetcher } = fixture();
  const model: CompilerModel = {
    generate: async (prompt: string) => {
      if (prompt.startsWith("You are exploring")) return JSON.stringify({ open: ["/kurashi/index.html", "/kurashi/tennyu.html", "/kurashi/advice.html"] });
      return JSON.stringify([
        { url: `${site}/kurashi/tennyu.html`, procedure: true, life_event: "moving_in", reason: "Explains the move-in notification.",
          evidence: "引っ越した日から14日以内に届け出てください。" },
        // Claims a procedure, but the "evidence" is not on the page: rejected.
        { url: `${site}/kurashi/advice.html`, procedure: true, life_event: "other", reason: "?", evidence: "申請書を提出してください" },
        { url: `${site}/kurashi/index.html`, procedure: false, reason: "A list of links." },
      ]);
    },
  };
  const result = await explore(`${site}/`, { fetcher, model, goal: "転入" });
  assert.deepEqual(result.procedures.map((p) => [p.proc, p.life_event]), [["tennyu", "moving_in"]]);
  assert.equal(result.procedures[0].evidence, "引っ越した日から14日以内に届け出てください。");
  const bounded = await explore(`${site}/`, { fetcher: fixture().fetcher, model, maxPages: 1 });
  assert.equal(bounded.visited, 1);
  await assert.rejects(explore("https://example.com/", { fetcher }), /official/);
});
