import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyCitations } from "../src/g1.ts";
import { createRuntime, deadlinesIcs } from "../src/runtime.ts";
import { writeJson } from "../src/storage.ts";
import { requestTypeSchema, type RequestType } from "../src/types.ts";

const source = "sources/testville/move-in/page.html";
const quote = "転入した日から14日以内に届け出てください";
const moveIn: RequestType = requestTypeSchema.parse({
  id: "testville/move-in", version: 1, effective_from: "2026-12-05", kind: "notification",
  title: { ja: "転入届", en: "Moving-in notification" },
  department: { name: { ja: "住民課", en: "Residents Section" }, phone: "03-0000-0000", cite: "c1" },
  channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c1" }],
  intake: [], rules: [], documents: [],
  life_events: ["moving_in"],
  deadlines: [{ id: "notify", label: { ja: "転入届の期限", en: "Moving-in notification due" }, event: "moving_in", within_days: 14, cite: "c1" }],
  citations: { c1: { source, quote } },
});

test("deadlines are cited facts, dated from the resident's event, and exported as calendar reminders", (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "life-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const sources = new Map([[source, quote]]);
  assert.deepEqual(verifyCitations(moveIn, sources).errors, []);
  const uncited = structuredClone(moveIn);
  uncited.deadlines![0].cite = "nowhere";
  assert.match(verifyCitations(uncited, sources).errors.join(), /nowhere/, "a deadline without a source fails G1");

  writeJson(root, "bundles/testville/move-in.json", moveIn);
  writeJson(root, "bundles/testville/certificate.json", { ...moveIn, id: "testville/certificate", life_events: ["certificates"], deadlines: [] });
  const plan = createRuntime(root).planLifeEvent("testville", "moving_in", "2026-12-25");
  assert.deepEqual(plan.map((p) => p.id), ["testville/move-in"], "only procedures for that life event");
  assert.equal(plan[0].deadlines[0].due, "2027-01-08");
  assert.equal(plan[0].deadlines[0].citation?.quote, quote);
  const ics = deadlinesIcs(plan, "ja", new Date("2026-12-05T00:00:00Z"));
  assert.match(ics, /DTSTART;VALUE=DATE:20270108/);
  assert.match(ics, /SUMMARY:転入届の期限 · 転入届/);
  assert.match(ics, /TRIGGER:-P3D/);
  assert.throws(() => createRuntime(root).planLifeEvent("testville", "moving_in", "2026-02-30"), /valid YYYY-MM-DD/);
  assert.throws(() => createRuntime(root).planLifeEvent("testville", "moving_sideways", "2026-12-25"));

  // RFC 5545: lines fold at 75 octets without splitting UTF-8 characters, and text escapes line breaks.
  const long = structuredClone(plan);
  long[0].deadlines[0].citation = { source, quote: `${quote}、本人確認書類を持参してください。\n窓口; 区役所, 1階`.repeat(3) };
  const folded = deadlinesIcs(long, "ja", new Date("2026-12-05T00:00:00Z"));
  for (const line of folded.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line}`);
  assert.doesNotMatch(folded, /\uFFFD/);
  const unfolded = folded.replace(/\r\n /g, "");
  assert.match(unfolded, /DESCRIPTION:転入した日から14日以内に届け出てください、本人確認書類を持参してください。\\n窓口\\; 区役所\\, 1階/);
  assert.ok(folded.endsWith("END:VCALENDAR\r\n"));
});
