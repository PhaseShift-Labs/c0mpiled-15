import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { repoPath } from "./storage.ts";
import { slug } from "./types.ts";

async function answers(url: URL): Promise<boolean> {
  try {
    const response = await fetch(new URL("/?lang=en", url), { signal: AbortSignal.timeout(3_000) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Make sure the city's own app is serving at `url`, so the gate can test it in the same build. If nothing answers,
 * start `npm --prefix app run dev` for that city (FACTORY_CITY) on the URL's port, log to runs/, and wait for it.
 * Loopback only. The environment (including any model key) is inherited as-is; nothing is read from .env here.
 */
export async function ensureCityApp(root: string, city: string, url: URL | string,
  { timeoutMs = 90_000, keep = false }: { timeoutMs?: number; keep?: boolean } = {}):
  Promise<{ started: boolean; stop: () => void; pid?: number }> {
  slug.parse(city);
  const target = new URL(url);
  if (target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname) || !target.port) {
    throw new Error("City app URL must be http://127.0.0.1:<port> / 自治体アプリの URL はローカルのポートを指定してください");
  }
  if (await answers(target)) return { started: false, stop: () => {} };
  mkdirSync(repoPath(root, "runs"), { recursive: true });
  const log = openSync(repoPath(root, `runs/app-${city}-${target.port}.log`), "a");
  // keep: the app outlives this build (so "Open the app" works afterwards); its PID is written to runs/ for stopping.
  const child: ChildProcess = spawn("npm", ["--prefix", "app", "run", "dev", "--", "--port", target.port], {
    cwd: root, env: { ...process.env, FACTORY_CITY: city }, stdio: ["ignore", log, log], detached: keep,
  });
  if (keep) {
    child.unref();
    writeFileSync(repoPath(root, `runs/app-${city}-${target.port}.pid`), `${child.pid}\n`);
  }
  // A kept (detached) app runs in its own process group: stop the whole group (npm and the Next.js server).
  const stop = () => {
    if (child.exitCode !== null || !child.pid) return;
    try { process.kill(keep ? -child.pid : child.pid, "SIGTERM"); } catch { /* already gone */ }
  };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`City app exited (${child.exitCode}); see runs/app-${city}-${target.port}.log`);
    if (await answers(target)) return { started: true, stop, pid: child.pid };
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  stop();
  throw new Error(`City app did not start within ${Math.round(timeoutMs / 1000)} s / 自治体アプリが起動しません`);
}
