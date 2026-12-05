import { assemble } from "./assemble.ts";
import { compile } from "./compile.ts";
import type { CompilerModel } from "./model.ts";
import { createRuntime } from "./runtime.ts";
import { writeJson } from "./storage.ts";
import { requestId, type GateReport } from "./types.ts";

type Failure = NonNullable<GateReport["g2_holdouts"]>["failed"][number];

export type RepairResult = {
  status: "kept" | "rejected" | "not_scored" | "app_layer" | "nothing_to_repair";
  from_version: number; to_version?: number;
  before: { passed: number; total: number }; after?: { passed: number; total: number };
  green: boolean; summary: string;
};

/** Aggregate failure categories. IDs are dropped: repair must not be able to target a particular hidden case. */
export function failureSummary(failed: Failure[]): string {
  const counts = new Map<string, number>();
  for (const f of failed) {
    const key = `class=${f.class}; reason=${f.reason}; rules_check=${f.rules_check ?? "unknown"}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort().map(([key, n]) => `- ${n} × ${key}`).join("\n");
}

/**
 * One repair cycle: read the last scored gate of the current version, compile a patched version from
 * aggregate failure categories, re-assemble, re-run the full gate, and keep the patch only if hidden
 * tests don't regress. A version is "green" only when every hidden test passes.
 */
export async function repair(root: string, id: string, model: CompilerModel,
  runGate: () => Promise<unknown>, log: (message: string) => void = console.log): Promise<RepairResult> {
  requestId.parse(id);
  const city = id.split("/")[0];
  const runtime = createRuntime(root);
  const previous = runtime.getRequestType(id);
  const report = runtime.latestReport(id);
  const scored = report?.version === previous.version ? report.g2_holdouts : undefined;
  if (!scored) {
    throw new Error(`v${previous.version} has no hidden-test score; run the full gate first / 非公開テスト未採点: 先に gate を実行してください`);
  }
  const before = { passed: scored.passed, total: scored.total };
  const base = { from_version: previous.version, before };
  const summary = failureSummary(scored.failed);
  const record = (result: RepairResult) => {
    const at = new Date().toISOString();
    writeJson(root, `runs/${at.replaceAll(":", "-")}-repair/repair.json`, { run: at, request_type: id, ...result });
    return result;
  };
  if (!scored.failed.length) return { ...base, status: "nothing_to_repair", green: true, summary };
  if (scored.failed.every((f) => f.rules_check === "matched")) {
    // The compiled rules already give the expected decision; recompiling can't fix the app's chat.
    return record({ ...base, status: "app_layer", green: false, summary });
  }
  log(`Repairing v${previous.version} (${before.passed}/${before.total}) from failure categories only:\n${summary}`);
  const { bundle } = await compile(root, id, model, log, { previous, failures: summary });
  assemble(root, city);
  await runGate();
  const after = createRuntime(root).latestReport(id);
  const restore = () => {
    writeJson(root, `bundles/${id}.json`, previous);
    assemble(root, city);
  };
  const afterScore = after?.version === bundle.version ? after.g2_holdouts : undefined;
  if (!afterScore) {
    restore();
    return record({ ...base, to_version: bundle.version, status: "not_scored", green: false, summary });
  }
  const scoreAfter = { passed: afterScore.passed, total: afterScore.total };
  if (afterScore.passed < before.passed) {
    writeJson(root, `runs/${new Date().toISOString().replaceAll(":", "-")}-repair/rejected-bundle.json`, bundle);
    restore();
    return record({ ...base, to_version: bundle.version, after: scoreAfter, status: "rejected", green: false, summary });
  }
  return record({ ...base, to_version: bundle.version, after: scoreAfter, status: "kept",
    green: afterScore.failed.length === 0, summary });
}
