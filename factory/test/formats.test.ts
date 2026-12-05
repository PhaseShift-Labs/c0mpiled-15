import assert from "node:assert/strict";
import test from "node:test";
import { intakeProblem, validateRules, validMyNumber } from "../src/rules.ts";
import { checkBundle } from "../src/runtime.ts";
import type { RequestType } from "../src/types.ts";

type Field = RequestType["intake"][number];
const field = (over: Partial<Field>): Field => ({ key: "x", type: "text", label: { en: "X", ja: "X" }, required: true, cite: "c1", ...over });

test("official form formats: My Number check digit, postal code, phone, kana, date of birth, limits", () => {
  // 12 digits whose last digit is the check digit over the first 11 (fictional numbers).
  assert.equal(validMyNumber("123456789018"), true);
  assert.equal(validMyNumber("1234 5678 9018"), true);
  assert.equal(validMyNumber("123456789012"), false, "wrong check digit");
  assert.equal(validMyNumber("12345678901"), false, "11 digits");
  assert.equal(intakeProblem(field({ format: "postal_code_jp" }), "150-8010"), undefined);
  assert.equal(intakeProblem(field({ format: "postal_code_jp" }), "1508"), "invalid_postal_code");
  assert.equal(intakeProblem(field({ format: "phone_jp" }), "03-3463-1211"), undefined);
  assert.equal(intakeProblem(field({ format: "kana" }), "シブヤ タロウ"), undefined);
  assert.equal(intakeProblem(field({ format: "kana" }), "Shibuya"), "not_kana");
  assert.equal(intakeProblem(field({ type: "date", format: "past_date" }), "1990-04-01"), undefined);
  assert.equal(intakeProblem(field({ type: "date", format: "past_date" }), "2999-01-01"), "not_a_past_date");
  assert.equal(intakeProblem(field({ max_length: 4 }), "abcde"), "too_long");
  assert.equal(intakeProblem(field({ type: "number", min: 0, max: 18 }), 21), "too_large");
  assert.equal(intakeProblem(field({ format: "zip_us" }), "02201"), undefined);
  assert.equal(intakeProblem(field({ format: "email" }), "a@b"), "invalid_email");
});

test("a check reports which field is invalid and why, and rules never act on an invalid value", () => {
  const bundle = {
    id: "testville/move-in", version: 1, effective_from: "2026-12-05", kind: "notification",
    title: { en: "Move-in", ja: "転入届" }, department: { name: { en: "D", ja: "D" }, phone: "0", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c1" }],
    intake: [field({ key: "postal_code", format: "postal_code_jp" }), field({ key: "my_number", format: "my_number", required: false })],
    rules: [], documents: [], citations: { c1: { source: "s", quote: "q" } },
  } as RequestType;
  const bad = checkBundle(bundle, { postal_code: "15", my_number: "123456789012" });
  assert.equal(bad.outcome, "incomplete");
  assert.deepEqual(bad.invalid, [{ key: "postal_code", reason: "invalid_postal_code" }, { key: "my_number", reason: "invalid_my_number" }]);
  assert.equal(checkBundle(bundle, { postal_code: "150-8010" }).outcome, "valid");
  assert.equal(checkBundle(bundle, { postal_code: "150-8010" }).invalid, undefined);
  // The schema may not require a My Number or fill it into the official PDF.
  assert.throws(() => validateRules({ ...bundle, intake: [field({ key: "my_number", format: "my_number", required: true })] }), /my_number/);
  assert.throws(() => validateRules({ ...bundle, intake: [field({ key: "n", type: "number", format: "postal_code_jp" })] }), /text field/);
});
