import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { repoPath } from "./storage.ts";
import { slug } from "./types.ts";

/** What the factory records about a city app it started, so it can recognise and stop exactly that process. */
export type CityAppRecord = { city: string; port: string; pid: number; command: string; started: string };

const recordPath = (city: string) => `runs/city-app-${city}.json`;

/** The city's official names (from its discovered theme and generated manifest): the identity a serving app must show. */
export function cityIdentity(root: string, city: string): string[] {
  const names = new Set<string>();
  for (const path of [`bundles/${city}/theme.json`, `app/generated/${city}/city.json`]) {
    try {
      const data = JSON.parse(readFileSync(repoPath(root, path), "utf8"));
      const name = data.city ?? data.name;
      for (const value of [name?.en, name?.ja]) if (typeof value === "string" && value.trim()) names.add(value.trim());
    } catch { /* not discovered or assembled yet */ }
  }
  return [...names];
}

/** down: nothing answers. serving: this city's app. other: something else is on the port. */
export async function probeCityApp(url: URL, names: string[]): Promise<"down" | "serving" | "other"> {
  try {
    const response = await fetch(new URL("/?lang=en", url), { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) { await response.body?.cancel(); return "other"; }
    const page = await response.text();
    return names.some((name) => page.includes(name)) ? "serving" : "other";
  } catch {
    return "down";
  }
}

function readRecord(root: string, city: string): CityAppRecord | undefined {
  try { return JSON.parse(readFileSync(repoPath(root, recordPath(city)), "utf8")); } catch { return undefined; }
}

/** The process's command line, or undefined if it isn't running. */
function commandOf(pid: number): string | undefined {
  try { return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim() || undefined; } catch { return undefined; }
}

/**
 * Make sure THIS city's app is serving at `url` before anything is tested or linked. Reuse only an app whose page
 * names the city (its official name from the theme or manifest); refuse a port held by anything else. Otherwise
 * start `npm --prefix app run dev` for the city on that port, record pid/port/city/command in runs/, and wait until
 * the page names the city. Loopback only; the environment (including any model key) is inherited, never read here.
 */
export async function ensureCityApp(root: string, city: string, url: URL | string,
  { timeoutMs = 90_000, keep = false, runDir }: { timeoutMs?: number; keep?: boolean; runDir?: string } = {}):
  Promise<{ started: boolean; stop: () => void; pid?: number }> {
  slug.parse(city);
  const target = new URL(url);
  if (target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname) || !target.port) {
    throw new Error("City app URL must be http://127.0.0.1:<port> / 自治体アプリの URL はローカルのポートを指定してください");
  }
  const names = cityIdentity(root, city);
  if (!names.length) throw new Error(`No discovered name for ${city} to verify its app / ${city} の名称が未取得です`);
  const state = await probeCityApp(target, names);
  if (state === "other") {
    throw new Error(`Port ${target.port} is serving a different app, not ${names[0]} / ポート ${target.port} では別のアプリが動いています`);
  }
  if (state === "serving") {
    // A recorded app for another city on this port means the identity check was fooled by a shared name; refuse.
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
    const now = await probeCityApp(target, names);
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
