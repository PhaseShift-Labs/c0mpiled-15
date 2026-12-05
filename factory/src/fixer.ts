import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { CompilerModel } from "./model.ts";
import { repoPath } from "./storage.ts";

/**
 * When a factory step fails, the factory decides what to do about it instead of stopping:
 * retry with a corrective hint, or skip the procedure (the rest of the city's app still ships) with a reason.
 * A person is never a gate: when an input would help, the fixer records a suggestion (shown on the card next to an
 * optional Edit action) and the factory carries on with its best fallback. Every outcome is recorded as a lesson, and later runs of the same
 * stage receive recent lessons as known pitfalls, so the factory improves from its own failures.
 * The fixer only sees the stage, the error and the procedure id: never hidden test content.
 */
export const fixAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), hint: z.string().min(5).max(400) }),
  z.object({ action: z.literal("skip"), reason: z.string().min(3).max(240),
    // Optional, non-blocking: what a person could add to improve this later (a link, a clarification).
    suggestion: z.string().max(240).optional() }),
]);
export type FixAction = z.infer<typeof fixAction>;

export type Lesson = { at: string; stage: string; error: string; action: FixAction["action"]; hint?: string; outcome: "fixed" | "not_fixed" };

/** Lessons live with the factory's code: they are generic notes about failure classes, not city data. */
export const LESSONS_PATH = "factory/lessons.jsonl";

export function recordLesson(root: string, lesson: Omit<Lesson, "at">): void {
  const path = repoPath(root, LESSONS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), ...lesson })}\n`);
}

/** Recent hints that fixed this stage before, newest first, deduplicated: the factory's accumulated know-how. */
export function lessonsFor(root: string, stage: string, limit = 6): string[] {
  const path = repoPath(root, LESSONS_PATH);
  if (!existsSync(path)) return [];
  const hints: string[] = [];
  for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean).reverse()) {
    try {
      const lesson = JSON.parse(line) as Lesson;
      if (lesson.stage === stage && lesson.outcome === "fixed" && lesson.hint && !hints.includes(lesson.hint)) hints.push(lesson.hint);
    } catch { /* skip a malformed line */ }
    if (hints.length >= limit) break;
  }
  return hints;
}

/** Ask the model what to do about a failed step. Falls back to a plain retry (once) or give_up if it can't answer. */
export async function proposeFix(model: CompilerModel | undefined, failure: { stage: string; id: string; error: string; attempt: number },
  known: string[]): Promise<FixAction> {
  if (!model) return failure.attempt === 1 ? { action: "retry", hint: "Retry once; the failure may be transient." } : { action: "skip", reason: failure.error.slice(0, 200) };
  const prompt = `A step in a software factory that turns official city web pages into a cited procedure schema failed.
Stage: ${failure.stage}
Procedure: ${failure.id}
Attempt: ${failure.attempt}
Error: ${failure.error.slice(0, 1200)}
${known.length ? `Hints that fixed this stage before:\n${known.map((h) => `- ${h}`).join("\n")}\n` : ""}
Choose ONE action and reply with JSON only:
{"action":"retry","hint":"<one or two sentences telling the generating model exactly what to change, generic, no city data>"}
{"action":"skip","reason":"<why it can't be built now>","suggestion":"<optional: what a person could add later, e.g. a link to the official form>"}
Prefer retry when the error describes a fixable output problem (format, unsupported syntax, missing citation).
Prefer skip when the page is not a resident procedure or retrying cannot help. Never wait for a person.`;
  try {
    const text = await model.generate(prompt);
    return fixAction.parse(JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "{}"));
  } catch {
    return failure.attempt === 1 ? { action: "retry", hint: "Retry once; the failure may be transient." } : { action: "skip", reason: failure.error.slice(0, 200) };
  }
}
