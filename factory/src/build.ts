import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { assemble } from "./assemble.ts";
import { compile } from "./compile.ts";
import { gate } from "./gate.ts";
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
 * One factory run for a city: for each official procedure page, discover, then author the test sets and compile the
 * schema with G1 at the same time (the author reads only the sources, never the schema, so neither can shape the other). Then assemble the city's app and, when an app is running,
 * gate each procedure and attempt one repair. A procedure that fails a stage is reported and skipped, not hidden.
 */
export async function build(root: string, city: string, procedures: { proc: string; url: string }[], deps: {
  compiler: () => CompilerModel; author: () => CompilerModel;
  translate?: (name: string, to: "en" | "ja") => Promise<string>; runGates: boolean; log?: (message: string) => void;
  fetcher?: typeof fetch;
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
  // Procedures are independent until assembly, so build up to three at once; each writes only its own files.
  const buildOne = async ({ proc, url }: { proc: string; url: string }) => {
    const id = requestId.parse(`${city}/${proc}`);
    // Reuse an existing snapshot: rediscovering would drop reference PDFs configured when it was first cached.
    if (existsSync(repoPath(root, `sources/${id}/source.json`))) {
      step(id, "discover", true, "existing cached snapshot kept");
    } else if (!await attempt(id, "discover", async () => {
      const { files, theme, themeError } = await discover(root, id, url, deps.fetcher ?? fetch, [], deps.translate);
      return `${Object.keys(files).length} source file(s); city identity: ${theme ? `${theme.city.en} / ${theme.city.ja}` : themeError}`;
    })) return;
    // The suite is frozen once written; never regenerate it.
    // Both test sets are frozen once written; never regenerate them. Their author reads only the sources, never the schema.
    // Tests and schema are independent: the test author reads only the official sources and never the schema,
    // so both run at the same time instead of one after the other.
    const [, schemaOk] = await Promise.all([
      attempt(id, "author tests", async () => {
        // The two sets are independent model calls; write them at the same time.
        const counts = await Promise.all((["visible", "hidden"] as const).map(async (set) => {
          const kept = existsSync(repoPath(root, testSetPath(id, set)));
          return `${set} ${kept ? "kept" : await authorTests(root, id, deps.author(), set)}`;
        }));
        return `test sets frozen: ${counts.join(" · ")}`;
      }),
      attempt(id, "compile + G1", async () => {
        const { checked, verbatim } = await compile(root, id, deps.compiler(), (message) => {
          log(`  ${message.split("\n")[0]}`);
          // Show the retry on the card while the step is still running.
          emit({ id, stage: "compile + G1", status: "started", detail: message.split("\n")[0].slice(0, 200) });
        });
        return `${verbatim}/${checked} citations verbatim`;
      }),
    ]);
    if (schemaOk) compiled.push(id);
  };
  const queue = [...procedures];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await buildOne(next);
  }));
  // Keep the run order stable for gating and reports regardless of which procedure finished first.
  compiled.sort((a, b) => procedures.findIndex((p) => a.endsWith(`/${p.proc}`)) - procedures.findIndex((p) => b.endsWith(`/${p.proc}`)));
  const assembled = createRuntime(root).listRequestTypes(city).length > 0 &&
    await attempt(city, "assemble city app", async () => {
      const { pages, city: manifest } = assemble(root, city);
      return `${pages} page(s), ${manifest}`;
    });
  if (assembled && deps.runGates) {
    for (const id of compiled) {
      await attempt(id, "gate (G1 + typecheck + hidden tests)", async () => {
        const ok = await gate(root, id, false);
        const g2 = createRuntime(root).latestReport(id)?.g2_holdouts;
        return { ok: ok && !!g2 && !g2.failed.length,
          detail: `${ok ? "pass" : "fail"}${g2 ? ` · hidden ${g2.passed}/${g2.total}` : " · not scored"}` };
      });
      const g2 = createRuntime(root).latestReport(id)?.g2_holdouts;
      if (g2?.failed.length && !attributableToRules(g2.failed)) {
        step(id, "repair", false, "not attributable to compiled rules; fix belongs in the app");
      } else if (g2?.failed.length) {
        await attempt(id, "repair", async () => {
          const result = await repair(root, id, deps.compiler(), () => gate(root, id, false), log);
          return { ok: result.green, detail: `${result.status}: ${result.before.passed}/${result.before.total}` +
            (result.after ? ` → ${result.after.passed}/${result.after.total}` : "") + (result.green ? " (green)" : "") };
        });
      }
    }
  }
  // Without gates nothing is scored; say so rather than ending green.
  if (!deps.runGates) for (const id of compiled) step(id, "gate", false, "not scored (--no-gate)");
  const ok = steps.every((s) => s.ok);
  emit({ id: city, stage: "run", status: ok ? "passed" : "failed", detail: `${steps.filter((s) => s.ok).length}/${steps.length} steps` });
  writeJson(root, `${runDir}/build.json`, { run: started, city, steps });
  return steps;
}
