import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { lessonsFor, proposeFix, recordLesson } from "../src/fixer.ts";

test("the fixer proposes a retry hint or a skip, never waits for a person, and lessons accumulate per stage", async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "fixer-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const failure = { stage: "compile + G1", id: "testville/x", error: "Unsupported rule condition: (a == 'b')", attempt: 1 };
  let prompt = "";
  const retry = await proposeFix({ generate: async (p: string) => { prompt = p; return 'Here: {"action":"retry","hint":"Write conditions without parentheses; use only == and != joined by && or ||."}'; } }, failure,
    ["Quote full clauses for citations."]);
  assert.equal(retry.action, "retry");
  assert.match(prompt, /Quote full clauses/, "earlier lessons are offered to the fixer");
  assert.match(prompt, /Never wait for a person/);
  const skip = await proposeFix({ generate: async () => '{"action":"skip","reason":"This page is advice, not a procedure.","suggestion":"Link the application form page."}' }, failure, []);
  assert.deepEqual(skip, { action: "skip", reason: "This page is advice, not a procedure.", suggestion: "Link the application form page." });
  // Anything unparseable (or no model) degrades to one plain retry, then a skip: the run always finishes.
  assert.equal((await proposeFix({ generate: async () => "no idea" }, failure, [])).action, "retry");
  assert.equal((await proposeFix(undefined, { ...failure, attempt: 2 }, [])).action, "skip");
  assert.equal((await proposeFix({ generate: async () => '{"action":"ask_operator","question":"x"}' }, { ...failure, attempt: 2 }, [])).action, "skip",
    "there is no blocking ask-a-person action");

  recordLesson(root, { stage: "compile + G1", error: "e1", action: "retry", hint: "Hint A", outcome: "fixed" });
  recordLesson(root, { stage: "compile + G1", error: "e2", action: "retry", hint: "Hint B", outcome: "not_fixed" });
  recordLesson(root, { stage: "author tests", error: "e3", action: "retry", hint: "Hint C", outcome: "fixed" });
  recordLesson(root, { stage: "compile + G1", error: "e4", action: "retry", hint: "Hint A", outcome: "fixed" });
  assert.deepEqual(lessonsFor(root, "compile + G1"), ["Hint A"], "only hints that fixed this stage, deduplicated");
});
