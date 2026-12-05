import assert from "node:assert/strict";
import test from "node:test";
import { triageProcedures } from "../src/triage.ts";

const entries = [
  { proc: "t-tennyu", title: "転入届", url: "https://www.city.example.lg.jp/a.html" },
  { proc: "gomi", title: "年末年始のごみ収集", url: "https://www.city.example.lg.jp/b.html" },
  { proc: "kokuho", title: "国民健康保険", url: "https://www.city.example.lg.jp/c.html" },
];

test("triage keeps the model's list of real procedures, and falls back to title words without a usable reply", async () => {
  const model = { generate: async () => 'Sure: {"keep": ["https://www.city.example.lg.jp/a.html", "https://www.city.example.lg.jp/c.html"]}' };
  assert.deepEqual((await triageProcedures(entries, model)).map((e) => e.likely), [true, false, true]);
  // No model: title words only (国民健康保険 has none of them, 転入届 does).
  assert.deepEqual((await triageProcedures(entries)).map((e) => e.likely), [true, false, false]);
  for (const reply of ["not json", '{"keep": "nope"}', '{"keep": ["https://elsewhere.example/x.html"]}']) {
    const bad = { generate: async () => reply };
    assert.deepEqual((await triageProcedures(entries, bad)).map((e) => e.likely), [true, false, false], reply);
  }
  const failing = { generate: async () => { throw new Error("rate limited"); } };
  assert.deepEqual((await triageProcedures(entries, failing)).map((e) => e.likely), [true, false, false]);
});
