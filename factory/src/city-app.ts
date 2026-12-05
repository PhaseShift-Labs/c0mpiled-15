import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { repoPath } from "./storage.ts";
import { createRuntime } from "./runtime.ts";
import { slug } from "./types.ts";

/** What the factory records about a city app it started, so it can recognise and stop exactly that process. */
export type CityAppRecord = { city: string; port: string; pid: number; command: string; started: string };

const recordPath = (city: string) => `runs/city-app-${city}.json`;

export type ProbeState = "down" | "serving" | "stale" | "other" | "unmarked";

/**
 * Ask the app who it is via GET /api/health ({app: "cityagent", city, procedures: ["<id>@<version>"]}), never
 * following a redirect (a redirecting server is treated as a different app). serving: this city, with every expected procedure version loaded. stale: this city, older versions.
 * other: a different app or city. unmarked: an app without the readiness marker. down: nothing answers.
 * This proves which city and runtime versions the server has loaded, not which version a page has rendered;
 * the gate's page smoke checks the rendered version separately.
 */
export async function probeCityApp(url: URL, city: string, expected: string[]): Promise<ProbeState> {
  let response: Response;
  try {
    // Never follow a redirect (equivalent to redirect: "error", but Node reports that as a generic network failure).
    response = await fetch(new URL("/api/health", url), { redirect: "manual", signal: AbortSignal.timeout(5_000) });
  } catch {
    return "down"; // nothing is listening yet
  }
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); return "other"; }
  if (response.status === 404) { await response.body?.cancel(); return "unmarked"; }
  // A dev server answers 5xx while it compiles a route for the first time: it is still starting, not another app.
  if (response.status >= 500) { await response.body?.cancel(); return "down"; }
  if (!response.ok) { await response.body?.cancel(); return "other"; }
  let health: { app?: unknown; city?: unknown; procedures?: unknown };
  try { health = await response.json(); } catch { return "unmarked"; }
  if (health.app !== "cityagent" || health.city !== city || !Array.isArray(health.procedures)) return "other";
  const loaded = new Set(health.procedures.filter((p): p is string => typeof p === "string"));
  return expected.every((p) => loaded.has(p)) ? "serving" : "stale";
}

/** The procedure versions this factory assembled for the city: what a serving app must have loaded. */
export function expectedProcedures(root: string, city: string): string[] {
  return createRuntime(root).listRequestTypes(city).map(({ id, version }) => `${id}@${version}`).sort();
}

function readRecord(root: string, city: string): CityAppRecord | undefined {
  try { return JSON.parse(readFileSync(repoPath(root, recordPath(city)), "utf8")); } catch { return undefined; }
}

/** The process's command line, or undefined if it isn't running. */
function commandOf(pid: number): string | undefined {
  try { return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim() || undefined; } catch { return undefined; }
}

/**
 * Make sure THIS city's app is serving at `url` before anything is tested or linked. Reuse only an app whose
 * /api/health names this city with every assembled procedure version loaded; refuse anything else. Otherwise
 * start `npm --prefix app run dev` for the city on that port, record pid/port/city/command in runs/, and wait until
 * its health marker reports this city and the assembled versions. Loopback only; the environment (including any model key) is inherited, never read here.
 */
export async function ensureCityApp(root: string, city: string, url: URL | string,
  { timeoutMs = 90_000, keep = false, runDir }: { timeoutMs?: number; keep?: boolean; runDir?: string } = {}):
  Promise<{ started: boolean; stop: () => void; pid?: number }> {
  slug.parse(city);
  const target = new URL(url);
  if (target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname) || !target.port) {
    throw new Error("City app URL must be http://127.0.0.1:<port> / 自治体アプリの URL はローカルのポートを指定してください");
  }
  const expected = expectedProcedures(root, city);
  if (!expected.length) throw new Error(`Nothing assembled for ${city} yet / ${city} のアプリが未生成です`);
  const state = await probeCityApp(target, city, expected);
  if (state === "other") {
    throw new Error(`Port ${target.port} is serving a different app, not ${city} / ポート ${target.port} では別のアプリが動いています`);
  }
  if (state === "unmarked") {
    throw new Error(`Port ${target.port} has no /api/health readiness marker; update the app / 準備確認用の /api/health がありません`);
  }
  if (state === "stale") {
    throw new Error(`The ${city} app on port ${target.port} has older procedure versions loaded; restart it / 古い版を読み込んでいます。再起動してください`);
  }
  if (state === "serving") {
    // A recorded app for this city on another port means two servers claim the city; refuse rather than guess.
    const recorded = readRecord(root, city);
    if (recorded && recorded.port !== target.port && commandOf(recorded.pid)) {
      throw new Error(`${city} is recorded on port ${recorded.port}, not ${target.port} / 記録と異なるポートです`);
    }
    return { started: false, stop: () => {} };
  }
  mkdirSync(repoPath(root, "runs"), { recursive: true });
  const log = openSync(repoPath(root, `runs/app-${city}-${target.port}.log`), "a");
  const args = ["--prefix", "app", "run", "dev", "--", "--port", target.port];
  // keep: the app outlives this build (so "Open the app" works afterwards) in its own process group.
  const child: ChildProcess = spawn("npm", args, {
    cwd: root, env: { ...process.env, FACTORY_CITY: city }, stdio: ["ignore", log, log], detached: keep,
  });
  if (!child.pid) throw new Error("City app did not start / 自治体アプリを起動できません");
  const record: CityAppRecord = { city, port: target.port, pid: child.pid, command: `npm ${args.join(" ")}`, started: new Date().toISOString() };
  writeFileSync(repoPath(root, recordPath(city)), `${JSON.stringify(record, null, 2)}\n`);
  if (runDir) writeFileSync(repoPath(root, `${runDir}/city-app.json`), `${JSON.stringify(record, null, 2)}\n`);
  if (keep) child.unref();
  const stop = () => {
    if (child.exitCode !== null || !child.pid) return;
    try { process.kill(keep ? -child.pid : child.pid, "SIGTERM"); } catch { /* already gone */ }
  };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`City app exited (${child.exitCode}); see runs/app-${city}-${target.port}.log`);
    const now = await probeCityApp(target, city, expected);
    if (now === "serving") return { started: true, stop, pid: child.pid };
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  stop();
  throw new Error(`City app did not start within ${Math.round(timeoutMs / 1000)} s / 自治体アプリが起動しません`);
}

/**
 * Stop the city app this factory started, and only that: the recorded pid must still be running a command that
 * matches the recorded one (npm … run dev … --port <port>). Anything else is left alone. Returns whether it stopped.
 */
export function stopCityApp(root: string, city: string): boolean {
  slug.parse(city);
  const record = readRecord(root, city);
  if (!record) return false;
  const command = commandOf(record.pid);
  const ours = !!command && command.includes("run dev") && command.includes(`--port ${record.port}`);
  if (ours) {
    try { process.kill(-record.pid, "SIGTERM"); } catch {
      try { process.kill(record.pid, "SIGTERM"); } catch { /* already gone */ }
    }
  }
  // Either way the record is done: we stopped it, it's gone, or the pid now belongs to something else.
  if (existsSync(repoPath(root, recordPath(city)))) rmSync(repoPath(root, recordPath(city)));
  return ours;
}
