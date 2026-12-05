import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { toolSchema, type CompilerModel } from "./model.ts";
import { cachedSources, normalizeQuote } from "./sources.ts";
import { repoPath } from "./storage.ts";
import { decisionOutcomeSchema, holdoutSchema, requestId } from "./types.ts";

const proposal = holdoutSchema.omit({ id: true, facts: true }).extend({
  input: z.string().trim().min(8).max(1000),
  expect: z.object({
    outcome: decisionOutcomeSchema,
    must_mention: z.array(z.string().trim().min(1).max(80)).max(2),
    must_cite: z.boolean(),
  }),
  evidence: z.array(z.object({ source: z.string(), quote: z.string().min(4) })).max(3),
});
const suite = z.object({ scenarios: z.array(proposal).length(8) });
const expectedByClass: Record<z.infer<typeof proposal>["class"], string[]> = {
  valid: ["valid"],
  incomplete: ["incomplete", "needs_documents"],
  should_reject: ["needs_documents", "should_reject"],
  out_of_scope: ["out_of_scope"],
};

function validationIssues(
  scenarios: z.infer<typeof proposal>[], sources: ReadonlyMap<string, string>,
): string[] {
  // Reasons are fixed strings: no question, expected term, or quote can reach a terminal.
  const issues = new Set<string>();
  const distinct = new Set(scenarios.map(({ input }) => normalizeQuote(input).toLowerCase()));
  if (distinct.size !== scenarios.length) issues.add("duplicate questions");
  if (!["en", "ja"].every((lang) => scenarios.filter((scenario) => scenario.lang === lang).length >= 2)) {
    issues.add("need at least two questions in each language");
  }
  if (scenarios.filter(({ class: kind }) => kind === "valid").length < 2) issues.add("need at least two valid cases");
  if (!scenarios.some(({ class: kind }) => kind === "out_of_scope")) issues.add("need an out-of-scope case");
  if (!scenarios.some(({ expect }) => ["incomplete", "needs_documents"].includes(expect.outcome))) {
    issues.add("need a missing fact or document case");
  }
  for (const { class: kind, expect, evidence } of scenarios) {
    if (!expectedByClass[kind].includes(expect.outcome)) issues.add("class and outcome disagree");
    if (kind === "out_of_scope") {
      if (expect.must_cite || expect.must_mention.length || evidence.length) {
        issues.add("unrelated cases must have no evidence or required wording");
      }
      continue;
    }
    if (!expect.must_cite || !expect.must_mention.length || !evidence.length) {
      issues.add("in-scope case missing evidence, citation requirement, or required wording");
    }
    for (const { source, quote } of evidence) {
      const text = sources.get(source);
      if (text === undefined) {
        issues.add("unknown evidence path; copy the exact source key");
        continue;
      }
      const span = normalizeQuote(quote);
      const cjk = span.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu);
      if (span.length < 4 || (cjk && cjk.length < 4)) issues.add("evidence quote is too short");
      else if (!text.includes(span)) issues.add("evidence quote is not a contiguous verbatim span; copy one clause from a supplied source");
    }
  }
  return [...issues];
}

function rejectIfExists(path: string) {
  if (existsSync(path)) {
    throw new Error("Private suite already exists; keep it for regression / 非公開スイートは作成済みです。回帰検証用に保持してください");
  }
}

function writeNewPrivateSuite(path: string, jsonl: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, jsonl, { flag: "wx", mode: 0o600 });
    // Publish the complete file but never replace an existing suite, even on a race.
    linkSync(tmp, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") rejectIfExists(path);
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** The hidden validation set: scored by the gate, never shown, never given to the compiler or repair. */
export function authorHoldouts(root: string, id: string, model: CompilerModel): Promise<number> {
  return authorTests(root, id, model, "hidden");
}

/** Where each test set lives. The visible set is published with the app; the hidden set stays private. */
export function testSetPath(id: string, set: "hidden" | "visible"): string {
  return set === "hidden" ? `holdouts/${requestId.parse(id)}.jsonl` : `tests/${requestId.parse(id)}.jsonl`;
}

/**
 * Write one frozen test set from the official sources only. Both sets are written by the same independent author
 * without access to any schema; the visible set is shown in full (with its evidence quotes), the hidden one only as a score.
 */
export async function authorTests(root: string, id: string, model: CompilerModel, set: "hidden" | "visible"): Promise<number> {
  const output = repoPath(root, testSetPath(id, set));
  rejectIfExists(output);
  // The writer receives only the procedure name and cached official sources, never a compiler
  // prompt, bundle, app, prior private case, or gate result. Compile has no read path here.
  const sources = await cachedSources(root, id);
  const evidenceText = new Map([...sources].map(([path, content]) => [path, normalizeQuote(content)]));
  const prompt = `Write eight independent browser scenarios for ${id} using only the official evidence below.
Include at least two English and two Japanese questions, at least two supported questions expecting valid,
at least one neighboring out-of-scope question, and at least one case needing a missing fact or document.
Use fictional non-identifying questions, distinct situations, and the same language for the question and expected terms.
Prefer general factual questions (e.g. about fees or methods) for valid outcomes. For missing facts/documents,
use explicit resident-specific situations firmly supported by the source. Do not make the expected result depend
on internal field names. Do not assume a fact that the resident did not supply.
In-scope cases must cite and include one or two short literal terms likely to survive paraphrasing
(e.g. a fee as digits or a specific document name), and one or more verbatim source clauses that
directly support the expected action. For a clearly unrelated request, use out_of_scope with no citations,
required terms, or evidence. Copy evidence from the supplied text exactly, including the exact source key.
Use a short, uninterrupted clause; do not join phrases from different paragraphs. Prefer the main official
instructions for eligibility and deadlines rather than labels from a scanned form.

Output schema:
${JSON.stringify(z.toJSONSchema(suite))}

Official sources (path-to-text):
${JSON.stringify(Object.fromEntries(sources))}`;

  let issues: string[] = [];
  // Three drafts: structured output removes most format failures, and the third covers an unlucky evidence quote.
  for (let attempt = 0; attempt < 3; attempt++) {
    let raw: string;
    try {
      const feedback = issues.length ? `\nPrevious draft rejected (${issues.join("; ")}). Return a new complete suite.` : "";
      raw = model.generateJson
        ? await model.generateJson(prompt + feedback, "test_suite", toolSchema(suite))
        : await model.generate(prompt + feedback);
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      throw new Error(`Private author request failed / 非公開テスト作成 API に失敗${typeof status === "number" ? ` (HTTP ${status})` : ""}`);
    }
    let scenarios: z.infer<typeof proposal>[];
    try {
      scenarios = suite.parse(JSON.parse(raw)).scenarios;
    } catch {
      issues = ["response did not match the eight-case JSON schema"];
      continue;
    }
    issues = validationIssues(scenarios, evidenceText);
    if (issues.length) continue;
    // Hidden cases drop their evidence (the score is all that's shown); visible cases keep it to show why.
    const jsonl = scenarios.map(({ evidence, ...scenario }, index) => JSON.stringify({
      ...scenario, id: `${set === "hidden" ? "blind" : "visible"}-${index + 1}`, facts: {},
      ...(set === "visible" ? { evidence } : {}),
    })).join("\n") + "\n";
    writeNewPrivateSuite(output, jsonl);
    return scenarios.length;
  }
  // Do not emit private cases, expected terms, or raw model responses to the terminal.
  throw new Error(`Private suite rejected / 非公開スイートを却下: ${issues.join("; ")}`);
}
