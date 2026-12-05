import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { CompilerModel } from "./model.ts";
import { cachedSources, normalizeQuote } from "./sources.ts";
import { repoPath } from "./storage.ts";
import { holdoutSchema, requestId } from "./types.ts";

const targets = z.enum(["valid", "incomplete", "needs_documents", "should_reject", "out_of_scope"]);
const proposal = holdoutSchema.omit({ id: true, facts: true }).extend({
  input: z.string().trim().min(8).max(1000),
  expect: z.object({
    outcome: targets,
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

export async function authorHoldouts(root: string, id: string, model: CompilerModel): Promise<number> {
  const output = repoPath(root, `holdouts/${requestId.parse(id)}.jsonl`);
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
required terms, or evidence. Evidence quotes may have whitespace collapsed but must not be translated.

Output schema:
${JSON.stringify(z.toJSONSchema(suite))}

Official sources (path-to-text):
${JSON.stringify(Object.fromEntries(sources))}`;

  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string;
    try {
      raw = await model.generate(prompt + feedback);
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      throw new Error(`Private author request failed / 非公開テスト作成 API に失敗${typeof status === "number" ? ` (HTTP ${status})` : ""}`);
    }
    let scenarios: z.infer<typeof proposal>[];
    try {
      scenarios = suite.parse(JSON.parse(raw)).scenarios;
    } catch {
      feedback = "\nThe response did not match the schema. Return a complete JSON object with eight cases.";
      continue;
    }
    const distinct = new Set(scenarios.map(({ input }) => normalizeQuote(input).toLowerCase()));
    const hasCoverage = distinct.size === 8 &&
      ["en", "ja"].every((lang) => scenarios.filter((scenario) => scenario.lang === lang).length >= 2) &&
      scenarios.filter(({ class: kind }) => kind === "valid").length >= 2 &&
      scenarios.some(({ class: kind }) => kind === "out_of_scope") &&
      scenarios.some(({ expect }) => ["incomplete", "needs_documents"].includes(expect.outcome));
    const validEvidence = scenarios.every(({ class: kind, expect, evidence }) => {
      if (!expectedByClass[kind].includes(expect.outcome)) return false;
      if (kind === "out_of_scope") return !expect.must_cite && !expect.must_mention.length && !evidence.length;
      return expect.must_cite && !!expect.must_mention.length && !!evidence.length && evidence.every(({ source, quote }) => {
        const span = normalizeQuote(quote);
        const cjk = span.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu);
        return span.length >= 4 && (!cjk || cjk.length >= 4) && evidenceText.get(source)?.includes(span);
      });
    });
    if (!hasCoverage || !validEvidence) {
      feedback = "\nCoverage or verbatim evidence validation failed. Return a revised complete suite following all constraints.";
      continue;
    }
    const jsonl = scenarios.map(({ evidence: _evidence, ...scenario }, index) => JSON.stringify({
      ...scenario, id: `blind-${index + 1}`, facts: {},
    })).join("\n") + "\n";
    writeNewPrivateSuite(output, jsonl);
    return scenarios.length;
  }
  // Do not emit private cases, expected terms, or raw model responses to the terminal.
  throw new Error("Private suite did not pass coverage and evidence checks / 非公開スイートの網羅性・出典確認に失敗");
}
