import { load, type CheerioAPI } from "cheerio";
import { officialUrl } from "./sources.ts";

export type LocatedCity = {
  city: string; home: string; name: { en?: string; ja?: string };
  guides: { title: string; url: string }[];
};

const prefectures = ["hokkaido", "aomori", "iwate", "miyagi", "akita", "yamagata", "fukushima", "ibaraki", "tochigi",
  "gunma", "saitama", "chiba", "tokyo", "kanagawa", "niigata", "toyama", "ishikawa", "fukui", "yamanashi", "nagano", "gifu",
  "shizuoka", "aichi", "mie", "shiga", "kyoto", "osaka", "hyogo", "nara", "wakayama", "tottori", "shimane", "okayama",
  "hiroshima", "yamaguchi", "tokushima", "kagawa", "ehime", "kochi", "fukuoka", "saga", "nagasaki", "kumamoto", "oita",
  "miyazaki", "kagoshima", "okinawa"];
const states = ["ma", "ny", "ca", "tx", "il", "wa", "pa", "fl", "oh", "ga", "nc", "mi", "va", "co", "or", "az"];

const guideWords = /引っ越し|転入|届出|手続|くらし|暮らし|子育て|妊娠|出産|開業|創業|税|ライフイベント|\bmoving\b|permit|licen[cs]e|\bservices?\b|residents?|\bapply\b|life events?/i;

export function citySlug(name: string): string {
  return name.normalize("NFKC").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

/** Pages on a city's home page that look like procedure guides, life-event guides first (up to 8). */
export function guidesFrom($: CheerioAPI, final: URL): { title: string; url: string }[] {
  const guides = new Map<string, { title: string; url: string; rank: number }>();
  $("a[href]").each((_, a) => {
    const title = $(a).text().replace(/\s+/g, " ").trim();
    let url: URL;
    try {
      url = officialUrl(new URL(a.attribs.href, final));
    } catch {
      return;
    }
    url.hash = "";
    if (url.hostname !== final.hostname || url.pathname === "/" || title.length < 2 || title.length > 40) return;
    if (!guideWords.test(title) && !guideWords.test(url.pathname)) return;
    // City life-event guides list the procedures for one situation; rank them first.
    // A life-event title beats a life-event-looking path (e.g. Sendai's general /kurashi/ page mixes in news).
    const rank = /引っ越し|\bmoving\b|life events?|ライフイベント/i.test(title) ? 0
      : /\/(contents\/case|life|lifeevent)\b/i.test(url.pathname) ? 1
      : /\/kurashi\b|手続|届出/i.test(`${url.pathname} ${title}`) ? 2 : 3;
    const prior = guides.get(url.href);
    if (!prior || rank < prior.rank) guides.set(url.href, { title, url: url.href, rank });
  });
  return [...guides.values()].sort((a, b) => a.rank - b.rank).slice(0, 8).map(({ title, url }) => ({ title, url }));
}

function candidates(slug: string, country: string): string[] {
  const compact = slug.replaceAll("-", "");
  if (/^(japan|jp|日本)$/i.test(country.trim())) {
    return [
      // Large cities usually use city.<name>.jp (Sendai, Nagoya, Sapporo); others .lg.jp or city.<name>.<pref>.jp.
      `https://www.city.${compact}.lg.jp/`, `https://www.city.${compact}.jp/`, `https://www.${compact}.lg.jp/`,
      ...prefectures.map((pref) => `https://www.city.${compact}.${pref}.jp/`),
      ...prefectures.map((pref) => `https://www.town.${compact}.${pref}.jp/`),
    ];
  }
  if (/^(united states|usa?|us|america)$/i.test(country.trim())) {
    // US cities use many forms: boston.gov, nyc.gov (initials), sf.gov, lacity.gov, cityofX.gov, houstontx.gov.
    const words = slug.split("-").filter(Boolean);
    const initials = words.length > 1 ? words.map((w) => w[0]).join("") : "";
    const withoutCity = words.filter((w) => w !== "city").join("");
    const bases = [...new Set([compact, withoutCity, initials, initials && `${initials}city`, `cityof${withoutCity}`, `${withoutCity}city`].filter(Boolean))];
    return [...bases.flatMap((b) => [`https://www.${b}.gov/`, `https://${b}.gov/`]),
      ...states.map((st) => `https://www.${withoutCity}${st}.gov/`)];
  }
  throw new Error(`Unsupported country / 未対応の国: ${country}`);
}

/**
 * The factory's first step from just a city name and country: guess the official home page by the government's
 * own naming patterns, keep the first one that answers on an official domain and names the city, then pick the
 * pages on it that look like procedure guides. Nothing here is trusted until discover/G1 cite it.
 */
/**
 * `suggest` is an optional fallback (a model asked "what is the official home page?"). Its answer is only a
 * candidate: it must pass the same official-domain, HTTP and name checks as every guessed address.
 */
export async function locateCity(name: string, country: string, fetcher: typeof fetch = fetch,
  suggest?: (name: string, country: string) => Promise<string | undefined>): Promise<LocatedCity> {
  const slug = citySlug(name);
  if (!slug) throw new Error("Enter the city name in Latin letters / 都市名をローマ字で入力してください");
  const tried: string[] = [];
  const guesses = candidates(slug, country);
  let suggested = false;
  for (let i = 0; i < guesses.length || (!suggested && suggest); i++) {
    if (i >= guesses.length) {
      suggested = true;
      const url = await suggest!(name, country).catch(() => undefined);
      if (!url) break;
      guesses.push(url);
    }
    const candidate = guesses[i];
    let response: Response;
    try {
      response = await fetcher(candidate, { redirect: "follow", signal: AbortSignal.timeout(8_000) });
    } catch {
      tried.push(candidate);
      continue;
    }
    let final: URL;
    try {
      final = officialUrl(response.url || candidate);
    } catch {
      await response.body?.cancel();
      tried.push(candidate);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      tried.push(candidate);
      continue;
    }
    const html = await response.text();
    const $ = load(html);
    const text = `${$("title").text()} ${$('meta[property="og:site_name"]').attr("content") ?? ""} ${$("img[alt]").map((_, el) => el.attribs.alt).get().join(" ")} ${$("body").text()}`;
    // A city|town|vill.<name>.* address is reserved for that municipality, which is evidence enough even when the
    // page names the city only in Japanese (e.g. 仙台市). Other addresses must name the city on the page.
    const reservedName = new RegExp(`(?:^|\\.)(?:city|town|vill)\\.${slug.replaceAll("-", "")}\\.`).test(final.hostname);
    // The page must name the city: "New York City", "City of New York" and "NYC" all name New York City.
    const lower = text.toLowerCase();
    const core = slug.split("-").filter((w) => w !== "city").join(" ");
    const named = [slug.replaceAll("-", " "), slug.replaceAll("-", ""), core].some((n) => n.length > 2 && lower.includes(n));
    if (!reservedName && !named) {
      tried.push(candidate);
      continue;
    }
    const ja = $("title").text().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,8}[都道府県市区町村]/u)?.[0];
    const rawEn = text.match(new RegExp(`\\b(?:City of ${name}|${name} City)\\b`, "i"))?.[0];
    const en = rawEn && (rawEn === rawEn.toUpperCase() ? rawEn.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/ Of /g, " of ") : rawEn);
    $("script, style, noscript").remove();
    const ranked = guidesFrom($, final);
    return {
      city: slug, home: final.href, name: { ...(en ? { en } : {}), ...(ja ? { ja } : {}) },
      guides: ranked.length ? ranked : [{ title: ja ?? en ?? name, url: final.href }],
    };
  }
  throw new Error(`No official site found for ${name} (${country}). Tried ${tried.length} official addresses / 公式サイトが見つかりません`);
}
