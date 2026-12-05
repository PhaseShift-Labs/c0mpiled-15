import { load } from "cheerio";
import { z } from "zod";
import { citySlug, guidesFrom, locateCity, type LocatedCity } from "./locate.ts";
import type { CompilerModel } from "./model.ts";
import { isGovernmentHost } from "./sources.ts";

/** One place a city name could mean, with its home page checked by the factory (never just the model's word). */
export type CityCandidate = {
  slug: string;
  label: string; // e.g. "London, Ontario, Canada"
  name: { en?: string; local?: string };
  country: string;
  home: string;
  // government-domain: only a government can hold the domain, so its pages are official evidence.
  // needs-confirmation: shown so the person sees it, but it can't be built from (a click never makes it official).
  official: "government-domain" | "needs-confirmation";
  guides: { title: string; url: string }[];
};

const suggestion = z.object({
  name_en: z.string().min(1).max(80), name_local: z.string().max(80).nullish().transform((v) => v ?? undefined),
  region: z.string().max(80).nullish().transform((v) => v ?? undefined), country: z.string().min(2).max(60),
  home: z.url(),
});

/**
 * From a free-text city name in any language ("Sendai", "仙台", "London"), find the places it could mean.
 * A model proposes up to five municipalities and their official home pages; each page must answer over HTTPS and
 * name the city. Pages on government-only domains are official; others need a person's confirmation.
 * Without a model, fall back to the Japan and US naming patterns.
 */
export async function resolveCity(query: string, model?: CompilerModel, fetcher: typeof fetch = fetch): Promise<CityCandidate[]> {
  const text = query.normalize("NFKC").trim();
  if (!text || text.length > 80) throw new Error("Enter a city name / 都市名を入力してください");
  if (!model) {
    const found: LocatedCity[] = [];
    for (const country of ["Japan", "United States"]) {
      try { found.push(await locateCity(text, country, fetcher)); } catch { /* try the next country */ }
    }
    return found.map((c, i) => ({
      slug: c.city, label: `${c.name.en ?? text}${i ? ", United States" : ", Japan"}`, name: { en: c.name.en, local: c.name.ja },
      country: i ? "United States" : "Japan", home: c.home, official: "government-domain", guides: c.guides,
    }));
  }
  const raw = JSON.parse(await model.generate(
    `List the municipalities (cities, wards, towns) that "${text}" may refer to, most likely first, at most 5. ` +
    `For each give the English name, the local-language name, the region/state/prefecture, the country and the ` +
    `official municipal government home page URL. Only real municipal governments; never guess a URL you don't know. ` +
    `Reply {"candidates":[{"name_en","name_local","region","country","home"}]}.`));
  // A suggestion without a usable home page is dropped, not allowed to fail the others.
  const suggestions = (Array.isArray(raw?.candidates) ? raw.candidates : []).slice(0, 5)
    .flatMap((c: unknown) => { const parsed = suggestion.safeParse(c); return parsed.success ? [parsed.data] : []; });
  const checked = await Promise.all(suggestions.map(async (c: z.infer<typeof suggestion>): Promise<CityCandidate | undefined> => {
    try {
      const home = new URL(c.home);
      if (home.protocol !== "https:" || home.username || home.password || home.port) return;
      const response = await fetcher(home, { redirect: "follow", signal: AbortSignal.timeout(8_000) });
      if (!response.ok) return;
      const final = new URL(response.url || home.href);
      if (final.protocol !== "https:") return;
      const $ = load(await response.text());
      const page = `${$("title").text()} ${$("img[alt]").map((_, el) => el.attribs.alt).get().join(" ")} ${$("body").text()}`.toLowerCase();
      // The page must name the place (English or local name, "City of" stripped) or the query itself.
      const names = [c.name_en, c.name_local, text].filter((n): n is string => !!n)
        .map((n) => n.toLowerCase().replace(/^city of /, "").replace(/ city$/, "")).filter((n) => n.length >= 2);
      if (!names.some((n) => page.includes(n))) return;
      $("script, style, noscript").remove();
      const official = isGovernmentHost(final.hostname) ? "government-domain" : "needs-confirmation";
      return {
        slug: citySlug(c.name_en) || citySlug(text), name: { en: c.name_en, local: c.name_local }, country: c.country,
        label: [c.name_en, c.region, c.country].filter(Boolean).join(", "), home: final.href, official,
        // Guides need officialUrl, which accepts government domains only.
        guides: official === "government-domain" ? guidesFrom($, final) : [],
      };
    } catch {
      return undefined;
    }
  }));
  // Different suggestions can land on the same site; keep the first (most likely) of each.
  const seen = new Set<string>();
  return checked.filter((c): c is CityCandidate => !!c && !seen.has(c.home) && !!seen.add(c.home));
}
