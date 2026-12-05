import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { activeBuild, readBuilds, recordBuild } from "../src/console.ts";

test("a console build outlives a console restart: running is derived from the recorded pid, and a dead one is cleared", async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "builds-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  // A stand-in for a detached build that keeps running after the console that started it goes away.
  const build = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { detached: true, stdio: "ignore" });
  build.unref();
  t.after(() => { try { process.kill(build.pid!, "SIGKILL"); } catch { /* gone */ } });
  recordBuild(root, { city: "testville", pid: build.pid!, started: new Date().toISOString(), log: "runs/console-build-testville.log" });
  // "Restart": nothing in memory; a fresh read of the record still reports the build, so one-per-city still holds.
  assert.equal(activeBuild(root, "testville")?.pid, build.pid);
  assert.equal(activeBuild(root, "othertown"), undefined);
  // When the process is gone, the record is cleared and the city can build again.
  process.kill(build.pid!, "SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(activeBuild(root, "testville"), undefined);
  assert.deepEqual(readBuilds(root), {});
});
