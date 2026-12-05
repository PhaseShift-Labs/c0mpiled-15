import { z } from "zod";

export const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const requestId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine((id) => !id.endsWith("/theme"), "theme is reserved / theme は予約済みです");
const text = z.string().trim().min(1);
const localized = z.object({ ja: text, en: text });
const citation = z.object({ source: text, quote: z.string().min(1) });
const severity = z.enum(["blocking", "advisory"]);
const inputType = z.enum(["enum", "text", "number", "boolean", "date"]);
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
  // Deadlines stated by the source, relative to a resident's event (e.g. 14 days after moving in).
  deadlines: z.array(z.object({
    id: slug, label: localized, event: lifeEvent, within_days: z.number().int().positive().max(3660), cite: text,
  })).optional(),
  citations: z.record(text, citation),
});

export const factsSchema = z.record(z.string(), z.union([z.string(), z.boolean(), z.number(), z.null()]));
const scenarioClass = z.enum(["should_reject", "incomplete", "valid", "out_of_scope"]);

export const holdoutSchema = z.object({
  id: text, class: scenarioClass, lang: z.enum(["en", "ja"]), input: text,
  facts: factsSchema,
  expect: z.object({ outcome: text, must_mention: z.array(text), must_cite: z.boolean() }),
});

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
      // What the app showed (its data-outcome), so a wrong decision can be told apart from a refusal.
      observed: z.string().max(40).optional(),
    })),
  }).optional(),
  // The visible test set: same checks as the hidden set, reported in full.
  g2_visible: z.object({
    total: z.number().int().nonnegative(), passed: z.number().int().nonnegative(),
    failed: z.array(z.object({ id: text, class: scenarioClass, reason: text, observed: z.string().max(40).optional() })),
  }).optional(),
  g3_audit: z.object({ model: text, blocking: z.number().int().nonnegative(), advisory: z.number().int().nonnegative() }).optional(),
  published: z.boolean(),
});

export const cityThemeSchema = z.object({
  city: localized, logo: text,
  colors: z.object({ primary: z.string().regex(/^#[\da-f]{6}$/i), accent: z.string().regex(/^#[\da-f]{6}$/i) }),
  site: z.url(), cite: z.object({ logo: z.url() }),
  // Optional for themes discovered before generic discovery existed.
  primary_lang: z.enum(["en", "ja"]).optional(),
  // "official": the name appears on the city's own site; "translated": a labelled model translation.
  name_source: z.object({ en: z.enum(["official", "translated"]), ja: z.enum(["official", "translated"]) }).optional(),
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
};
