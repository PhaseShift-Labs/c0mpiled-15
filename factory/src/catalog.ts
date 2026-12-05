import { load } from "cheerio";
import { officialUrl } from "./sources.ts";

export type CatalogEntry = { proc: string; title: string; url: string };

/**
 * Candidate procedures from a city's official index page (e.g. a life-event guide such as 引っ越し): links in the main
 * content to other official HTML pages, with their link text. A person picks which to build; nothing is compiled here.
 */
export async function catalog(input: string, fetcher: typeof fetch = fetch): Promise<CatalogEntry[]> {
  const page = officialUrl(input);
  const response = await fetcher(page, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Index HTTP ${response.status} / 一覧ページの取得に失敗: ${page}`);
  const $ = load(await response.text());
  $("header, footer, nav, script, style, [role=navigation], .breadcrumb, .breadcrumbs").remove();
  const scope = $("main").length ? $("main") : $("body");
  const entries = new Map<string, CatalogEntry>();
  scope.find("a[href]").each((_, a) => {
    const title = $(a).text().replace(/\s+/g, " ").trim();
    let url: URL;
    try {
      url = officialUrl(new URL(a.attribs.href, page));
    } catch {
      return;
    }
    url.hash = "";
    url.search = "";
    // Procedure pages are leaf HTML pages on the same city site; section indexes end in "/".
    // Leaf pages: *.html, or extensionless paths at least two segments deep (e.g. boston.gov/permitting/permits/x).
    const segments = url.pathname.split("/").filter(Boolean);
    const leaf = /\.html?$/i.test(url.pathname) || (!url.pathname.endsWith("/") && segments.length >= 2 && !/\.[a-z0-9]{2,4}$/i.test(url.pathname));
    if (url.hostname !== page.hostname || !leaf || url.href === page.href) return;
    if (title.length < 2 || title.length > 60) return;
    const base = url.pathname.split("/").pop()!.replace(/\.html?$/i, "").toLowerCase();
    const proc = base.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "procedure";
    if (!entries.has(url.href)) entries.set(url.href, { proc, title, url: url.href });
  });
  // Different pages can share a basename; suffix duplicates so every slug is unique.
  const seen = new Map<string, number>();
  return [...entries.values()].map((entry) => {
    const n = (seen.get(entry.proc) ?? 0) + 1;
    seen.set(entry.proc, n);
    return n === 1 ? entry : { ...entry, proc: `${entry.proc}-${n}` };
  });
}
