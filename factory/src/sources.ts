import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { load } from "cheerio";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { cityThemeSchema, requestId, type CityTheme } from "./types.ts";
import { readJson, repoPath, sha256, writeFile, writeJson } from "./storage.ts";

// provided_by marks evidence a city staff member supplied (a clarification or an uploaded document), as opposed to
// a page the factory fetched from the official site. Both are hashed and citable; the app labels them differently.
export const fileSchema = z.object({ url: z.url(), fetched_at: z.iso.datetime(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  // operator-browser: the official page itself, saved by a person in a normal browser because the site refuses
  // automated reading; still that official URL, labelled so the provenance is clear.
  provided_by: z.enum(["city-staff", "operator-browser"]).optional(),
  // OCR text of a staff-provided scan: which engine read it, and which kept original (outside the manifest) it came from.
  ocr: z.literal("apple-vision").optional(), from: z.string().regex(/^staff-\d+\.(?:pdf|png|jpe?g)$/).optional() });
export const manifestSchema = fileSchema.extend({ files: z.record(z.string(), fileSchema) });
type SourceFile = z.infer<typeof fileSchema>;

// Scripts aren't evidence. Municipal pages can embed API configuration in script tags.
// Preserve the HTML markup for inspection, but never save those scripts to the worktree.
export function safeSnapshot(html: string): string {
  const $ = load(html);
  $("script, iframe, object, embed, base").remove();
  $("*").each((_, el) => {
    if (!("attribs" in el)) return;
    for (const name of Object.keys(el.attribs)) {
      if (/^on/i.test(name)) $(el).removeAttr(name);
    }
  });
  return $.html().replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]+/gm, (indent) => indent.replaceAll("\t", "  "));
}

export function normalizeQuote(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function htmlText(markup: string): string {
  const $ = load(markup);
  $("script, style, noscript, template, [hidden], [aria-hidden=true]").remove();
  const main = $("main").first();
  const body = main.length ? main : $("body");
  body.find("br").replaceWith("\n");
  body.find("h1,h2,h3,h4,h5,h6,p,div,li,dt,dd,th,td,section,article").before("\n").after("\n");
  return body.text().split("\n").map(normalizeQuote).filter(Boolean).join("\n");
}

/**
 * Second-level domains that only a government can register, by country. Explicit rather than a pattern: a broad
 * rule like "go.<cc>" would also accept ordinary domains in countries where that name is not reserved (e.g. go.it).
 * Countries where municipalities use ordinary domains (Germany, most of Canada, French communes) are deliberately
 * absent: their official status needs another source of proof.
 */
const governmentSuffixes = [
  // Japan: national and local government, plus the LGWAN-era lg.jp used by municipalities
  "go.jp", "lg.jp",
  // United Kingdom (includes councils), Ireland
  "gov.uk", "gov.ie",
  // Asia-Pacific
  "gov.au", "govt.nz", "gov.sg", "gov.hk", "gov.tw", "gov.cn", "gov.my", "gov.ph", "gov.in", "go.kr", "go.th", "go.id",
  // Europe
  "gouv.fr", "gob.es", "gov.it", "gov.pt", "gov.pl", "gv.at", "admin.ch", "europa.eu",
  // Americas (US .gov is a whole top-level domain, below)
  "gc.ca", "gouv.qc.ca", "gob.mx", "gov.br", "gob.ar", "gob.cl", "gob.pe", "gov.co",
  // Middle East and Africa
  "gov.il", "gov.tr", "gov.sa", "gov.ae", "gov.eg", "gov.za", "gov.ng", "go.ke", "go.tz",
];

/** Domains only a government can hold: the official-evidence boundary for every source the factory reads. */
export function isGovernmentHost(host: string): boolean {
  return host.endsWith(".gov") ||
    governmentSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)) ||
    // Names reserved for municipalities: Japan city|town|vill.<name>[.<prefecture>].jp, Italy comune.<name>.<prov>.it
    /^(?:[a-z0-9-]+\.)*(?:city|town|vill)\.[a-z0-9-]+(?:\.[a-z]+)?\.jp$/.test(host) ||
    /^(?:[a-z0-9-]+\.)*comune\.[a-z0-9-]+\.[a-z]{2}\.it$/.test(host);
}

export function officialUrl(input: string | URL): URL {
  const url = new URL(input);
  const host = url.hostname;
  // Only domains a government alone can hold count as official evidence; a person's click never extends this.
  if (url.protocol !== "https:" || url.username || url.password || url.port || !isGovernmentHost(host)) {
    throw new Error("Expected an official HTTPS municipal URL / 自治体公式の HTTPS URL が必要です");
  }
  return url;
}

export async function download(input: URL, fetcher: typeof fetch): Promise<{ bytes: Buffer; url: URL }> {
  let url = officialUrl(input);
  for (let redirects = 0; redirects < 5; redirects++) {
    const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (response.status >= 300 && response.status < 400 && response.headers.has("location")) {
      await response.body?.cancel();
      url = officialUrl(new URL(response.headers.get("location")!, url));
      continue;
    }
    if (!response.ok) throw new Error(`Source HTTP ${response.status} / 資料の取得に失敗: ${url}`);
    const stream = response.body?.getReader();
    if (!stream) throw new Error(`Empty source / 空の資料: ${url}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > 10 * 1024 * 1024) {
        await stream.cancel();
        throw new Error(`Source exceeds 10 MiB / 資料が大きすぎます: ${url}`);
      }
      chunks.push(value);
    }
    return { bytes: Buffer.concat(chunks), url };
  }
  throw new Error(`Too many redirects / リダイレクトが多すぎます: ${input}`);
}

function namedForms(html: string, page: URL): URL[] {
  const $ = load(html);
  const main = $("main");
  const forms = new Map<string, URL>();
  (main.length ? main : $("body")).find("a[href]").each((_, a) => {
    if (!/(?:申請書|請求書|届出書|申立書|\bapplication\b|\bform\b)/i.test($(a).text()) ||
        /(?:記載例|記入例|作成要領|記入要領|手続き等の流れ|参考様式|\bsample\b|\bexample\b|\binstructions\b)/i.test($(a).text())) return;
    let url: URL;
    try {
      url = officialUrl(new URL(a.attribs.href, page));
    } catch {
      return;
    }
    if (!/\.(pdf|xlsx)$/i.test(url.pathname)) return;
    url.hash = "";
    forms.set(url.href, url);
  });
  return [...forms.values()];
}

function metadata(bytes: string | Uint8Array, url: URL): SourceFile {
  return { url: url.href, fetched_at: new Date().toISOString(), sha256: sha256(bytes) };
}

const cjkName = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,8}[都道府県市区町村]/u;
const latinName = /\b(?:City of [A-Z][a-z]+(?: [A-Z][a-z]+)?|[A-Z][a-z]+ (?:City|Ward))\b/g;

function titleCase(text: string): string {
  return text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function hexColor(value: string): string {
  return value.replace(/^#([a-f\d])([a-f\d])([a-f\d])$/i, "#$1$1$2$2$3$3").toLowerCase();
}

// Most frequent saturated colours in the site's own CSS: brand colours repeat, greys don't count.
function brandColors(css: string): string[] {
  const counts = new Map<string, number>();
  for (const [raw] of css.matchAll(/#(?:[\da-f]{6}|[\da-f]{3})\b/gi)) {
    const hex = hexColor(raw);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const lum = [r, g, b].map((c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const contrast = 1.05 / (0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2] + 0.05);
    // Saturated, and readable as text or a button on a white page (WCAG 3:1 for UI components).
    if (max - min < 48 || contrast < 3) continue;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
}

/** City identity from the city's own home page: names, emblem, colours and primary language. */
export async function discoverTheme(root: string, city: string, page: URL, fetcher: typeof fetch,
  translate?: (name: string, to: "en" | "ja") => Promise<string>): Promise<CityTheme> {
  const home = await download(new URL("/", page), fetcher);
  const $ = load(home.bytes.toString("utf8"));
  const primary_lang = /^ja/i.test($("html").attr("lang") ?? "") ? "ja" : "en";
  const logos = $("header img, footer img, img").filter((_, el) =>
    /logo|emblem|seal|symbol|ロゴ|区章|市章/i.test(`${el.attribs.class ?? ""} ${el.attribs.src ?? ""} ${el.attribs.alt ?? ""}`));
  const named = [$('meta[property="og:site_name"]').attr("content") ?? "", $("title").text(),
    ...logos.map((_, el) => el.attribs.alt ?? "").get()].join(" ");
  $("script, style, noscript").remove();
  const text = `${named} ${$("body").text()}`;
  const latin = new Map<string, number>();
  for (const [match] of text.matchAll(latinName)) latin.set(match, (latin.get(match) ?? 0) + 1);
  // Upper-case variants such as "SHINJUKU CITY" also count as the official name.
  for (const [match] of text.matchAll(/\b[A-Z]{3,} CITY\b/g)) {
    const name = titleCase(match);
    latin.set(name, (latin.get(name) ?? 0) + 1);
  }
  const official = {
    ja: named.match(cjkName)?.[0] ?? (primary_lang === "ja" ? text.match(cjkName)?.[0] : undefined),
    en: [...latin].sort((a, b) => b[1] - a[1])[0]?.[0],
  };
  // Nothing here may block the city's app: a missing name, translation or emblem degrades to a labelled fallback
  // that a person can correct in the console (setCityIdentity).
  const autoFixes: string[] = [];
  const title = $("title").text().split(/[|｜\-–—:：]/)[0]?.trim();
  type Source = "official" | "translated" | "fallback";
  const name_source: { en: Source; ja: Source } = { en: official.en ? "official" : "fallback", ja: official.ja ? "official" : "fallback" };
  const base = official.en ?? official.ja ?? (title || city);
  const translated = async (name: string, to: "en" | "ja") => {
    if (!translate) return undefined;
    try { return await translate(name, to); } catch { return undefined; }
  };
  const en = official.en ?? (official.ja ? await translated(official.ja, "en") : undefined);
  const ja = official.ja ?? (official.en ? await translated(official.en, "ja") : undefined);
  if (!official.en && en) name_source.en = "translated";
  if (!official.ja && ja) name_source.ja = "translated";
  if (!official.en) autoFixes.push(en ? "English name not on the site → translated (labelled)" : "English name not found → used the page title");
  if (!official.ja) autoFixes.push(ja ? "Japanese name not on the site → translated (labelled)" : "Japanese name not found → used the English name");
  const names = { en: en ?? base, ja: ja ?? base };
  // Find the emblem with progressively broader strategies; each fallback that was needed is logged as an auto-fix.
  // A white logo is meant for a dark banner; prefer one that shows on a light header.
  const strategies: [string, string | undefined][] = [
    ["emblem in the page", (logos.filter((_, el) => !/white|negative|reverse/i.test(el.attribs.src ?? "")).first().attr("src"))
      ?? logos.first().attr("src")],
    ["site's app icon", $('link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]').first().attr("href")],
    ["site's share image", $('meta[property="og:image"]').attr("content")],
    ["site's icon", $('link[rel="icon"][type="image/svg+xml"], link[rel="icon"], link[rel="shortcut icon"]').first().attr("href")],
  ];
  let logo: { bytes: Buffer; url: URL } | undefined;
  for (const [how, src] of strategies) {
    if (!src) continue;
    try {
      // Only from the city's own official site; a third-party image is never taken as the emblem.
      logo = await download(officialUrl(new URL(src, home.url)), fetcher);
      if (how !== "emblem in the page") autoFixes.push(`Emblem not found in the page header → used the ${how}`);
      break;
    } catch { /* try the next strategy */ }
  }
  if (!logo) autoFixes.push("No emblem found on the official site → building without one (a person can add it)");
  const ext = logo ? (posix.extname(logo.url.pathname).toLowerCase().match(/^\.(svg|png|jpe?g|gif|webp)$/) ?? [".png"])[0] : "";
  const sheets = $('link[rel="stylesheet"][href]').map((_, el) => el.attribs.href).get()
    .map((href) => new URL(href, home.url)).filter((url) => url.origin === home.url.origin).slice(0, 4);
  const css = (await Promise.all(sheets.map((url) => download(url, fetcher).then((r) => r.bytes.toString("utf8"), () => ""))))
    .join("\n") + $("style").text() + ($('meta[name="theme-color"]').attr("content") ?? "").repeat(20);
  const [primary = "#1a1a1a", accent = primary] = brandColors(css);
  const theme = cityThemeSchema.parse({
    city: names, name_source, primary_lang, ...(logo ? { logo: `sources/${city}/logo${ext}`, cite: { logo: logo.url.href } } : {}),
    ...(autoFixes.length ? { auto_fixes: autoFixes } : {}),
    colors: { primary, accent }, site: home.url.href,
  });
  if (logo && theme.logo) {
    // An emblem is displayed as an image, never executed; drop scripts from SVGs anyway.
    const bytes = ext === ".svg" ? Buffer.from(logo.bytes.toString("utf8").replace(/<script[\s\S]*?<\/script>/gi, "")) : logo.bytes;
    writeFile(root, theme.logo, bytes);
  }
  writeJson(root, `bundles/${city}/theme.json`, theme);
  return theme;
}

/**
 * A person sets the city's display identity in the console when discovery couldn't (no emblem, no translation).
 * Names are recorded as operator-provided; an emblem must come from an official (government-domain) URL.
 */
export async function setCityIdentity(root: string, city: string, input: { en?: string; ja?: string; logoUrl?: string },
  fetcher: typeof fetch = fetch): Promise<CityTheme> {
  const path = `bundles/${city}/theme.json`;
  const clean = (v?: string) => v?.normalize("NFC").trim().slice(0, 60) || undefined;
  let current: CityTheme | undefined;
  try { current = cityThemeSchema.parse(readJson(root, path)); } catch { current = undefined; }
  let site = current?.site;
  if (!site) {
    // A city with no theme yet: its official site is the origin of any cached procedure page.
    for (const dir of readdirSync(repoPath(root, `sources/${city}`), { withFileTypes: true })) {
      try { site = new URL("/", officialUrl(manifestSchema.parse(readJson(root, `sources/${city}/${dir.name}/source.json`)).url)).href; break; } catch { /* next */ }
    }
  }
  if (!site) throw new Error(`No official site cached for ${city} / ${city} の公式サイトが未取得です`);
  const en = clean(input.en) ?? current?.city.en;
  const ja = clean(input.ja) ?? current?.city.ja;
  if (!en || !ja) throw new Error("Give the city name in English and Japanese / 英語と日本語の自治体名を入力してください");
  let logo = current?.logo;
  let cite = current?.cite;
  if (input.logoUrl) {
    const fetched = await download(officialUrl(input.logoUrl), fetcher);
    const ext = (posix.extname(fetched.url.pathname).toLowerCase().match(/^\.(svg|png|jpe?g|gif|webp)$/) ?? [".png"])[0];
    logo = `sources/${city}/logo${ext}`;
    cite = { logo: fetched.url.href };
    writeFile(root, logo, ext === ".svg" ? Buffer.from(fetched.bytes.toString("utf8").replace(/<script[\s\S]*?<\/script>/gi, "")) : fetched.bytes);
  }
  const theme = cityThemeSchema.parse({
    city: { en, ja }, name_source: {
      en: clean(input.en) ? "operator" : current?.name_source?.en ?? "fallback",
      ja: clean(input.ja) ? "operator" : current?.name_source?.ja ?? "fallback",
    },
    primary_lang: current?.primary_lang ?? (/\.jp$/.test(new URL(site).hostname) ? "ja" : "en"),
    ...(logo ? { logo } : {}), ...(cite ? { cite } : {}),
    colors: current?.colors ?? { primary: "#1a1a1a", accent: "#1a1a1a" }, site,
  });
  writeJson(root, path, theme);
  return theme;
}

/**
 * Cache an official page that a person saved in a normal browser, for sites that refuse automated reading
 * (e.g. sf.gov answers scripts with an empty challenge). The URL must still be the official one; the snapshot is
 * cleaned like discovery, hashed, and marked provided_by "operator-browser". G1 checks quotes against it as usual.
 */
export function ingestSavedPage(root: string, id: string, officialPageUrl: string, html: string): SourceFile {
  const url = officialUrl(officialPageUrl);
  const snapshot = safeSnapshot(html);
  if (!htmlText(snapshot)) throw new Error("The saved page has no readable text / 保存したページに本文がありません");
  const dir = `sources/${requestId.parse(id)}`;
  writeFile(root, `${dir}/page.html`, snapshot);
  const meta = { ...metadata(snapshot, url), provided_by: "operator-browser" as const };
  writeJson(root, `${dir}/source.json`, { ...meta, files: { "page.html": meta } });
  return meta;
}

export async function discover(root: string, id: string, input: string, fetcher = fetch, referenceInputs: string[] = [],
  translate?: (name: string, to: "en" | "ja") => Promise<string>) {
  requestId.parse(id);
  const references = [...new Set(referenceInputs)].map(officialUrl);
  if (references.length > 5 || references.some((url) => !url.pathname.toLowerCase().endsWith(".pdf"))) {
    throw new Error("Use up to five official reference PDFs / 公式の参考 PDF は最大5件まで指定できます");
  }
  const page = await download(officialUrl(input), fetcher);
  const html = safeSnapshot(page.bytes.toString("utf8"));
  if (!htmlText(html)) throw new Error("No page text / ページ本文がありません");
  const sourceDir = `sources/${id}`;
  const forms = namedForms(html, page.url).map((url, index) => ({
    name: `${index ? `form-${index + 1}` : "form"}${posix.extname(url.pathname).toLowerCase()}`, url,
  }));
  const requested = [...forms, ...references.map((url, index) => ({ name: `reference-${index + 1}.pdf`, url }))];
  const assets = await Promise.all(requested.map(async ({ name, url }) => {
    const asset = await download(url, fetcher);
    const valid = name.endsWith(".pdf") ? asset.bytes.subarray(0, 5).toString() === "%PDF-"
      : asset.bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!valid) throw new Error(`Invalid file format / 資料の形式が不正です: ${url}`);
    return { name, ...asset };
  }));
  const pageMeta = metadata(html, page.url);
  const files: Record<string, SourceFile> = { "page.html": pageMeta };
  writeFile(root, `${sourceDir}/page.html`, html);
  for (const asset of assets) {
    writeFile(root, `${sourceDir}/${asset.name}`, asset.bytes);
    files[asset.name] = metadata(asset.bytes, asset.url);
  }
  writeJson(root, `${sourceDir}/source.json`, { ...pageMeta, files });
  // City identity is discovered once per city. A branding failure must not discard the cached
  // procedure sources; assemble refuses to build the city app until identity exists.
  const city = id.split("/")[0];
  let theme: CityTheme | undefined;
  let themeError: string | undefined;
  try {
    const existing = cityThemeSchema.safeParse(existsSync(repoPath(root, `bundles/${city}/theme.json`))
      ? readJson(root, `bundles/${city}/theme.json`) : undefined);
    theme = existing.success && existing.data.name_source ? existing.data
      : await discoverTheme(root, city, page.url, fetcher, translate);
  } catch (error) {
    themeError = error instanceof Error ? error.message : String(error);
  }
  return { files, theme, themeError };
}

export async function cachedSources(root: string, id: string): Promise<Map<string, string>> {
  const dir = `sources/${requestId.parse(id)}`;
  const manifest = manifestSchema.parse(readJson(root, `${dir}/source.json`));
  const entries = await Promise.all(Object.entries(manifest.files).map(async ([name, meta]) => {
    if (posix.basename(name) !== name ||
        !/^(?:page\.html|form(?:-\d+)?\.(?:pdf|xlsx)|reference-\d+\.(?:pdf|html)|staff-\d+\.(?:pdf|txt))$/.test(name)) {
      throw new Error(`Invalid source filename / 無効な資料名: ${name}`);
    }
    const path = `${dir}/${name}`;
    const bytes = readFileSync(repoPath(root, path));
    if (sha256(bytes) !== meta.sha256) throw new Error(`Source hash mismatch / 資料のハッシュが不一致: ${path}`);
    if (name.endsWith(".html")) return [path, htmlText(bytes.toString("utf8"))] as const;
    if (name.endsWith(".xlsx")) return undefined; // Cached blank artifact, not extracted evidence or fill support.
    if (name.endsWith(".txt")) return [path, bytes.toString("utf8").normalize("NFC")] as const;
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const { text } = await extractText(pdf, { mergePages: true });
      return [path, text] as const;
    } finally {
      await pdf.cleanup();
    }
  }));
  const sources = new Map(entries.filter((entry) => entry !== undefined));
  if (!sources.has(`${dir}/page.html`)) throw new Error("Missing cached page / ページ未取得");
  return sources;
}
