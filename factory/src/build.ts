import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { assemble } from "./assemble.ts";
import { ensureCityApp } from "./city-app.ts";
import { compile } from "./compile.ts";
import { gate } from "./gate.ts";
import { lessonsFor, proposeFix, recordLesson } from "./fixer.ts";
import { authorTests, testSetPath } from "./holdout-author.ts";
import type { CompilerModel } from "./model.ts";
import { attributableToRules, repair } from "./repair.ts";
import { createRuntime } from "./runtime.ts";
import { discover } from "./sources.ts";
import { repoPath, writeJson } from "./storage.ts";
import { requestId, slug } from "./types.ts";

export type BuildStep = { id: string; stage: string; ok: boolean; detail: string };
/** One line of runs/<run>/events.jsonl, appended live so the factory console can draw the pipeline as it runs. */
export type BuildEvent = { at: string; id: string; stage: string; status: "started" | "passed" | "failed"; detail?: string };

/**
 * One factory run for a city, as dataflow: for each official procedure page, discover; then author both test sets
 * (from the sources only) and compile the schema with G1 at the same time (testsFirst: one after the other). Then assemble
 * the city's app; with gates, start or reuse it (only once a probe sees this city's name), gate procedures in parallel,
 * then repair one at a time. A procedure that fails a stage is reported and skipped, not hidden.
 */
/**
 * Gate procedures in parallel (two at a time; each gate runs its cases three at a time), then repair one at a time.
 * Repair recompiles and reassembles the shared city app, so no repair overlaps another repair or any gate.
 */
export async function gateThenRepair(ids: string[], steps: {
  gate: (id: string) => Promise<unknown>; repair: (id: string) => Promise<unknown>; gateConcurrency?: number;
}) {
  const queue = [...ids];
  await Promise.all(Array.from({ length: Math.min(steps.gateConcurrency ?? 2, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) await steps.gate(id);
  }));
  for (const id of ids) await steps.repair(id);
}

export async function build(root: string, city: string, procedures: { proc: string; url: string }[], deps: {
  compiler: () => CompilerModel; author: () => CompilerModel;
  // Proposes how to fix a failed step (a retry hint or a skip with a reason); without it, retry once then skip.
  fixer?: () => CompilerModel;
  translate?: (name: string, to: "en" | "ja") => Promise<string>; runGates: boolean; log?: (message: string) => void;
  fetcher?: typeof fetch;
  /** Strict order: write and freeze both test sets before compiling the schema (default: both start at once). */
  testsFirst?: boolean;
  // Start the city's app as soon as the first procedure is in it, so the console can show it growing live.
  preview?: boolean;
  /** Procedures built at once (default FACTORY_BUILD_CONCURRENCY or 8). */
  concurrency?: number;
  /** The city app the gates test; started if nothing answers there. Default FACTORY_APP_URL or :3000. */
  appUrl?: string;
}): Promise<BuildStep[]> {
  slug.parse(city);
  const log = deps.log ?? console.log;
  const steps: BuildStep[] = [];
  const started = new Date().toISOString();
  const runDir = `runs/${started.replaceAll(":", "-")}-build-${city}`;
  mkdirSync(repoPath(root, runDir), { recursive: true });
  const emit = (event: Omit<BuildEvent, "at">) =>
    appendFileSync(repoPath(root, `${runDir}/events.jsonl`), `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
  emit({ id: city, stage: "run", status: "started",
    detail: JSON.stringify({ procedures: procedures.map((p) => `${city}/${p.proc}`), gates: deps.runGates }) });
  const step = (id: string, stage: string, ok: boolean, detail: string) => {
    emit({ id, stage, status: ok ? "passed" : "failed", detail });
    steps.push({ id, stage, ok, detail });
    log(`${ok ? "✓" : "✗"} ${id} · ${stage}: ${detail}`);
    return ok;
  };
  // A stage passes only if it says so: a returned "fail" or "not scored" is a red step, not a green one.
  const attempt = async (id: string, stage: string, run: () => Promise<string | { ok: boolean; detail: string }>) => {
    emit({ id, stage, status: "started" });
    try {
      const result = await run();
      return typeof result === "string" ? step(id, stage, true, result) : step(id, stage, result.ok, result.detail);
    } catch (error) {
      return step(id, stage, false, error instanceof Error ? error.message.split("\n")[0] : String(error));
    }
  };
  const compiled: string[] = [];
  let assembling: Promise<void> = Promise.resolve();
  const appUrl = deps.appUrl ?? process.env.FACTORY_APP_URL ?? "http://127.0.0.1:3000";
  const preview = deps.preview ?? process.env.FACTORY_PREVIEW === "1";
  // Started once, in the background, after the first procedure joins the app; never blocks or fails the build.
  let previewStarted: Promise<void> | undefined;
  const startPreview = () => previewStarted ??= ensureCityApp(root, city, appUrl, { keep: true, runDir })
    .then(() => emit({ id: city, stage: "app ready", status: "passed", detail: appUrl }))
    .catch((error) => emit({ id: city, stage: "app preview", status: "failed",
      detail: (error instanceof Error ? error.message.split("\n")[0] : String(error)).slice(0, 200) }));
  // Procedures are independent until assembly, so build several at once; each writes only its own files.
  const buildOne = async ({ proc, url }: { proc: string; url: string }) => {
    const id = requestId.parse(`${city}/${proc}`);
    // Reuse an existing snapshot: rediscovering would drop reference PDFs configured when it was first cached.
    if (existsSync(repoPath(root, `sources/${id}/source.json`))) {
      step(id, "discover", true, "existing cached snapshot kept");
    } else if (!await attempt(id, "discover", async () => {
      const { files, theme, themeError } = await discover(root, id, url, deps.fetcher ?? fetch, [], deps.translate);
      const fixes = theme?.auto_fixes?.length ? ` · auto-fixed: ${theme.auto_fixes.join("; ")}` : "";
      return `${Object.keys(files).length} source file(s); city identity: ${theme ? `${theme.city.en} / ${theme.city.ja}` : themeError}${fixes}`;
    })) return;
    // The suite is frozen once written; never regenerate it.
    // Both test sets are frozen once written; never regenerate them. Their author reads only the sources, never the schema.
    const authorStep = () => attempt(id, "author tests", async () => {
      // The two sets are independent model calls; write them at the same time.
      const counts = await Promise.all((["visible", "hidden"] as const).map(async (set) => {
        const kept = existsSync(repoPath(root, testSetPath(id, set)));
        return `${set} ${kept ? "kept" : await authorTests(root, id, deps.author(), set)}`;
      }));
      return `test sets frozen: ${counts.join(" · ")}`;
    });
    // The schema step fixes itself: on failure a fixer proposes a corrective hint and the step is retried (twice at
    // most); every outcome becomes a lesson that later compiles receive. If it still fails, this procedure is skipped
    // with a reason and the rest of the city's app ships. No step ever waits for a person.
    const compileStep = () => attempt(id, "compile + G1", async () => {
      let hint: string | undefined;
      let lastError = "";
      for (let attemptNo = 1; attemptNo <= 3; attemptNo++) {
        try {
          const { checked, verbatim } = await compile(root, id, deps.compiler(), (message) => {
            log(`  ${message.split("\n")[0]}`);
            emit({ id, stage: "compile + G1", status: "started", detail: message.split("\n")[0].slice(0, 200) });
          }, undefined, { hint });
          if (hint) recordLesson(root, { stage: "compile + G1", error: lastError.slice(0, 300), action: "retry", hint, outcome: "fixed" });
          return `${verbatim}/${checked} citations verbatim${hint ? ` · auto-fixed after ${attemptNo - 1} retr${attemptNo === 2 ? "y" : "ies"}: ${hint}` : ""}`;
        } catch (error) {
          lastError = error instanceof Error ? error.message.split("\n")[0] : String(error);
          if (hint) recordLesson(root, { stage: "compile + G1", error: lastError.slice(0, 300), action: "retry", hint, outcome: "not_fixed" });
          if (attemptNo === 3) break;
          const fix = await proposeFix(deps.fixer?.(), { stage: "compile + G1", id, error: lastError, attempt: attemptNo },
            lessonsFor(root, "compile + G1"));
          // Try first: the first failure always gets one corrective retry, even if the fixer would skip.
          if (fix.action === "skip" && attemptNo === 1) {
            hint = fix.suggestion ? `${fix.reason} If this page does describe a resident procedure, ${fix.suggestion}` : `${fix.reason} If this page does describe a resident procedure, model only what it states.`;
            emit({ id, stage: "compile + G1", status: "started", detail: `Auto-fixing (one more try before skipping): ${fix.reason}`.slice(0, 240) });
            continue;
          }
          if (fix.action === "skip") {
            recordLesson(root, { stage: "compile + G1", error: lastError.slice(0, 300), action: "skip", outcome: "not_fixed" });
            throw new Error(`Skipped: ${fix.reason}${fix.suggestion ? ` · could improve with: ${fix.suggestion}` : ""}`);
          }
          hint = fix.hint;
          emit({ id, stage: "compile + G1", status: "started", detail: `Auto-fixing: ${hint}`.slice(0, 240) });
        }
      }
      throw new Error(`Skipped after retries: ${lastError}`);
    });
    // Dataflow: each step starts as soon as its inputs exist. Tests and schema both need only the cached sources,
    // so they run at once; the author never sees the schema. testsFirst restores the strict order.
    // Watch it grow: add this procedure to the city's app the moment its schema passes, without waiting for its tests
    // (assembly is serialised, since every procedure shares the city's app; the final assembly below retries a miss).
    const joinApp = async (ok: boolean) => {
      if (!ok) return ok;
      compiled.push(id);
      await (assembling = assembling.then(() => {
        try {
          const { pages } = assemble(root, city);
          emit({ id, stage: "added to app", status: "passed", detail: `${pages} procedure${pages === 1 ? "" : "s"} in the app` });
          if (preview) void startPreview();
        } catch (error) {
          log(`  live assembly deferred: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
        }
      }));
      return ok;
    };
    if (deps.testsFirst) {
      await authorStep();
      await joinApp(await compileStep());
    } else await Promise.all([authorStep(), compileStep().then(joinApp)]);
  };
  const queue = [...procedures];
  const concurrency = Math.max(1, deps.concurrency ?? (Number(process.env.FACTORY_BUILD_CONCURRENCY) || 8));
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await buildOne(next);
  }));
  // Keep the run order stable for gating and reports regardless of which procedure finished first.
  compiled.sort((a, b) => procedures.findIndex((p) => a.endsWith(`/${p.proc}`)) - procedures.findIndex((p) => b.endsWith(`/${p.proc}`)));
  const assembled = createRuntime(root).listRequestTypes(city).length > 0 &&
    await attempt(city, "assemble city app", async () => {
      const { pages, city: manifest } = assemble(root, city);
      return `${pages} page(s), ${manifest}`;
    });
  // The gate reads FACTORY_APP_URL; point it at the same app this build starts or reuses.
  process.env.FACTORY_APP_URL = appUrl;
  if (assembled && deps.runGates && compiled.length) {
    // If the live preview is already starting this app, wait for it instead of probing it mid-start.
    if (previewStarted) await previewStarted;
    const appUp = await attempt(city, "start city app", async () => {
      const { started } = await ensureCityApp(root, city, appUrl, { keep: true, runDir });
      return started ? `started at ${appUrl}` : `already running at ${appUrl}`;
    });
    // "app ready" (the console's live link) only after a probe confirmed this city's app is serving.
    if (appUp) step(city, "app ready", true, appUrl);
    await gateThenRepair(appUp ? [...compiled] : [], {
      gate: (id) => attempt(id, "gate (G1 + typecheck + hidden tests)", async () => {
        const ok = await gate(root, id, false);
        const g2 = createRuntime(root).latestReport(id)?.g2_holdouts;
        return { ok: ok && !!g2 && !g2.failed.length,
          detail: `${ok ? "pass" : "fail"}${g2 ? ` · hidden ${g2.passed}/${g2.total}` : " · not scored"}` };
      }),
      repair: async (id) => {
        const g2 = createRuntime(root).latestReport(id)?.g2_holdouts;
        if (!g2?.failed.length) return;
        if (!attributableToRules(g2.failed)) {
          step(id, "repair", false, "not attributable to compiled rules; fix belongs in the app");
          return;
        }
        await attempt(id, "repair", async () => {
          const result = await repair(root, id, deps.compiler(), () => gate(root, id, false), log);
          return { ok: result.green, detail: `${result.status}: ${result.before.passed}/${result.before.total}` +
            (result.after ? ` → ${result.after.passed}/${result.after.total}` : "") + (result.green ? " (green)" : "") };
        });
      },
    });
  }
  // Without gates nothing is scored; say so rather than ending green.
  if (!deps.runGates) for (const id of compiled) step(id, "gate", false, "not scored (--no-gate)");
  // Let a preview that is still starting finish announcing itself (bounded by ensureCityApp's own timeout).
  if (previewStarted) await previewStarted;
  const ok = steps.every((s) => s.ok);
  emit({ id: city, stage: "run", status: ok ? "passed" : "failed", detail: `${steps.filter((s) => s.ok).length}/${steps.length} steps` });
  writeJson(root, `${runDir}/build.json`, { run: started, city, steps });
  return steps;
}
