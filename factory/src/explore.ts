import { load } from "cheerio";
import type { CompilerModel } from "./model.ts";
import { download, normalizeQuote, officialUrl } from "./sources.ts";
import { lifeEvent } from "./types.ts";
import type { z } from "zod";

/** A resident procedure the explorer found on the official site, with a verbatim line that shows why. */
export type ExploredProcedure = {
  proc: string; title: string; url: string; life_event: z.infer<typeof lifeEvent>; reason: string; evidence: string;
};
export type ExploreEvent = { kind: "visit" | "found" | "skip"; url: string; title?: string; reason?: string };
export type ExploreOptions = {
  model?: CompilerModel; fetcher?: typeof fetch; goal?: string;
  maxPages?: number; deadlineMs?: number; onProgress?: (event: ExploreEvent) => void;
};

const procedureWords = /届|申請|手続|証明|手当|登録|交付|申込|助成|給付|許可|加入|免除|\bapply\b|application|permit|licen[cs]e|register|registration|certificate|request|claim|council tax|benefit/i;
const sectionWords = /引っ越し|転入|届出|手続|くらし|暮らし|子育て|妊娠|出産|開業|創業|税|ライフイベント|住民|\bmoving\b|permit|licen[cs]e|\bservices?\b|residents?|\bapply\b|life events?|council tax|housing|benefits?|registration|births?|parking/i;
const actionWords = /必要なもの|持ち物|必要書類|申請書|届出書|手続き|how to apply|apply (online|for)|documents you|you will need|you need to|eligib|deadline|fee|form/i;
const lowValue = /news|press|event|blog|consultation|job|vacanc|career|tender|お知らせ|新着|イベント|採用|入札|議会|statistics|統計|\.(pdf|jpe?g|png|zip|docx?|xlsx?)$/i;

function slugFromUrl(url: URL): string {
  const base = url.pathname.split("/").filter(Boolean).pop()?.replace(/\.html?$/i, "").toLowerCase() ?? "";
  return base.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "procedure";
}

function pageText($: ReturnType<typeof load>): string {
  $("script, style, noscript, template, nav, header, footer, [hidden], [aria-hidden=true]").remove();
  const main = $("main").first();
  const body = main.length ? main : $("body");
  body.find("br").replaceWith("\n");
  body.find("h1,h2,h3,h4,h5,h6,p,div,li,dt,dd,th,td,section,article").before("\n").after("\n");
  return body.text().split("\n").map(normalizeQuote).filter(Boolean).join("\n");
}

function parseJson(text: string): unknown {
  const match = text.match(/[[{][\s\S]*[\]}]/);
  return match ? JSON.parse(match[0]) : undefined;
}

/** robots.txt "User-agent: *" Disallow prefixes and Sitemap lines (simple, conservative parsing). */
function parseRobots(text: string): { disallow: string[]; sitemaps: string[] } {
  const disallow: string[] = [];
  const sitemaps: string[] = [];
  let applies = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (/^user-agent$/i.test(key)) applies = value === "*";
    else if (/^disallow$/i.test(key) && applies && value) disallow.push(value);
    else if (/^sitemap$/i.test(key) && value) sitemaps.push(value);
  }
  return { disallow, sitemaps };
}

/**
 * The factory's site explorer: find the resident procedure pages on a city's official site, not just the links on
 * one guide page. Bounded and locked to the home page's host on an official (government) domain; honours robots.txt.
 * Seeds from the home page and sitemaps, ranks what to open (model in batches, keywords without one), visits pages,
 * then classifies them as procedures or not. Every reported procedure carries a verbatim excerpt of its page.
 */
export async function explore(homeInput: URL | string, opts: ExploreOptions = {}) {
  const fetcher = opts.fetcher ?? fetch;
  const maxPages = opts.maxPages ?? 40;
  // Visiting stops at 70% of the budget so classification also finishes within it.
  const started = Date.now();
  const budget = opts.deadlineMs ?? 75_000;
  const deadline = started + budget * 0.7;
  const home = officialUrl(homeInput);
  const progress = opts.onProgress ?? (() => {});
  const sameSite = (url: URL) => url.hostname === home.hostname;
  let disallow: string[] = [];
  const allowed = (url: URL) => sameSite(url) && !disallow.some((prefix) => url.pathname.startsWith(prefix));

  const get = async (url: URL) => {
    const { bytes, url: final } = await download(officialUrl(url), fetcher);
    if (!sameSite(final)) throw new Error("left the site");
    return { text: bytes.toString("utf8"), url: final };
  };

  // 1. Seeds: robots.txt (rules and sitemaps), sitemap URLs, and the home page's links.
  // fromPage: found on a page the explorer opened (a hub's children are where procedures live).
  const candidates = new Map<string, { url: URL; label: string; fromPage?: boolean }>();
  const add = (href: string, label: string, base: URL, fromPage = false) => {
    try {
      const url = officialUrl(new URL(href, base));
      url.hash = "";
      if (!allowed(url) || lowValue.test(url.pathname)) return;
      const text = label.replace(/\s+/g, " ").trim().slice(0, 80);
      const known = candidates.get(url.href);
      // A link's own text beats a label derived from a sitemap path; keep both.
      if (known) {
        if (text && !known.label.includes(text)) known.label = `${text} ${known.label}`.slice(0, 120);
        known.fromPage ||= fromPage;
        return;
      }
      candidates.set(url.href, { url, label: text, fromPage });
    } catch { /* off-site, non-official or malformed */ }
  };
  let sitemaps: string[] = [];
  try {
    const robots = parseRobots((await get(new URL("/robots.txt", home))).text);
    disallow = robots.disallow;
    sitemaps = robots.sitemaps;
  } catch { /* no robots.txt */ }
  if (!sitemaps.length) sitemaps = [new URL("/sitemap.xml", home).href];
  let sitemap = false;
  const sitemapUrls: string[] = [];
  for (const [i, entry] of sitemaps.slice(0, 3).entries()) {
    try {
      const xml = (await get(new URL(entry))).text;
      const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
      sitemap = true;
      if (/<sitemapindex/i.test(xml)) {
        // One level of nesting: the first few child sitemaps.
        for (const child of locs.slice(0, 4)) {
          try { sitemapUrls.push(...[...(await get(new URL(child))).text.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1])); } catch { /* skip */ }
        }
      } else sitemapUrls.push(...locs);
    } catch { if (i === 0) { /* no sitemap */ } }
    if (sitemapUrls.length >= 2000) break;
  }
  for (const href of sitemapUrls.slice(0, 2000)) {
    let label = "";
    try { label = decodeURIComponent(new URL(href).pathname.split("/").filter(Boolean).join(" ").replace(/[-_]/g, " ")); } catch { /* raw path */ }
    add(href, label, home);
  }
  const homePage = await get(home);
  const $home = load(homePage.text);
  $home("a[href]").each((_, a) => { add(a.attribs.href, $home(a).text() || a.attribs.title || "", homePage.url); });

  // 2. Rank which candidates to open: model in batches, keywords without one.
  const opened = new Set<string>([home.href]);
  const goal = opts.goal?.trim();
  // A specific page (a leaf: no trailing slash, not an index) usually is the procedure; a hub only lists them.
  const isLeaf = (url: URL) => !url.pathname.endsWith("/") && !/\/index\.html?$/i.test(url.pathname);
  const keywordScore = (c: { url: URL; label: string; fromPage?: boolean }) => {
    const hay = `${c.label} ${decodeURIComponent(c.url.pathname)}`;
    const relevant = (procedureWords.test(hay) ? 2 : 0) + (sectionWords.test(hay) ? 1 : 0) + (goal && hay.toLowerCase().includes(goal.toLowerCase()) ? 3 : 0);
    return relevant ? relevant + (isLeaf(c.url) ? 2 : 0) + (c.fromPage ? 1 : 0) : 0;
  };
  const rank = async (pool: { url: URL; label: string; fromPage?: boolean }[], take: number): Promise<URL[]> => {
    // Specific (leaf) pages found on opened pages first, then other leaves, then sections; within each, by keywords.
    // Hubs' navigation menus add hundreds of section links that would otherwise crowd the leaves out of the batch.
    const order = (c: { url: URL; label: string; fromPage?: boolean }) =>
      (isLeaf(c.url) ? 4 : 0) + (c.fromPage ? 2 : 0) + Math.min(keywordScore(c), 6) / 6;
    const fresh = pool.filter((c) => !opened.has(c.url.href)).sort((a, b) => order(b) - order(a));
    // Never spend a round on more than three section pages.
    const limitHubs = (urls: URL[]) => {
      let hubs = 0;
      return urls.filter((u) => isLeaf(u) || ++hubs <= 3);
    };
    if (!fresh.length) return [];
    if (opts.model) {
      const chosen: string[] = [];
      for (let i = 0; i < Math.min(fresh.length, 240) && chosen.length < take; i += 80) {
        const batch = fresh.slice(i, i + 80);
        try {
          const reply = parseJson(await opts.model.generate(
            `You are exploring a city government's official website to find pages residents use to carry out ` +
            `procedures (registrations, applications, certificates, benefits, permits, local tax, insurance).` +
            `${goal ? ` The resident's situation: "${goal}".` : ""} From these links (text | path), choose up to ` +
            `${take - chosen.length} to open next. Strongly prefer SPECIFIC pages for one procedure (e.g. a move-in ` +
            `notification, a benefit application) over category or index pages; pick at most 3 category pages, and only ` +
            `if they likely lead to procedures not yet reachable. Skip news, events, jobs, consultations and advice-only ` +
            `pages. Reply {"open": ["<path>", ...]}.\n` +
            batch.map((c) => `${c.label || "-"} | ${c.url.pathname}${c.url.search}`).join("\n"))) as { open?: unknown };
          for (const path of Array.isArray(reply?.open) ? reply.open : []) {
            const hit = batch.find((c) => typeof path === "string" && (c.url.pathname + c.url.search === path || c.url.href === path));
            if (hit && !chosen.includes(hit.url.href)) chosen.push(hit.url.href);
          }
        } catch { /* fall through to keywords for this batch */ }
      }
      if (chosen.length) return limitHubs(chosen.map((href) => new URL(href))).slice(0, take);
    }
    return limitHubs(fresh.map((c) => ({ c, s: keywordScore(c) })).filter(({ s }) => s > 0)
      .sort((a, b) => b.s - a.s).map(({ c }) => c.url)).slice(0, take);
  };

  // 3. Visit pages in rounds (4 at a time) until the page budget or the deadline.
  const pages: { url: URL; title: string; text: string }[] = [];
  while (pages.length < maxPages && Date.now() < deadline) {
    const round = await rank([...candidates.values()], Math.min(12, maxPages - pages.length));
    if (!round.length) break;
    for (const url of round) opened.add(url.href);
    for (let i = 0; i < round.length && Date.now() < deadline; i += 4) {
      await Promise.all(round.slice(i, i + 4).map(async (url) => {
        if (pages.length >= maxPages) return;
        try {
          const page = await get(url);
          const $ = load(page.text);
          // Drop the site's own suffix ("…｜渋谷区ポータル", "… | Newham Council"): the city is already known.
          const title = normalizeQuote($("h1").first().text() || $("title").text())
            .replace(/(?:\s*[|｜]\s*|\s+[-–—]\s+)[^|｜]{1,40}$/u, (suffix, offset, whole) => whole.slice(0, offset).trim().length >= 2 ? "" : suffix)
            .slice(0, 120);
          $("a[href]").each((_, a) => { add(a.attribs.href, $(a).text(), page.url, page.url.href !== home.href); });
          pages.push({ url: page.url, title, text: pageText($) });
          progress({ kind: "visit", url: page.url.href, title });
        } catch (error) {
          progress({ kind: "skip", url: url.href, reason: error instanceof Error ? error.message.slice(0, 120) : "unreadable" });
        }
      }));
    }
  }

  // 4. Classify the visited pages; evidence must be a verbatim excerpt of the page.
  type Verdict = { url: string; procedure: boolean; life_event?: string; reason?: string; evidence?: string };
  const verdicts = new Map<string, Verdict>();
  const classifier = opts.model;
  if (classifier) {
    // Batches run concurrently so classification takes about one model call, not one per ten pages.
    await Promise.all(Array.from({ length: Math.ceil(pages.length / 10) }, (_, b) => pages.slice(b * 10, b * 10 + 10)).map(async (batch) => {
      try {
        const reply = parseJson(await classifier.generate(
          `For each official city web page below, decide whether it is a resident PROCEDURE page (it tells a resident how ` +
          `to do something: eligibility, steps, required documents, a form, fee or deadline) rather than advice, news, ` +
          `an event or a list of links. life_event is one of ${lifeEvent.options.join(", ")}. evidence must be copied ` +
          `verbatim from the page text (one short sentence, under 160 characters) showing it is a procedure.` +
          `${goal ? ` Resident's situation: "${goal}".` : ""}\nReply [{"url","procedure","life_event","reason","evidence"}].\n\n` +
          batch.map((p) => `URL: ${p.url.href}\nTITLE: ${p.title}\nTEXT: ${p.text.slice(0, 1500)}`).join("\n\n---\n\n")));
        // Accept a bare list or a list wrapped in an object ({"pages": [...]}).
        const list = Array.isArray(reply) ? reply
          : Object.values((reply ?? {}) as Record<string, unknown>).find(Array.isArray) ?? [];
        for (const v of list as Verdict[]) if (v && typeof v.url === "string") verdicts.set(v.url, v);
      } catch { /* this batch falls back to the keyword heuristic */ }
    }));
  }
  const procedures: (ExploredProcedure & { goalHit: boolean })[] = [];
  const slugs = new Map<string, number>();
  const seenTitles = new Set<string>();
  for (const page of pages) {
    const v = verdicts.get(page.url.href);
    const text = normalizeQuote(page.text.replaceAll("\n", " "));
    let evidence = "";
    let isProcedure: boolean;
    let event: z.infer<typeof lifeEvent> = "other";
    let reason: string;
    if (v) {
      isProcedure = v.procedure === true;
      const quoted = normalizeQuote(String(v.evidence ?? "")).slice(0, 160);
      evidence = quoted && text.includes(quoted) ? quoted : "";
      const parsed = lifeEvent.safeParse(v.life_event);
      event = parsed.success ? parsed.data : "other";
      reason = String(v.reason ?? "").slice(0, 200);
      // A claim without verbatim evidence from the page is not trusted.
      if (isProcedure && !evidence) { isProcedure = false; reason = "no verbatim evidence on the page"; }
    } else {
      isProcedure = procedureWords.test(page.title) && actionWords.test(page.text);
      const line = page.text.split("\n").find((l) => actionWords.test(l)) ?? "";
      evidence = normalizeQuote(line).slice(0, 160);
      reason = isProcedure ? "title names a procedure and the page explains what to do" : "not a procedure page";
    }
    if (!isProcedure) { progress({ kind: "skip", url: page.url.href, title: page.title, reason }); continue; }
    // The same page is often reachable at several addresses; keep the first of each title.
    const titleKey = normalizeQuote(page.title).toLowerCase();
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);
    let proc = slugFromUrl(page.url);
    const n = (slugs.get(proc) ?? 0) + 1;
    slugs.set(proc, n);
    if (n > 1) proc = `${proc}-${n}`;
    const goalHit = !!goal && `${page.title} ${page.text.slice(0, 2000)}`.toLowerCase().includes(goal.toLowerCase());
    procedures.push({ proc, title: page.title, url: page.url.href, life_event: event, reason, evidence, goalHit });
    progress({ kind: "found", url: page.url.href, title: page.title, reason });
  }
  // 5. Goal matches first, then grouped by life event.
  procedures.sort((a, b) => Number(b.goalHit) - Number(a.goalHit) || a.life_event.localeCompare(b.life_event));
  return { procedures: procedures.map(({ goalHit: _g, ...p }) => p), visited: pages.length, sitemap };
}
