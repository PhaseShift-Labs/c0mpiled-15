import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { catalog } from "./catalog.ts";
import { createRuntime } from "./runtime.ts";
import { officialUrl } from "./sources.ts";
import { repoPath } from "./storage.ts";
import { requestId, slug } from "./types.ts";

const page = fileURLToPath(new URL("../console/index.html", import.meta.url));
const assets = fileURLToPath(new URL("../console/", import.meta.url));
const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
const defaultApps: Record<string, string> = {
  boston: "http://127.0.0.1:3201", shibuya: "http://127.0.0.1:3202", shinjuku: "http://127.0.0.1:3203",
};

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

export function startConsole(root: string, port = 3300) {
  // Catalog results this console has offered: a build may only use procedures picked from them.
  const offered = new Map<string, string>();
  const running = new Map<string, ChildProcess>();
  const logs = new Map<string, string[]>();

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
        city, name: theme?.city ?? null, colors: theme?.colors ?? null, app: urls[city] ?? null,
        building: running.has(city),
        procedures: runtime.listRequestTypes(city).map((bundle) => {
          const report = runtime.latestReport(bundle.id);
          const g2 = report?.version === bundle.version ? report.g2_holdouts : undefined;
          return {
            id: bundle.id, title: bundle.title, version: bundle.version, life_events: bundle.life_events ?? [],
            g1: report?.version === bundle.version ? report.g1_citations : null,
            g2: g2 ? { passed: g2.passed, total: g2.total } : null,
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

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (!localRequest(req, port)) return send(res, 403, { error: "local requests only / ローカルからのみ" });
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(readFileSync(page));
      }
      const asset = url.pathname.match(/^\/console\/([a-z0-9-]+\.js)$/);
      if (req.method === "GET" && asset) {
        const file = `${assets}${asset[1]}`;
        if (!existsSync(file)) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(readFileSync(file));
      }
      if (req.method === "GET" && url.pathname === "/api/bundle") {
        // Compiled specs are public outputs (official facts with quotes); hidden tests are never served.
        const id = requestId.parse(url.searchParams.get("id"));
        const runtime = createRuntime(root);
        return send(res, 200, { bundle: runtime.getRequestType(id), report: runtime.latestReport(id) });
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        return send(res, 200, { cities: cities(), runs: runs(),
          logs: Object.fromEntries([...logs].map(([city, lines]) => [city, lines.slice(-40)])) });
      }
      if (req.method === "POST" && url.pathname === "/api/catalog") {
        const body = await readBody(req) as { url?: unknown };
        if (typeof body?.url !== "string") return send(res, 400, { error: "url required" });
        const entries = await catalog(officialUrl(body.url).href);
        for (const entry of entries) offered.set(entry.url, entry.proc);
        return send(res, 200, { entries });
      }
      if (req.method === "POST" && url.pathname === "/api/runs") {
        const body = await readBody(req) as { city?: unknown; procedures?: unknown; gates?: unknown };
        const city = slug.parse(body?.city);
        if (running.has(city)) return send(res, 409, { error: `A build for ${city} is already running / 実行中です` });
        if (!Array.isArray(body.procedures) || !body.procedures.length || body.procedures.length > 12) {
          return send(res, 400, { error: "Pick 1–12 procedures / 手続きを1〜12件選んでください" });
        }
        const picked = body.procedures.map((value) => {
          const href = officialUrl(String(value)).href;
          const proc = offered.get(href);
          if (!proc) throw new Error("Only procedures from a catalog result can be built / カタログの手続きのみ");
          return `${slug.parse(proc)}=${href}`;
        });
        // argv array, never a shell: URLs and slugs are passed verbatim and validated above.
        const args = ["--disable-warning=ExperimentalWarning", cli, "build", city, ...picked, ...(body.gates === true ? [] : ["--no-gate"])];
        const env = { ...process.env, FACTORY_APP_URL: appUrls()[city] ?? process.env.FACTORY_APP_URL };
        const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
        running.set(city, child);
        const lines: string[] = [];
        logs.set(city, lines);
        const collect = (chunk: Buffer) => lines.push(...chunk.toString("utf8").split("\n").filter(Boolean).map((l) => l.slice(0, 300)));
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        child.on("close", (code) => {
          lines.push(`exit ${code}`);
          running.delete(city);
        });
        return send(res, 202, { started: true, city });
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 400, { error: error instanceof Error ? error.message.split("\n")[0].slice(0, 300) : "bad request" });
    }
  });
  server.listen(port, "127.0.0.1");
  return server;
}
