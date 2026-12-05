import { z } from "zod";
import type { Facts, RequestType } from "./types.ts";

const comparison = /^([a-z][a-z0-9_]*)\s*(==|!=)\s*(?:'([^'\\]*)'|("(?:[^"\\]|\\.)*")|(true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?))$/;
const token = /\s*([a-z][a-z0-9_]*\s*(?:==|!=)\s*(?:'[^'\\]*'|"(?:[^"\\]|\\.)*"|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?))\s*(\|\||&&|$)/y;
const isoDate = z.iso.date();

type IntakeField = RequestType["intake"][number];
type Comparison = { key: string; op: string; value: string | boolean | number };

// A literal in a rule must belong to the same value domain we accept from a resident.
/** Why a value doesn't fit its field, or undefined when it does. Reasons are codes the app can translate. */
export function intakeProblem(field: IntakeField, value: unknown): string | undefined {
  switch (field.type) {
    case "enum": if (!(typeof value === "string" && (field.options?.includes(value) ?? false))) return "not_an_option"; break;
    case "text": if (!(typeof value === "string" && value.trim())) return "empty"; break;
    case "date": if (!isoDate.safeParse(value).success) return "not_a_date"; break;
    case "number": if (!(typeof value === "number" && Number.isFinite(value))) return "not_a_number"; break;
    case "boolean": if (typeof value !== "boolean") return "not_yes_no"; break;
  }
  if (typeof value === "number") {
    if (field.min !== undefined && value < field.min) return "too_small";
    if (field.max !== undefined && value > field.max) return "too_large";
  }
  if (typeof value !== "string") return undefined;
  const text = value.normalize("NFKC").trim();
  if (field.max_length !== undefined && text.length > field.max_length) return "too_long";
  switch (field.format) {
    case "postal_code_jp": return /^\d{3}-?\d{4}$/.test(text) ? undefined : "invalid_postal_code";
    case "phone_jp": return /^0\d{9,10}$/.test(text.replace(/[\s()-]/g, "")) ? undefined : "invalid_phone";
    case "zip_us": return /^\d{5}(?:-\d{4})?$/.test(text) ? undefined : "invalid_zip";
    case "phone_us": return /^(?:\+?1)?\d{10}$/.test(text.replace(/[\s().-]/g, "")) ? undefined : "invalid_phone";
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? undefined : "invalid_email";
    case "kana": return /^[\p{Script=Katakana}\p{Script=Hiragana}ー・\s]+$/u.test(text) ? undefined : "not_kana";
    case "digits": return /^\d+$/.test(text) ? undefined : "not_digits";
    case "past_date": return isoDate.safeParse(text).success && text <= new Date().toISOString().slice(0, 10) ? undefined : "not_a_past_date";
  }
  return undefined;
}

export function acceptsIntakeValue(field: IntakeField, value: unknown): boolean {
  return intakeProblem(field, value) === undefined;
}

export function parseCondition(expression: string) {
  if (expression === "always") return { comparisons: [] as Comparison[], match: () => true };
  const groups: Comparison[][] = [[]];
  let index = 0;
  while (index < expression.length) {
    token.lastIndex = index;
    const part = token.exec(expression);
    const match = part?.[1].match(comparison);
    if (!part || !match || (part[2] && token.lastIndex === expression.length)) break;
    const [, key, op, single, double, bare] = match;
    groups.at(-1)!.push({ key, op, value: single ?? JSON.parse(double ?? bare) });
    if (part[2] === "||") groups.push([]);
    index = token.lastIndex;
  }
  if (index !== expression.length || groups.some((group) => !group.length)) {
    throw new Error(`Unsupported rule condition / 非対応のルール条件: ${expression}`);
  }
  return {
    comparisons: groups.flat(),
    match: (facts: Facts) => groups.some((group) => group.every(({ key, op, value }) =>
      Object.hasOwn(facts, key) && facts[key] !== null &&
      (op === "==" ? facts[key] === value : facts[key] !== value))),
  };
}

function unique(keys: string[], label: string): Set<string> {
  const set = new Set(keys);
  if (set.size !== keys.length) throw new Error(`Duplicate keys / 重複キー: ${label}`);
  return set;
}

export function validateRules(bundle: RequestType): void {
  unique(bundle.intake.map(({ key }) => key), "intake");
  const intake = new Map(bundle.intake.map((field) => [field.key, field]));
  const documents = unique(bundle.documents.map(({ key }) => key), "documents");
  unique(bundle.channels.map(({ id }) => id), "channels");
  unique(bundle.rules.map(({ id }) => id), "rules");
  // A deadline counted from moving out must not be dated from the move-in date (the planner would show a wrong day).
  for (const deadline of bundle.deadlines ?? []) {
    const quote = bundle.citations[deadline.cite]?.quote ?? "";
    const fromMoveOut = /転出(予定)?日|転出した日|move[- ]?out|moved out|moving out/i.test(`${quote} ${deadline.label.en} ${deadline.label.ja}`);
    const fromMoveIn = /住み(はじめ|始め)|転入した日|住所を定めた日|moved in|moving in|move[- ]?in date/i.test(`${quote} ${deadline.label.en} ${deadline.label.ja}`);
    if (fromMoveOut && !fromMoveIn && deadline.event === "moving_in") {
      throw new Error(`Deadline ${deadline.id} counts from moving out; use event moving_out / 期限 ${deadline.id} は転出日から数えるため moving_out にしてください`);
    }
  }
  for (const field of bundle.intake) {
    if (field.format && field.format !== "past_date" && field.type !== "text") {
      throw new Error(`Format ${field.format} needs a text field / 書式 ${field.format} はテキスト項目のみ: ${field.key}`);
    }
    if (field.format === "past_date" && field.type !== "date") {
      throw new Error(`past_date needs a date field / past_date は日付項目のみ: ${field.key}`);
    }
    if (field.max_length !== undefined && field.type !== "text") {
      throw new Error(`max_length needs a text field / max_length はテキスト項目のみ: ${field.key}`);
    }
    if ((field.min !== undefined || field.max !== undefined) && field.type !== "number") {
      throw new Error(`min/max need a number field / min・max は数値項目のみ: ${field.key}`);
    }
  }
  let hasRequiredScope = false;
  for (const { id, when, require, outcome, severity } of bundle.rules) {
    if (outcome === "out_of_scope" && (severity !== "blocking" || require.length || when === "always")) {
      throw new Error(`${id}: Scope rules must be conditional, blocking, and request no documents / 対象外ルールは条件付き・ブロッキングで、書類を要求しません`);
    }
    const { comparisons } = parseCondition(when);
    for (const { key, value } of comparisons) {
      const field = intake.get(key);
      if (!field) throw new Error(`${id}: Unknown intake field / 不明な入力項目: ${key}`);
      if (!acceptsIntakeValue(field, value)) {
        throw new Error(`${id}: Comparison value is not allowed for intake field ${key} (${field.type}) / 比較値が入力項目の型や選択肢と一致しません`);
      }
    }
    if (outcome === "out_of_scope" && comparisons.every(({ key }) => intake.get(key)?.required)) hasRequiredScope = true;
    for (const key of require) {
      if (!documents.has(key)) throw new Error(`${id}: Unknown document / 不明な書類: ${key}`);
    }
  }
  if (bundle.kind === "permit" && !hasRequiredScope) {
    throw new Error("Permit needs a cited scope rule over required intake / 許可手続きには必須入力に基づく引用付きの対象範囲ルールが必要です");
  }
  for (const field of bundle.intake) {
    if ((field.type === "enum") !== !!field.options) throw new Error(`Invalid options / 無効な選択肢: ${field.key}`);
    if (field.option_labels) {
      const options = new Set(field.options);
      const labels = Object.keys(field.option_labels);
      if (field.type !== "enum" || labels.length !== options.size || labels.some((key) => !options.has(key))) {
        throw new Error(`Option labels must match enum options exactly / 選択肢のラベルは enum の値と一致する必要があります: ${field.key}`);
      }
    }
    if (documents.has(field.key)) throw new Error(`Duplicate intake/document key / 入力項目と書類のキーが重複: ${field.key}`);
  }
  for (const key of Object.values(bundle.form?.fields ?? {})) {
    if (!intake.has(key)) throw new Error(`Unknown form input / 不明な申請書項目: ${key}`);
  }
}
