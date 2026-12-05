import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cityIssues, ISSUES_PATH } from "../src/issues.ts";
import { writeFile } from "../src/storage.ts";

test("reports from the city app reach the factory grouped by procedure, each with the step that answers it", (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "issues-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const lines = [
    { at: "2026-12-05T08:00:00.000Z", city: "shibuya", procedure: "shibuya/moving-in-foreign", from: "staff", kind: "outdated",
      note: "The window hours changed this month.", source: "https://www.city.shibuya.tokyo.jp/kurashi/gaikokujin/jumin/f_t_tennyu.html" },
    { at: "2026-12-05T09:00:00.000Z", city: "shibuya", procedure: "shibuya/moving-in-foreign", from: "resident", kind: "wrong_answer",
      note: "It said I need a passport but I have a residence card.", outcome: "needs_documents" },
    { at: "2026-12-05T09:30:00.000Z", city: "shibuya", from: "resident", kind: "missing_procedure", note: "How do I register my seal?" },
    { at: "2026-12-05T09:40:00.000Z", city: "boston", from: "resident", kind: "other", note: "Another city's report." },
  ].map((l) => JSON.stringify(l));
  writeFile(root, ISSUES_PATH, [...lines, "{not json", JSON.stringify({ city: "shibuya", note: "missing fields" })].join("\n") + "\n");
  const groups = cityIssues(root, "shibuya");
  assert.deepEqual(groups.map((g) => [g.procedure, g.count]), [["shibuya/moving-in-foreign", 2], ["shibuya/*", 1]]);
  assert.equal(groups[0].issues[0].kind, "wrong_answer", "newest first");
  assert.equal(groups[0].issues[0].action.command, "gate shibuya moving-in-foreign");
  assert.equal(groups[0].issues[1].action.command, "check-updates shibuya moving-in-foreign");
  assert.match(groups[1].issues[0].action.command, /^catalog shibuya/);
  assert.deepEqual(cityIssues(root, "shinjuku"), []);
});
