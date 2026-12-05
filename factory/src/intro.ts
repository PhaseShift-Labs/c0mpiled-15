import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { readJson, repoPath, writeJson } from "./storage.ts";
import { cityThemeSchema, slug } from "./types.ts";

/**
 * A welcome card for the console: a few sentences about the city and a landmark photo, from Wikipedia's page summary
 * (text and lead image under open licences, credited). It is decoration for the person setting up their city, never
 * evidence: nothing here reaches the schema, rules or citations.
 */
export type CityIntro = {
  title: string; extract: string; page: string; license: string;
  image?: { url: string; width: number; height: number };
};

const summary = z.object({
  title: z.string(), extract: z.string(),
  content_urls: z.object({ desktop: z.object({ page: z.url() }) }),
  originalimage: z.object({ source: z.url(), width: z.number(), height: z.number() }).optional(),
  thumbnail: z.object({ source: z.url(), width: z.number(), height: z.number() }).optional(),
  type: z.string().optional(),
});

const headers = { "User-Agent": "CityAgentFactory/0.1 (hackathon demo; city welcome card)", Accept: "application/json" };

async function fetchSummary(lang: "en" | "ja", title: string, fetcher: typeof fetch) {
  const response = await fetcher(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
    { headers, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) return undefined;
  const parsed = summary.safeParse(await response.json());
  return parsed.success && parsed.data.type !== "disambiguation" ? parsed.data : undefined;
}

/** The best-matching article title for the city, via Wikipedia's own search. */
async function searchTitle(lang: "en" | "ja", query: string, fetcher: typeof fetch): Promise<string | undefined> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(query)}`;
  const response = await fetcher(url, { headers, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) return undefined;
  const data = await response.json() as { query?: { search?: { title: string }[] } };
  return data.query?.search?.[0]?.title;
}

export async function cityIntro(root: string, city: string, lang: "en" | "ja", fetcher: typeof fetch = fetch): Promise<CityIntro | undefined> {
  slug.parse(city);
  const cachePath = `bundles/${city}/intro-${lang}.json`;
  if (existsSync(repoPath(root, cachePath))) return readJson(root, cachePath) as CityIntro;
  let names: { en?: string; ja?: string } = {};
  try { names = cityThemeSchema.parse(JSON.parse(readFileSync(repoPath(root, `bundles/${city}/theme.json`), "utf8"))).city; } catch { /* no theme yet */ }
  const name = (lang === "ja" ? names.ja : names.en) ?? names.en ?? city.replace(/-/g, " ");
  try {
    // Try the official name directly, then Wikipedia's search for it.
    const direct = await fetchSummary(lang, name.replace(/ /g, "_"), fetcher);
    const found = direct ?? await (async () => {
      const title = await searchTitle(lang, name, fetcher);
      return title ? fetchSummary(lang, title, fetcher) : undefined;
    })();
    if (!found || found.extract.length < 40) return undefined;
    const original = found.originalimage ?? found.thumbnail;
    // Ask Wikimedia for a 1600 px rendition of large photos (…/commons/a/ab/F.jpg → …/commons/thumb/a/ab/F.jpg/1600px-F.jpg).
    const image = original && original.width > 1600 && /\/wikipedia\/(commons|[a-z]+)\/[0-9a-f]\/[0-9a-f]{2}\/[^/]+$/.test(original.source)
      && !/\.svg$/i.test(original.source)
      ? { source: original.source.replace(/\/wikipedia\/([^/]+)\/([0-9a-f])\/([0-9a-f]{2})\/([^/]+)$/, "/wikipedia/$1/thumb/$2/$3/$4/1600px-$4"),
          width: 1600, height: Math.round(original.height * 1600 / original.width) }
      : original;
    // Keep it short: the first two or three sentences.
    // Tidy gaps left where Wikipedia drops pronunciation guides ("Shibuya  is", " ,").
    const extract = found.extract.replace(/\s+/g, " ").replace(/ ([,.、。])/g, "$1").replace(/\(\s*\)/g, "");
    const sentences = extract.match(/[^.!?。]+[.!?。]+/g) ?? [extract];
    const intro: CityIntro = {
      title: found.title, extract: sentences.slice(0, 3).join("").trim().slice(0, 420),
      page: found.content_urls.desktop.page, license: "Wikipedia (CC BY-SA 4.0)",
      ...(image ? { image: { url: image.source, width: image.width, height: image.height } } : {}),
    };
    writeJson(root, cachePath, intro);
    return intro;
  } catch {
    return undefined;
  }
}
