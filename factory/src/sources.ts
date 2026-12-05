import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { load } from "cheerio";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { cityThemeSchema, requestId, type CityTheme } from "./types.ts";
import { readJson, repoPath, sha256, writeFile, writeJson } from "./storage.ts";

const fileSchema = z.object({ url: z.url(), fetched_at: z.iso.datetime(), sha256: z.string().regex(/^[a-f0-9]{64}$/) });
const manifestSchema = fileSchema.extend({ files: z.record(z.string(), fileSchema) });
type SourceFile = z.infer<typeof fileSchema>;

// Scripts aren't evidence. Municipal pages can embed API configuration in script tags.
// Preserve the HTML markup for inspection, but never save those scripts to the worktree.
function safeSnapshot(html: string): string {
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

export function officialUrl(input: string | URL): URL {
  const url = new URL(input);
  const host = url.hostname;
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !(host.endsWith(".lg.jp") || host.endsWith(".gov") || host.endsWith(".go.jp") ||
        host.endsWith(".city.shibuya.tokyo.jp"))) {
    throw new Error("Expected an official HTTPS municipal URL / 自治体公式の HTTPS URL が必要です");
  }
  return url;
}

async function download(input: URL, fetcher: typeof fetch): Promise<{ bytes: Buffer; url: URL }> {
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

async function shibuyaTheme(root: string, fetcher: typeof fetch): Promise<CityTheme> {
  const home = await download(new URL("https://www.city.shibuya.tokyo.jp/"), fetcher);
  const $ = load(home.bytes.toString("utf8"));
  const emblem = $('footer img[src$="logo_symbol.svg"]').first();
  const logoSrc = emblem.attr("src");
  const ja = emblem.attr("alt")?.replace(/ロゴ$/, "");
  const en = $("footer .copyright").text().match(/([A-Za-z ]+ City) Office/)?.[1].trim();
  const stylesheet = $('link[rel="stylesheet"][href^="/_nuxt/entry."]').first().attr("href");
  if (!logoSrc || !ja || !en || !stylesheet) throw new Error("Shibuya branding not found / 渋谷区のサイト情報が見つかりません");
  const [logo, css] = await Promise.all([
    download(new URL(logoSrc, home.url), fetcher),
    download(new URL(stylesheet, home.url), fetcher),
  ]);
  const styles = css.bytes.toString("utf8");
  const color = (value?: string) => value?.replace(/^#([a-f\d])([a-f\d])([a-f\d])$/i, "#$1$1$2$2$3$3");
  const primary = color(styles.match(/--vc-clr-primary:\s*(#[a-f\d]+)(?=[;}])/i)?.[1]);
  const accent = color(styles.match(/\.u-rich-editor-contents a\s*\{\s*color:\s*(#[a-f\d]+)/i)?.[1]);
  const theme = cityThemeSchema.parse({
    city: { ja, en }, logo: "sources/shibuya/logo.svg", colors: { primary, accent },
    site: home.url.href, cite: { logo: home.url.href },
  });
  writeFile(root, theme.logo, logo.bytes);
  writeJson(root, "bundles/shibuya/theme.json", theme);
  return theme;
}

export async function discover(root: string, id: string, input: string, fetcher = fetch, referenceInputs: string[] = []) {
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
  const theme = id.startsWith("shibuya/") ? await shibuyaTheme(root, fetcher) : undefined;
  return { files, theme };
}

export async function cachedSources(root: string, id: string): Promise<Map<string, string>> {
  const dir = `sources/${requestId.parse(id)}`;
  const manifest = manifestSchema.parse(readJson(root, `${dir}/source.json`));
  const entries = await Promise.all(Object.entries(manifest.files).map(async ([name, meta]) => {
    if (posix.basename(name) !== name || !/^(?:page\.html|form(?:-\d+)?\.(?:pdf|xlsx)|reference-\d+\.pdf)$/.test(name)) {
      throw new Error(`Invalid source filename / 無効な資料名: ${name}`);
    }
    const path = `${dir}/${name}`;
    const bytes = readFileSync(repoPath(root, path));
    if (sha256(bytes) !== meta.sha256) throw new Error(`Source hash mismatch / 資料のハッシュが不一致: ${path}`);
    if (name.endsWith(".html")) return [path, htmlText(bytes.toString("utf8"))] as const;
    if (name.endsWith(".xlsx")) return undefined; // Cached blank artifact, not extracted evidence or fill support.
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
