import { z } from "zod";
import type { Facts, RequestType } from "./types.ts";

const comparison = /^([a-z][a-z0-9_]*)\s*(==|!=)\s*(?:'([^'\\]*)'|("(?:[^"\\]|\\.)*")|(true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?))$/;
const token = /\s*([a-z][a-z0-9_]*\s*(?:==|!=)\s*(?:'[^'\\]*'|"(?:[^"\\]|\\.)*"|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?))\s*(\|\||&&|$)/y;
const isoDate = z.iso.date();

type IntakeField = RequestType["intake"][number];
type Comparison = { key: string; op: string; value: string | boolean | number };

// A literal in a rule must belong to the same value domain we accept from a resident.
export function acceptsIntakeValue(field: IntakeField, value: unknown): boolean {
  switch (field.type) {
    case "enum": return typeof value === "string" && (field.options?.includes(value) ?? false);
    case "text": return typeof value === "string" && !!value.trim();
    case "date": return isoDate.safeParse(value).success;
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "boolean": return typeof value === "boolean";
  }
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
