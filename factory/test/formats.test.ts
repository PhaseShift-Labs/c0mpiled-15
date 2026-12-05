import assert from "node:assert/strict";
import test from "node:test";
import { intakeProblem, validateRules } from "../src/rules.ts";
import { checkBundle } from "../src/runtime.ts";
import { intakeFormat, type RequestType } from "../src/types.ts";

type Field = RequestType["intake"][number];
const field = (over: Partial<Field>): Field => ({ key: "x", type: "text", label: { en: "X", ja: "X" }, required: true, cite: "c1", ...over });

test("official form formats: postal code, phone, kana, date of birth, limits", () => {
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

test("a check reports which field is invalid and why; constraints are type-checked; no national ID format exists", () => {
  const bundle = {
    id: "testville/move-in", version: 1, effective_from: "2026-12-05", kind: "notification",
    title: { en: "Move-in", ja: "転入届" }, department: { name: { en: "D", ja: "D" }, phone: "0", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c1" }],
    intake: [field({ key: "postal_code", format: "postal_code_jp" }), field({ key: "furigana", format: "kana", required: false })],
    rules: [], documents: [], citations: { c1: { source: "s", quote: "q" } },
  } as RequestType;
  const bad = checkBundle(bundle, { postal_code: "15", furigana: "Shibuya" });
  assert.equal(bad.outcome, "incomplete");
  assert.deepEqual(bad.invalid, [{ key: "postal_code", reason: "invalid_postal_code" }, { key: "furigana", reason: "not_kana" }]);
  assert.equal(checkBundle(bundle, { postal_code: "150-8010" }).outcome, "valid");
  assert.equal(checkBundle(bundle, { postal_code: "150-8010" }).invalid, undefined);
  // Constraints must match the field type; there is no format for national ID numbers at all.
  assert.throws(() => validateRules({ ...bundle, intake: [field({ key: "n", type: "number", max_length: 3 })] }), /max_length/);
  assert.throws(() => validateRules({ ...bundle, intake: [field({ key: "t", min: 1 })] }), /min\/max/);
  assert.equal(intakeFormat.safeParse("my_number").success, false, "no schema field can hold an individual number");
  assert.throws(() => validateRules({ ...bundle, intake: [field({ key: "n", type: "number", format: "postal_code_jp" })] }), /text field/);
});

test("a deadline counted from moving out cannot be dated from the move-in date", () => {
  const base = {
    id: "testville/child-allowance", version: 1, effective_from: "2026-12-05", kind: "benefit",
    title: { en: "Child allowance", ja: "児童手当" }, department: { name: { en: "D", ja: "D" }, phone: "0", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 0, online: false, cite: "c1" }], intake: [], rules: [], documents: [],
    citations: { c1: { source: "s", quote: "出生・前住所の転出予定日の翌日から15日以内に申請してください。" },
      c2: { source: "s", quote: "渋谷区に住みはじめた日から14日以内" } },
  } as unknown as RequestType;
  const deadline = (event: string, cite: string) => ({ ...base, deadlines: [{ id: "apply", label: { en: "Apply", ja: "申請" }, event, within_days: 15, cite }] }) as RequestType;
  assert.throws(() => validateRules(deadline("moving_in", "c1")), /moving_out/);
  validateRules(deadline("moving_out", "c1"));
  validateRules(deadline("moving_in", "c2"));
});

test("eligibility and steps are cited facts like everything else", async () => {
  const { verifyCitations } = await import("../src/g1.ts");
  const { requestTypeSchema } = await import("../src/types.ts");
  const bundle = requestTypeSchema.parse({
    id: "testville/copy", version: 1, effective_from: "2026-12-05", kind: "certificate",
    title: { en: "Copy", ja: "写し" }, department: { name: { en: "D", ja: "D" }, phone: "0", cite: "c1" },
    channels: [{ id: "window", fee_jpy: 300, online: false, cite: "c1" }], intake: [], rules: [], documents: [],
    eligibility: [{ text: { en: "The resident or their household", ja: "本人または同一世帯の方" }, cite: "c1" }],
    steps: [{ text: { en: "Fill in the request form", ja: "請求書に記入" }, cite: "nowhere" }],
    citations: { c1: { source: "s", quote: "本人または同一世帯の方が請求できます" } },
  });
  const sources = new Map([["s", "本人または同一世帯の方が請求できます"]]);
  assert.match(verifyCitations(bundle, sources).errors.join(), /nowhere/, "an uncited step fails G1");
});
