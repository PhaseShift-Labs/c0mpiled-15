import { assemble } from "./assemble.ts";
import { compile, saveGateReport } from "./compile.ts";
import type { CompilerModel } from "./model.ts";
import { createRuntime } from "./runtime.ts";
import { writeJson } from "./storage.ts";
import { requestId, type GateReport, type RequestType } from "./types.ts";

type Failure = NonNullable<GateReport["g2_holdouts"]>["failed"][number];

export type RepairResult = {
  status: "kept" | "rejected" | "not_scored" | "not_comparable" | "not_attributable" | "nothing_to_repair" | "error";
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

/** Only a failure where the compiled rules alone gave the wrong decision is evidence against the bundle. */
export function attributableToRules(failed: Failure[]): boolean {
  return failed.some((f) => f.kind === "rule_wrong_decision" || f.rules_check === "mismatched");
}

/**
 * One repair cycle: read the last scored gate of the current version, compile a patched version from
 * aggregate failure categories, re-assemble, re-run the full gate, and keep the patch only if the same
 * hidden suite doesn't regress. Any other outcome restores the previous bundle, its generated app and its
 * latest report, so a rejected candidate never looks live. A version is "green" only when every hidden test passes.
 */
export async function repair(root: string, id: string, model: CompilerModel,
  runGate: () => Promise<unknown>, log: (message: string) => void = console.log): Promise<RepairResult> {
  requestId.parse(id);
  const city = id.split("/")[0];
  const runtime = createRuntime(root);
  const previous = runtime.getRequestType(id);
  const report = runtime.latestReport(id);
  const scored = report?.version === previous.version ? report.g2_holdouts : undefined;
  if (!report || !scored) {
    throw new Error(`v${previous.version} has no hidden-test score; run the full gate first / 非公開テスト未採点: 先に gate を実行してください`);
  }
  const before = { passed: scored.passed, total: scored.total };
  const base = { from_version: previous.version, before };
  const summary = failureSummary(scored.failed);
  const dir = `runs/${new Date().toISOString().replaceAll(":", "-")}-repair`;
  const record = (result: RepairResult) => {
    writeJson(root, `${dir}/repair.json`, { run: new Date().toISOString(), request_type: id, ...result });
    return result;
  };
  if (!scored.failed.length) return { ...base, status: "nothing_to_repair", green: true, summary };
  if (!attributableToRules(scored.failed)) {
    // No failure shows the compiled rules giving a wrong decision; a blind recompile isn't justified.
    return record({ ...base, status: "not_attributable", green: false, summary });
  }
  // Put the live version back: bundle, generated app, and a fresh report so latestReport reflects it.
  const restore = () => {
    writeJson(root, `bundles/${id}.json`, previous);
    assemble(root, city);
    saveGateReport(root, previous, report.g1_citations, scored);
  };
  log(`Repairing v${previous.version} (${before.passed}/${before.total}) from failure categories only:\n${summary}`);
  let candidate: RequestType | undefined;
  try {
    candidate = (await compile(root, id, model, log, { previous, failures: summary })).bundle;
    assemble(root, city);
    await runGate();
    const after = createRuntime(root).latestReport(id);
    const afterScore = after?.version === candidate.version ? after.g2_holdouts : undefined;
    const reject = (status: RepairResult["status"], scoreAfter?: RepairResult["after"]) => {
      writeJson(root, `${dir}/rejected-bundle.json`, candidate);
      restore();
      return record({ ...base, to_version: candidate!.version, after: scoreAfter, status, green: false, summary });
    };
    if (!afterScore) return reject("not_scored");
    const scoreAfter = { passed: afterScore.passed, total: afterScore.total };
    if (afterScore.total !== before.total) return reject("not_comparable", scoreAfter);
    if (afterScore.passed < before.passed) return reject("rejected", scoreAfter);
    return record({ ...base, to_version: candidate.version, after: scoreAfter, status: "kept",
      green: afterScore.failed.length === 0, summary });
  } catch (error) {
    if (candidate) writeJson(root, `${dir}/rejected-bundle.json`, candidate);
    restore();
    record({ ...base, to_version: candidate?.version, status: "error", green: false, summary });
    throw error;
  }
}
