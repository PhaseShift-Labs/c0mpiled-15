import { z } from "zod";

export const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const requestId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine((id) => !id.endsWith("/theme"), "theme is reserved / theme は予約済みです");
const text = z.string().trim().min(1);
const localized = z.object({ ja: text, en: text });
const citation = z.object({ source: text, quote: z.string().min(1) });
const severity = z.enum(["blocking", "advisory"]);
const inputType = z.enum(["enum", "text", "number", "boolean", "date"]);
export const intakeFormat = z.enum([
  "postal_code_jp", "phone_jp", "zip_us", "phone_us", "email",
  "kana", // katakana or hiragana (フリガナ)
  "digits", "past_date", // e.g. date of birth
]);
export const decisionOutcomeSchema = z.enum(["valid", "incomplete", "needs_documents", "should_reject", "out_of_scope"]);

export const lifeEvent = z.enum([
  "moving_in", "moving_out", "having_a_child", "starting_a_business", "building_or_renovating",
  "taxes", "certificates", "other",
]);

export const requestTypeSchema = z.object({
  id: requestId,
  version: z.number().int().positive(),
  effective_from: z.iso.date(),
  kind: z.enum(["certificate", "benefit", "permit", "notification"]),
  title: localized,
  department: z.object({ name: localized, phone: text, cite: text }),
  channels: z.array(z.object({
    id: slug, fee_jpy: z.number().int().nonnegative().nullable(), online: z.boolean(), cite: text,
  })).nonempty(),
  intake: z.array(z.object({
    key: text, type: inputType, options: z.array(text).nonempty().optional(),
    // How the value must look, taken from the official form (e.g. 個人番号 12 digits, 郵便番号 7 digits).
    format: intakeFormat.optional(), max_length: z.number().int().positive().max(1000).optional(),
    min: z.number().optional(), max: z.number().optional(),
    option_labels: z.record(text, localized).optional(),
    label: localized, required: z.boolean(), cite: text,
  })),
  rules: z.array(z.object({
    id: text, when: text, require: z.array(text), explain: localized, severity, cite: text,
    outcome: z.literal("out_of_scope").optional(),
  })),
  documents: z.array(z.object({ key: text, label: localized, cite: text })),
  form: z.object({ pdf: text, fields: z.record(text, text) }).optional(),
  // Optional: older bundles predate these. Both are cited like every other fact.
  // Life events let a city app group procedures by what's happening in the resident's life.
  life_events: z.array(lifeEvent).optional(),
  // "At a glance" for residents, each item cited: who can apply, and how to apply in order (counter, online, post…).
  eligibility: z.array(z.object({ text: localized, cite: text })).max(6).optional(),
  steps: z.array(z.object({ text: localized, cite: text })).max(10).optional(),
  // Deadlines stated by the source, relative to a resident's event (e.g. 14 days after moving in).
  deadlines: z.array(z.object({
    id: slug, label: localized, event: lifeEvent, within_days: z.number().int().positive().max(3660), cite: text,
  })).optional(),
  citations: z.record(text, citation),
});

export const factsSchema = z.record(z.string(), z.union([z.string(), z.boolean(), z.number(), z.null()]));
const scenarioClass = z.enum(["should_reject", "incomplete", "valid", "out_of_scope"]);

/** Why a test failed, as a type: which layer is wrong decides who fixes it. */
export const failureKind = z.enum(["rule_wrong_decision", "app_wrong_decision", "app_missing_wording", "app_missing_citation", "app_unreachable"]);
export type FailureKind = z.infer<typeof failureKind>;

/** Which part of the factory answers each kind of failure. */
export const fixedBy: Record<FailureKind, { step: "repair" | "app" | "operations"; en: string; ja: string }> = {
  rule_wrong_decision: { step: "repair", en: "Repair recompiles the rules from the failure category", ja: "修復がルールを再コンパイル" },
  app_wrong_decision: { step: "app", en: "The app's assistant must apply the compiled rules", ja: "アプリのアシスタントがルールを適用する必要あり" },
  app_missing_wording: { step: "app", en: "The app's answer must name the required item", ja: "アプリの回答に必要な語句が必要" },
  app_missing_citation: { step: "app", en: "The app must show the official source", ja: "アプリが公式の出典を示す必要あり" },
  app_unreachable: { step: "operations", en: "The app did not respond; check that it is running", ja: "アプリが応答せず。起動状態を確認" },
};

/** Why a compile attempt was rejected, as a type (G1 quotes vs. the schema itself). */
export const compileFailureKind = z.enum(["quote_not_in_source", "schema_invalid"]);
export type CompileFailureKind = z.infer<typeof compileFailureKind>;

export function classifyCompileFailure(message: string): CompileFailureKind {
  return /Missing citation|引用なし|Quote not verified|引用を確認できません|not (?:present )?verbatim|not found in/i.test(message) ? "quote_not_in_source" : "schema_invalid";
}

export const holdoutSchema = z.object({
  id: text, class: scenarioClass, lang: z.enum(["en", "ja"]), input: text,
  facts: factsSchema,
  expect: z.object({ outcome: text, must_mention: z.array(text), must_cite: z.boolean() }),
});

export const judgeVerdictSchema = z.object({
  verdict: z.enum(["agree", "disagree", "unsure"]),
  faithful: z.boolean(), helpful: z.boolean(), reason: z.string().max(240),
});

export const visibleCaseSchema = z.object({
  id: z.string().max(80), lang: z.enum(["en", "ja"]), input: z.string().max(2000),
  expected: z.object({ outcome: z.string().max(40), must_mention: z.array(z.string().max(200)).max(10), must_cite: z.boolean() }),
  observed: z.string().max(40).optional(),
  answer: z.string().max(1500),
  citations: z.array(z.object({ href: z.string().max(500).optional(), quote: z.string().max(500).optional(), label: z.string().max(200) })).max(10),
  checks: z.object({ outcome: z.boolean(), wording: z.boolean(), citation: z.boolean() }),
  pass: z.boolean(),
  kind: failureKind.optional(),
  judge: judgeVerdictSchema.optional(),
});
export type VisibleCase = z.infer<typeof visibleCaseSchema>;

export const gateReportSchema = z.object({
  run: text, request_type: requestId, version: z.number().int().positive(),
  g1_citations: z.object({ checked: z.number().int().nonnegative(), verbatim: z.number().int().nonnegative() }),
  g2_holdouts: z.object({
    total: z.number().int().nonnegative(), passed: z.number().int().nonnegative(),
    failed: z.array(z.object({
      id: text, class: scenarioClass, reason: text,
      // Whether the compiled rules alone gave the expected outcome for the case's facts.
      // Separates a wrong compiled rule from a chat that fails to apply a correct one.
      rules_check: z.enum(["matched", "mismatched", "not_run"]).optional(),
      kind: failureKind.optional(),
      // What the app showed (its data-outcome), so a wrong decision can be told apart from a refusal.
      observed: z.string().max(40).optional(),
    })),
  }).optional(),
  // The visible test set: same checks as the hidden set, reported in full.
  g2_visible: z.object({
    total: z.number().int().nonnegative(), passed: z.number().int().nonnegative(),
    failed: z.array(z.object({ id: text, class: scenarioClass, reason: text, observed: z.string().max(40).optional(),
      kind: failureKind.optional() })),
    // Visible cases only: the full transcript, the deterministic checks (the score), and an advisory judge opinion.
    cases: z.array(visibleCaseSchema).max(50).optional(),
  }).optional(),
  g3_audit: z.object({ model: text, blocking: z.number().int().nonnegative(), advisory: z.number().int().nonnegative() }).optional(),
  published: z.boolean(),
});

const nameSource = z.enum(["official", "translated", "fallback", "operator"]);

export const cityThemeSchema = z.object({
  // logo is optional: a city whose site has no findable emblem still gets its app, without one.
  city: localized, logo: text.optional(),
  colors: z.object({ primary: z.string().regex(/^#[\da-f]{6}$/i), accent: z.string().regex(/^#[\da-f]{6}$/i) }),
  site: z.url(), cite: z.object({ logo: z.url() }).optional(),
  // Optional for themes discovered before generic discovery existed.
  primary_lang: z.enum(["en", "ja"]).optional(),
  // official: on the city's own site; translated: a model translation; fallback: the other language's name or the
  // page title, because nothing better was found; operator: set by a person in the factory console.
  name_source: z.object({ en: nameSource, ja: nameSource }).optional(),
  // What discovery had to work around and how (e.g. "Emblem not found in the page header → used the site's app icon"),
  // shown in the console next to an Edit action.
  auto_fixes: z.array(z.string().max(200)).max(10).optional(),
});

export type RequestType = z.infer<typeof requestTypeSchema>;
export type Holdout = z.infer<typeof holdoutSchema>;
export type GateReport = z.infer<typeof gateReportSchema>;
export type CityTheme = z.infer<typeof cityThemeSchema>;
export type Facts = z.infer<typeof factsSchema>;
export type Citation = z.infer<typeof citation>;
export type CheckDecision = {
  outcome: z.infer<typeof decisionOutcomeSchema>;
  missing: string[];
  findings: { rule: string; explain: z.infer<typeof localized>; cite: string; severity: z.infer<typeof severity>; missing: string[] }[];
  // Fields whose value doesn't fit the official format (also listed in missing), with a reason code to translate.
  invalid?: { key: string; reason: string }[];
};
