import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { amendSources } from "./amend.ts";
import { assemble } from "./assemble.ts";
import { catalog } from "./catalog.ts";
import { ensureCityApp } from "./city-app.ts";
import { explore, type ExploreEvent } from "./explore.ts";
import { cityIssues } from "./issues.ts";
import { cityIntro } from "./intro.ts";
import { cachedProcedures, checkForUpdates } from "./maintain.ts";
import { triageProcedures } from "./triage.ts";
import { anthropicCompiler } from "./model.ts";
import { locateCity } from "./locate.ts";
import { resolveCity, type CityCandidate } from "./resolve.ts";
import { createRuntime } from "./runtime.ts";
import { officialUrl, setCityIdentity } from "./sources.ts";
import { repoPath, writeJson } from "./storage.ts";
import { requestId, slug } from "./types.ts";

const page = fileURLToPath(new URL("../console/index.html", import.meta.url));
const assets = fileURLToPath(new URL("../console/", import.meta.url));
const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
const defaultApps: Record<string, string> = {
  boston: "http://127.0.0.1:3201", shibuya: "http://127.0.0.1:3202", shinjuku: "http://127.0.0.1:3203",
};

/** Each city gets its own loopback port for its live app: configured ones first, else a stable port per city. */
function appUrlFor(city: string): string {
  const configured = appUrls()[city];
  if (configured) return configured;
  let hash = 0;
  for (const c of city) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `http://127.0.0.1:${3500 + (hash % 400)}`;
}

function appUrls(): Record<string, string> {
  try {
    return { ...defaultApps, ...JSON.parse(process.env.FACTORY_CITY_URLS || "{}") };
  } catch {
    return defaultApps;
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error("Request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Runs the console's only mutation is allowed from: this machine, this origin, JSON. */
function localRequest(req: IncomingMessage, port: number): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const origin = req.headers.origin;
  return hosts.includes(req.headers.host ?? "") &&
    (!origin || hosts.some((host) => origin === `http://${host}`)) &&
    (req.method === "GET" || (req.headers["content-type"] ?? "").startsWith("application/json"));
}

/**
 * Official page URL → procedure slug already cached for this city, so a page that was discovered before keeps its
 * slug (and its frozen test sets) instead of getting a new URL-derived one.
 */
export function cachedSlugs(root: string, city: string): Map<string, string> {
  const map = new Map<string, string>();
  let procs: string[] = [];
  try {
    procs = readdirSync(repoPath(root, `sources/${slug.parse(city)}`), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch { return map; }
  for (const proc of procs) {
    try {
      const { url } = JSON.parse(readFileSync(repoPath(root, `sources/${city}/${proc}/source.json`), "utf8")) as { url?: unknown };
      if (typeof url === "string" && slug.safeParse(proc).success) map.set(new URL(url).href, proc);
    } catch { /* not a cached procedure */ }
  }
  return map;
}

export function withCachedSlugs<T extends { proc: string; url: string }>(entries: T[], cached: Map<string, string>): T[] {
  const reused = entries.map((entry) => ({ ...entry, proc: cached.get(entry.url) ?? entry.proc }));
  // A URL-derived slug must not collide with a reused one for a different page.
  const taken = new Set(reused.filter((e) => cached.has(e.url)).map((e) => e.proc));
  return reused.map((e) => !cached.has(e.url) && taken.has(e.proc) ? { ...e, proc: `${e.proc}-new` } : e);
}

/**
 * The existing city whose discovered official site is this home page's host (www. ignored), so a resolver slug such
 * as "shibuya-city" maps back to "shibuya" and keeps its cached sources, frozen tests, app address and history.
 */
export function existingCityFor(root: string, home: string): string | undefined {
  const host = (h: string) => h.replace(/^www\./, "");
  let target: string;
  try { target = host(new URL(home).hostname); } catch { return undefined; }
  let dirs: string[] = [];
  try { dirs = readdirSync(repoPath(root, "bundles"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return undefined; }
  for (const dir of dirs.sort()) {
    if (!slug.safeParse(dir).success) continue;
    try {
      const { site } = JSON.parse(readFileSync(repoPath(root, `bundles/${dir}/theme.json`), "utf8")) as { site?: unknown };
      if (typeof site === "string" && host(new URL(site).hostname) === target) return dir;
    } catch { /* no theme for this city */ }
  }
  return undefined;
}

/**
 * Builds started from the console outlive the console: each is spawned detached with its output in a log file, and
 * {city, pid, started, log} is kept in runs/console-builds.json. "Running" is derived from that record (is the pid
 * still alive?), so a restarted console still shows a build as running, with its log, and still allows one per city.
 */
export type ConsoleBuild = { city: string; pid: number; started: string; log: string };
const BUILDS = "runs/console-builds.json";

export function readBuilds(root: string): Record<string, ConsoleBuild> {
  try { return JSON.parse(readFileSync(repoPath(root, BUILDS), "utf8")); } catch { return {}; }
}

function writeBuilds(root: string, builds: Record<string, ConsoleBuild>) {
  writeJson(root, BUILDS, builds);
}

export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/** The city's console build if its process is still alive; a dead one's record is cleared. */
export function activeBuild(root: string, city: string): ConsoleBuild | undefined {
  const builds = readBuilds(root);
  const build = builds[city];
  if (!build) return undefined;
  if (pidAlive(build.pid)) return build;
  delete builds[city];
  writeBuilds(root, builds);
  return undefined;
}

export function recordBuild(root: string, build: ConsoleBuild) {
  writeBuilds(root, { ...readBuilds(root), [build.city]: build });
}

/** The last lines of a city's console build log (from the file, so it survives a console restart). */
function logTail(root: string, city: string, lines = 40): string[] {
  try {
    return readFileSync(repoPath(root, `runs/console-build-${city}.log`), "utf8").split("\n").filter(Boolean).slice(-lines).map((l) => l.slice(0, 300));
  } catch { return []; }
}

export function startConsole(root: string, port = 3300) {
  // Catalog results this console has offered: a build may only use procedures picked from them.
  const offered = new Map<string, string>();
  // Titles of offered pages (url → link text), so a run keeps showing real titles instead of slugs.
  const offeredTitles = new Map<string, string>();
  const remember = (entry: { url: string; proc: string; title?: string }) => {
    offered.set(entry.url, entry.proc);
    if (entry.title) offeredTitles.set(entry.url, entry.title);
  };
  // Procedure titles chosen in this console, persisted so reloads and later runs never fall back to raw slugs.
  const titlesFile = "runs/procedure-titles.json";
  const readTitles = (): Record<string, string> => {
    try { return JSON.parse(readFileSync(repoPath(root, titlesFile), "utf8")); } catch { return {}; }
  };
  // Candidates this console has resolved: only these can be selected (government domains only).
  const resolved = new Map<string, CityCandidate>();
  // Pre-select the real procedures: one model call when a key is set, title words otherwise.
  const triage = <T extends { title: string; url: string }>(entries: T[]) =>
    triageProcedures(entries, process.env.ANTHROPIC_API_KEY ? anthropicCompiler() : undefined);
  const isBuilding = (city: string) => !!activeBuild(root, city);
  const checking = new Set<string>();
  // Site explorations in progress or done (one per city), streamed to the page through /api/state.
  type Exploration = { city: string; home: string; goal?: string; running: boolean; visited: number; found: number;
    events: (ExploreEvent & { at: string })[]; procedures?: unknown[]; error?: string; started: string };
  const explorations = new Map<string, Exploration>();
  // City apps the console was asked to start (Live app → "Start the app"); never blocks anything else.
  const appStarts = new Map<string, { starting: boolean; error?: string }>();

  function cities() {
    const runtime = createRuntime(root);
    const urls = appUrls();
    let dirs: string[] = [];
    try {
      dirs = readdirSync(repoPath(root, "bundles"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch { /* no bundles yet */ }
    return dirs.filter((city) => slug.safeParse(city).success).map((city) => {
      const theme = runtime.getTheme(city);
      return {
        city, name: theme?.city ?? null, colors: theme?.colors ?? null, app: urls[city] ?? appUrlFor(city),
        // What discovery worked around (shown as "Auto-fixed"), and whether a person set the name.
        auto_fixes: theme?.auto_fixes ?? [], name_source: theme?.name_source ?? null,
        logo: theme?.logo && existsSync(repoPath(root, theme.logo)) ? `/api/logo?city=${city}` : null,
        building: isBuilding(city),
        procedures: runtime.listRequestTypes(city).map((bundle) => {
          const report = runtime.latestReport(bundle.id);
          const g2 = report?.version === bundle.version ? report.g2_holdouts : undefined;
          return {
            id: bundle.id, title: bundle.title, version: bundle.version, life_events: bundle.life_events ?? [],
            g1: report?.version === bundle.version ? report.g1_citations : null,
            g2: g2 ? { passed: g2.passed, total: g2.total } : null,
            g2_visible: report?.version === bundle.version && report.g2_visible
              ? { passed: report.g2_visible.passed, total: report.g2_visible.total } : null,
          };
        }),
      };
    });
  }

  function runs() {
    let dirs: string[] = [];
    try {
      dirs = readdirSync(repoPath(root, "runs")).filter((d) => /-build-[a-z0-9-]+$/.test(d));
    } catch { /* no runs yet */ }
    return dirs.sort().reverse().slice(0, 30).map((dir) => ({ dir, city: dir.replace(/^.*-build-/, ""), events: events(dir) }));
  }

  function events(dir: string) {
    const path = repoPath(root, `runs/${dir}/events.jsonl`);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  }

  /** The located-city payload the page already understands, for a chosen candidate. */
  async function select(c: CityCandidate) {
    const guides = c.guides.length ? c.guides : [{ title: c.name.local ?? c.name.en ?? c.label, url: c.home }];
    const entries = await triage(withCachedSlugs(await catalog(guides[0].url).catch(() => []), cachedSlugs(root, c.slug)));
    for (const entry of entries) remember(entry);
    return { city: c.slug, home: c.home, label: c.label, name: { en: c.name.en, ja: c.name.local }, guides, entries };
  }

  /** Start `factory <args>` for a city (argv array, never a shell), one at a time per city, detached, with its log in a file. */
  function spawnFactory(city: string, args: string[]) {
    // FACTORY_PREVIEW: the build starts the city app as soon as the first procedure is in it, for the live view.
    const env = { ...process.env, FACTORY_APP_URL: appUrlFor(city), FACTORY_PREVIEW: "1" };
    mkdirSync(repoPath(root, "runs"), { recursive: true });
    const log = `runs/console-build-${city}.log`;
    const fd = openSync(repoPath(root, log), "a");
    appendFileSync(fd, `--- ${new Date().toISOString()} factory ${args.join(" ")}\n`);
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args],
      { cwd: root, env, stdio: ["ignore", fd, fd], detached: true });
    closeSync(fd);
    if (!child.pid) throw new Error("Build did not start / ビルドを開始できません");
    child.unref();
    recordBuild(root, { city, pid: child.pid, started: new Date().toISOString(), log });
    child.on("exit", (code) => {
      try { appendFileSync(repoPath(root, log), `exit ${code}\n`); } catch { /* log removed */ }
      const builds = readBuilds(root);
      if (builds[city]?.pid === child.pid) { delete builds[city]; writeBuilds(root, builds); }
    });
  }

  /**
   * Rebuild one procedure from its cached official page (build reuses the snapshot and the frozen test sets).
   * Used by Retry and after an optional edit; it never needs anything from a person to finish.
   */
  function rebuild(id: string) {
    const [city, proc] = requestId.parse(id).split("/");
    const { url } = JSON.parse(readFileSync(repoPath(root, `sources/${id}/source.json`), "utf8")) as { url?: unknown };
    if (typeof url !== "string") throw new Error("No cached official page for this procedure / 公式ページが未取得です");
    spawnFactory(city, ["build", city, `${slug.parse(proc)}=${officialUrl(url).href}`, "--no-gate"]);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (!localRequest(req, port)) return send(res, 403, { error: "local requests only / ローカルからのみ" });
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(readFileSync(page));
      }
      // Page modules, styles and bundled fonts under factory/console only (no dots or slashes beyond the pattern).
      const asset = url.pathname.match(/^\/console\/((?:fonts\/)?[a-z0-9-]+\.(js|css|woff2))$/);
      if (req.method === "GET" && asset) {
        const file = `${assets}${asset[1]}`;
        if (!existsSync(file)) return send(res, 404, { error: "not found" });
        const type = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", woff2: "font/woff2" }[asset[2]]!;
        res.writeHead(200, { "Content-Type": type, "Cache-Control": asset[2] === "woff2" ? "max-age=86400" : "no-store" });
        return res.end(readFileSync(file));
      }
      if (req.method === "GET" && url.pathname === "/api/logo") {
        // The city emblem discovered from its official site, shown in the run headline.
        const city = slug.parse(url.searchParams.get("city"));
        const logo = createRuntime(root).getTheme(city)?.logo;
        if (!logo || !logo.startsWith(`sources/${city}/logo.`) || !existsSync(repoPath(root, logo))) return send(res, 404, { error: "not found" });
        const ext = logo.split(".").pop()!;
        const type = ({ svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" } as Record<string, string>)[ext];
        if (!type) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "X-Content-Type-Options": "nosniff" });
        return res.end(readFileSync(repoPath(root, logo)));
      }
      if (req.method === "GET" && url.pathname === "/api/bundle") {
        // Compiled specs are public outputs (official facts with quotes); hidden tests are never served.
        const id = requestId.parse(url.searchParams.get("id"));
        const runtime = createRuntime(root);
        return send(res, 200, { bundle: runtime.getRequestType(id), report: runtime.latestReport(id) });
      }
      if (req.method === "GET" && url.pathname === "/api/city-intro") {
        // A welcome card (Wikipedia summary and photo), never evidence: nothing here is cited or compiled.
        const intro = await cityIntro(root, slug.parse(url.searchParams.get("city")), url.searchParams.get("lang") === "ja" ? "ja" : "en").catch(() => undefined);
        return intro ? send(res, 200, intro) : send(res, 404, { error: "no intro" });
      }
      if (req.method === "GET" && url.pathname === "/api/issues") {
        // Resident and staff reports sent from the city app (read-only here), each with the factory step that answers it.
        return send(res, 200, { groups: cityIssues(root, slug.parse(url.searchParams.get("city"))) });
      }
      if (req.method === "POST" && url.pathname === "/api/updates") {
        // Maintenance: re-fetch the official pages behind each built procedure and report what changed (nothing is
        // overwritten; changed snapshots are staged as candidates for a rebuild).
        const body = await readBody(req) as { city?: unknown };
        const city = slug.parse(body?.city);
        if (checking.has(city)) return send(res, 409, { error: `Already checking ${city} / 確認中です` });
        checking.add(city);
        try {
          const ids = cachedProcedures(root, city).slice(0, 30);
          const results: { id: string; files: Awaited<ReturnType<typeof checkForUpdates>>; error?: string }[] = [];
          for (let i = 0; i < ids.length; i += 4) {
            results.push(...await Promise.all(ids.slice(i, i + 4).map(async (id) => {
              try { return { id, files: await checkForUpdates(root, id) }; }
              catch (error) { return { id, files: [], error: error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "error" }; }
            })));
          }
          return send(res, 200, { checked: new Date().toISOString(), results });
        } finally {
          checking.delete(city);
        }
      }
      if (req.method === "GET" && url.pathname === "/api/tests") {
        // The VISIBLE test set only (tests/<city>/<proc>.jsonl, public by design, with its evidence quotes) plus the
        // latest report's visible results. The hidden validation set (holdouts/) is never read here: only its
        // aggregate score from the gate report is passed through.
        const id = requestId.parse(url.searchParams.get("id"));
        const runtime = createRuntime(root);
        let bundle: ReturnType<typeof runtime.getRequestType> | undefined;
        try { bundle = runtime.getRequestType(id); } catch { bundle = undefined; }
        const path = repoPath(root, `tests/${id}.jsonl`);
        const cases = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((line) => {
          try {
            const c = JSON.parse(line);
            return [{ id: String(c.id ?? ""), lang: c.lang === "ja" ? "ja" : "en", class: String(c.class ?? ""), input: String(c.input ?? ""),
              expect: { outcome: String(c.expect?.outcome ?? ""), must_mention: Array.isArray(c.expect?.must_mention) ? c.expect.must_mention.map(String) : [],
                must_cite: c.expect?.must_cite === true },
              evidence: Array.isArray(c.evidence) ? c.evidence.slice(0, 3).map((e: { source?: unknown; quote?: unknown }) => ({ source: String(e.source ?? ""), quote: String(e.quote ?? "") })) : [] }];
          } catch { return []; }
        }) : [];
        const report = runtime.latestReport(id);
        const scored = report && (!bundle || report.version === bundle.version) ? report : null;
        return send(res, 200, {
          id, title: bundle?.title ?? null, cases,
          visible: scored?.g2_visible ?? null,
          hidden: scored?.g2_holdouts ? { passed: scored.g2_holdouts.passed, total: scored.g2_holdouts.total } : null,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/app-status") {
        // Is THIS city's app answering? Its /api/health marker must name the city (never follow a redirect); only
        // loopback URLs the console already knows are probed. Works for runs that started before live preview.
        const city = slug.parse(url.searchParams.get("city"));
        const target = appUrlFor(city);
        let serving = false;
        let procedures: string[] = [];
        try {
          const app = new URL(target);
          if (app.protocol === "http:" && ["127.0.0.1", "localhost"].includes(app.hostname)) {
            const probe = await fetch(new URL("/api/health", app), { redirect: "manual", signal: AbortSignal.timeout(2_000) });
            if (probe.ok) {
              const health = await probe.json() as { app?: unknown; city?: unknown; procedures?: unknown };
              serving = health.app === "cityagent" && health.city === city;
              if (serving && Array.isArray(health.procedures)) procedures = health.procedures.filter((p): p is string => typeof p === "string");
            } else await probe.body?.cancel();
          }
        } catch { serving = false; }
        return send(res, 200, { serving, url: target, procedures, ...appStarts.get(city) });
      }
      if (req.method === "POST" && url.pathname === "/api/app/start") {
        // Start this city's app for the live view (same verified launcher as builds); answers at once, never blocks.
        const body = await readBody(req) as { city?: unknown };
        const city = slug.parse(body?.city);
        if (!appStarts.get(city)?.starting) {
          appStarts.set(city, { starting: true });
          ensureCityApp(root, city, appUrlFor(city), { keep: true })
            .then(() => appStarts.set(city, { starting: false }))
            .catch((error) => appStarts.set(city, { starting: false,
              error: (error instanceof Error ? error.message.split("\n")[0] : String(error)).slice(0, 200) }));
        }
        return send(res, 202, { starting: true, city, url: appUrlFor(city) });
      }
      if (req.method === "POST" && url.pathname === "/api/explore") {
        // Explore the city's official site for its resident procedures (bounded; government domain only).
        const body = await readBody(req) as { city?: unknown; home?: unknown; goal?: unknown };
        const city = slug.parse(body?.city);
        if (typeof body?.home !== "string") return send(res, 400, { error: "home required" });
        const home = officialUrl(body.home).href;
        // Only a home page this console resolved for this city, or the city's own discovered site.
        const known = [...resolved.values()].some((c) => c.home === home && c.slug === city) ||
          (() => { try { return new URL(createRuntime(root).getTheme(city)?.site ?? "").hostname === new URL(home).hostname; } catch { return false; } })();
        if (!known) return send(res, 400, { error: "Unknown city site; search again / もう一度検索してください" });
        if (explorations.get(city)?.running) return send(res, 409, { error: `Already exploring ${city} / 探索中です` });
        const goal = typeof body.goal === "string" && body.goal.trim() ? body.goal.trim().slice(0, 80) : undefined;
        const state: Exploration = { city, home, goal, running: true, visited: 0, found: 0, events: [], started: new Date().toISOString() };
        explorations.set(city, state);
        explore(home, {
          model: process.env.ANTHROPIC_API_KEY ? anthropicCompiler({ fast: true }) : undefined, goal,
          onProgress: (event) => {
            if (event.kind === "visit") state.visited++;
            if (event.kind === "found") state.found++;
            state.events.push({ ...event, at: new Date().toISOString() });
            if (state.events.length > 50) state.events.shift();
          },
        }).then((result) => {
          // Reuse slugs of pages cached before (so their frozen tests are kept); only these can be built.
          const entries = withCachedSlugs(result.procedures.map((p) => ({ ...p, likely: true })), cachedSlugs(root, city));
          for (const entry of entries) remember(entry);
          state.procedures = entries;
          state.visited = result.visited;
          state.found = entries.length;
        }).catch((error) => {
          state.error = (error instanceof Error ? error.message.split("\n")[0] : String(error)).slice(0, 200);
        }).finally(() => { state.running = false; });
        return send(res, 202, { started: true, city });
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        return send(res, 200, { cities: cities(), runs: runs(), titles: readTitles(), explore: Object.fromEntries(explorations),
          apps: Object.fromEntries(appStarts),
          logs: Object.fromEntries(cities().map(({ city }) => [city, logTail(root, city)]).filter(([, lines]) => lines.length)) });
      }
      if (req.method === "POST" && url.pathname === "/api/locate") {
        // City name + country in; the factory finds the official site and its procedure guides itself.
        const body = await readBody(req) as { name?: unknown; country?: unknown };
        if (typeof body?.name !== "string" || typeof body?.country !== "string" || body.name.length > 60 || body.country.length > 40) {
          return send(res, 400, { error: "name and country required / 都市名と国が必要です" });
        }
        // When no naming pattern matches, ask the model for the official home page; locate still verifies it.
        const suggest = process.env.ANTHROPIC_API_KEY ? async (name: string, country: string) => {
          const reply = JSON.parse(await anthropicCompiler().generate(
            `What is the official municipal government home page of ${name}, ${country}? Reply {"url": "https://..."} with the home page only.`));
          return typeof reply?.url === "string" ? reply.url : undefined;
        } : undefined;
        const located = await locateCity(body.name, body.country, fetch, suggest);
        const entries = await triage(withCachedSlugs(await catalog(located.guides[0].url).catch(() => []), cachedSlugs(root, located.city)));
        for (const entry of entries) remember(entry);
        return send(res, 200, { ...located, entries });
      }
      if (req.method === "POST" && url.pathname === "/api/resolve") {
        // One free-text city (any language). The model proposes places; resolveCity verifies every home page.
        const body = await readBody(req) as { query?: unknown };
        if (typeof body?.query !== "string" || !body.query.trim() || body.query.length > 80) {
          return send(res, 400, { error: "city required / 都市名が必要です" });
        }
        const candidates = (await resolveCity(body.query, process.env.ANTHROPIC_API_KEY ? anthropicCompiler() : undefined))
          .map((c) => { const existing = existingCityFor(root, c.home); return existing ? { ...c, slug: existing } : c; });
        for (const c of candidates) resolved.set(c.home, c);
        // A single government-domain match goes straight to its procedures; otherwise the person chooses.
        const only = candidates.length === 1 && candidates[0].official === "government-domain";
        return send(res, 200, { candidates, selected: only ? await select(candidates[0]) : undefined });
      }
      if (req.method === "POST" && url.pathname === "/api/select") {
        const body = await readBody(req) as { home?: unknown };
        const candidate = typeof body?.home === "string" ? resolved.get(body.home) : undefined;
        if (!candidate) return send(res, 400, { error: "Unknown city; search again / もう一度検索してください" });
        // Choosing says which city was meant; it never turns a non-government site into official evidence.
        if (candidate.official !== "government-domain") {
          return send(res, 409, { error: "Not on a government domain; the factory can't use it as official evidence yet / 行政専用ドメインではないため、公式資料として使えません" });
        }
        return send(res, 200, await select(candidate));
      }
      if (req.method === "POST" && url.pathname === "/api/catalog") {
        const body = await readBody(req) as { url?: unknown; city?: unknown };
        if (typeof body?.url !== "string") return send(res, 400, { error: "url required" });
        const found = await catalog(officialUrl(body.url).href);
        const entries = await triage(typeof body.city === "string" && slug.safeParse(body.city).success
          ? withCachedSlugs(found, cachedSlugs(root, body.city)) : found);
        for (const entry of entries) remember(entry);
        return send(res, 200, { entries });
      }
      if (req.method === "POST" && url.pathname === "/api/runs") {
        const body = await readBody(req) as { city?: unknown; procedures?: unknown; gates?: unknown; fast?: unknown };
        const city = slug.parse(body?.city);
        if (isBuilding(city)) return send(res, 409, { error: `A build for ${city} is already running / 実行中です` });
        if (!Array.isArray(body.procedures) || !body.procedures.length || body.procedures.length > 24) {
          return send(res, 400, { error: "Pick 1–24 procedures / 手続きを1〜24件選んでください" });
        }
        const picked = body.procedures.map((value) => {
          const href = officialUrl(String(value)).href;
          const proc = offered.get(href);
          if (!proc) throw new Error("Only procedures from a catalog result can be built / カタログの手続きのみ");
          return `${slug.parse(proc)}=${href}`;
        });
        const titles = readTitles();
        for (const value of body.procedures) {
          const href = officialUrl(String(value)).href;
          const title = offeredTitles.get(href);
          if (title) titles[`${city}/${offered.get(href)}`] = title.slice(0, 120);
        }
        writeJson(root, titlesFile, titles);
        // argv array, never a shell: URLs and slugs are passed verbatim and validated above.
        // --fast (the build CLI's fast path) is passed only when asked for, since older CLIs reject unknown flags.
        spawnFactory(city, ["build", city, ...picked,
          ...(body.gates === false ? ["--no-gate"] : []), ...(body.fast === true ? ["--fast"] : [])]);
        return send(res, 202, { started: true, city });
      }
      // Optional edits: a person may improve any result at any time; nothing in the factory waits for these.
      if (req.method === "POST" && url.pathname === "/api/identity") {
        const body = await readBody(req) as { city?: unknown; en?: unknown; ja?: unknown; logoUrl?: unknown };
        const city = slug.parse(body?.city);
        if (isBuilding(city)) return send(res, 409, { error: `A build for ${city} is running; try again when it finishes / 実行中です` });
        const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : undefined;
        const logoUrl = text(body.logoUrl) ? officialUrl(String(body.logoUrl).trim()).href : undefined;
        const theme = await setCityIdentity(root, city, { en: text(body.en), ja: text(body.ja), logoUrl });
        // Re-assemble so the city app shows the new name or emblem; an app not built yet just keeps the theme.
        let assembled = false;
        try { assemble(root, city); assembled = true; } catch { /* nothing assembled yet */ }
        return send(res, 200, { city: theme.city, name_source: theme.name_source, assembled });
      }
      if (req.method === "POST" && url.pathname === "/api/amend") {
        const body = await readBody(req) as { id?: unknown; kind?: unknown; url?: unknown; text?: unknown };
        const id = requestId.parse(body?.id);
        const city = id.split("/")[0];
        if (isBuilding(city)) return send(res, 409, { error: `A build for ${city} is running; try again when it finishes / 実行中です` });
        if (body.kind === "url" && typeof body.url === "string") {
          await amendSources(root, id, { kind: "url", url: officialUrl(body.url.trim()).href });
        } else if (body.kind === "note" && typeof body.text === "string") {
          // A clarification is stored as staff-provided evidence, never as an official page.
          await amendSources(root, id, { kind: "note", text: body.text });
        } else {
          return send(res, 400, { error: "Give an official link or a short clarification / 公式リンクか補足を入力してください" });
        }
        rebuild(id);
        return send(res, 202, { started: true, city, id });
      }
      if (req.method === "POST" && url.pathname === "/api/retry") {
        const body = await readBody(req) as { id?: unknown; city?: unknown; run?: unknown };
        if (typeof body?.id === "string") {
          const id = requestId.parse(body.id);
          const city = id.split("/")[0];
          if (isBuilding(city)) return send(res, 409, { error: `A build for ${city} is running / 実行中です` });
          rebuild(id);
          return send(res, 202, { started: true, city, id });
        }
        const city = slug.parse(body?.city);
        if (isBuilding(city)) return send(res, 409, { error: `A build for ${city} is running / 実行中です` });
        // Re-assemble in place and record the outcome on the run being viewed, so its card updates.
        let ok = true;
        let detail: string;
        try {
          const { pages, city: manifest } = assemble(root, city);
          detail = `${pages} page(s), ${manifest}`;
        } catch (error) {
          ok = false;
          detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
        }
        const run = typeof body.run === "string" && new RegExp(`^[0-9TZ.-]+-build-${city}$`).test(body.run) ? body.run : undefined;
        if (run && existsSync(repoPath(root, `runs/${run}/events.jsonl`))) {
          appendFileSync(repoPath(root, `runs/${run}/events.jsonl`),
            `${JSON.stringify({ at: new Date().toISOString(), id: city, stage: "assemble city app", status: ok ? "passed" : "failed", detail })}\n`);
        }
        return send(res, ok ? 200 : 422, ok ? { assembled: true, detail } : { error: detail });
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 400, { error: error instanceof Error ? error.message.split("\n")[0].slice(0, 300) : "bad request" });
    }
  });
  server.listen(port, "127.0.0.1");
  return server;
}
