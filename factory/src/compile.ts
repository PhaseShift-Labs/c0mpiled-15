import { randomUUID } from "node:crypto";
import { z } from "zod";
import { lessonsFor } from "./fixer.ts";
import { fillableFields } from "./forms.ts";
import { verifyCitations } from "./g1.ts";
import { toolSchema, type CompilerModel } from "./model.ts";
import { validateRules } from "./rules.ts";
import { cachedSources } from "./sources.ts";
import { missingFile, readJson, writeJson } from "./storage.ts";
import { requestId, requestTypeSchema } from "./types.ts";
import type { GateReport, RequestType } from "./types.ts";

/** What repair may tell the compiler: the previous bundle and aggregate failure categories, never test content. */
export type RepairBrief = { previous: RequestType; failures: string };

export async function compile(root: string, id: string, model: CompilerModel, onReject?: (message: string) => void,
  repair?: RepairBrief, fix?: { hint?: string }) {
  requestId.parse(id);
  const sources = await cachedSources(root, id);
  const path = `bundles/${id}.json`;
  let previousVersion = 0;
  try {
    previousVersion = requestTypeSchema.parse(readJson(root, path)).version;
  } catch (error) {
    if (!missingFile(error)) throw error;
  }
  const version = previousVersion + 1;
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  const formFields = new Map(await Promise.all([...sources.keys()].filter((path) => /\/form(?:-\d+)?\.pdf$/.test(path))
    .map(async (path) => [path, await fillableFields(root, path)] as const)));
  const prompt = `Compile the procedure ${id}, version ${version}, effective_from ${date}.
Use the supplied source text only. If something is not supported, omit it; never invent a fee or requirement.
Source paths ending in staff-N.txt or staff-N.pdf were provided by city staff to clarify or update the official pages:
use and cite them where they settle a detail, quoting them verbatim; where they conflict with an official page, follow the
staff source and also cite it, since staff provide it to correct outdated text.
For each channel, fee_jpy is a fixed application fee in Japanese yen only when explicit. Use null if unstated,
variable, or denominated in another currency, and zero only when explicitly free. Do not exchange currencies.
Put verified fee conditions and amounts in their original currency in cited rule explanations. Never put a benefit
payment amount in fee_jpy. Do not request bank account numbers as intake facts.
Model the official form's fields as typed intake: give each field the format the form requires when it has one
(format: postal_code_jp for 郵便番号, phone_jp/phone_us, zip_us, email, kana for フリガナ, digits, past_date for
生年月日), max_length for text fields the form limits, and min/max for number fields. Never model an individual number
(個人番号, マイナンバー), a residence card number or any other national ID as intake, and never map one into form.fields:
the resident writes it on the official form by hand. If the form has such a field, say so in a cited rule explanation.
Use bilingual labels and explanations. Phrase each boolean intake label as a plain, positive yes/no question a
resident can answer (e.g. "Does the work follow the property's current zoning?"), never a negation or two questions
joined together; name the fact key in the same positive sense. Use snake_case keys for facts and documents, and kebab-case channel ids.
For each enum intake field, emit option_labels: an object keyed by the exact canonical options, each
with nonempty "en" and "ja" display labels grounded in the field's citation. Rules and facts use the
canonical option values, never the display labels. Omit option_labels for other field types.
Make intake fields required only if needed for all cases covered by your rules. Treat document keys as boolean facts
(true means provided). A rule condition must be "always" or use intake keys in comparisons, e.g.
"requester_relation == 'proxy'"; compare with == or != to string, boolean, or number literals; join with && or ||
without parentheses. Match the intake type exactly: enum comparisons use a listed canonical option, booleans
use unquoted true/false, numbers use unquoted numbers, and dates use a valid quoted YYYY-MM-DD date.
Use full, specific verbatim clauses for citations, at least four CJK characters in Japanese.
For permits, model the source's scope boundary with typed, required intake and at least one cited rule
with outcome "out_of_scope", severity "blocking", and require []. Only use this for a sourced exclusion
from this procedure, not for missing paperwork or unknown facts. Check scope facts before document completeness.
Do not leave explicit scope restrictions in citation text alone. If one applicant path is disallowed but
another is available, condition the rule on the attempted path and explain the alternate official route.
Cite everything in department, channels, intake, documents and rules. Do not cite a heading alone for a fee or
requirement. Optionally set form.pdf to a path in the fillable PDF field map below, and map only those
labels to cited intake keys. Use the enclosing label to distinguish the applicant from the subject or spouse.
Leave signatures and unverified layouts blank.
For residents' "at a glance" view, set eligibility to who can use this procedure (up to 6 short bilingual items,
e.g. "The resident themself or a member of the same household") and steps to how to apply, in order (up to 10 short
bilingual items, e.g. "Fill in the request form at the counter", "Show your ID"), each citing the clause that states it.
Omit either if the sources don't state it.
Set life_events to the resident situations this procedure belongs to (e.g. moving_in for a move-in notification,
having_a_child for child allowance, building_or_renovating for a building permit, certificates for a certificate copy).
Emit deadlines only for an explicit number of calendar days the sources state relative to an event (e.g. "within 14
days of moving in" → event moving_in, within_days 14), each with a bilingual label and a citation quoting that period.
Omit business-day, month-based, fixed-date or conditional deadlines and anything the sources don't state; never infer one.
A deadline's event is the day the period is counted FROM, not the life event the procedure belongs to: "within 15 days
of the day after the planned move-out date at your previous address" (前住所の転出予定日の翌日から15日以内) counts from
moving out → event moving_out, even for a moving-in procedure.

Fillable PDF field names (JSON path-to-names map):
${JSON.stringify(Object.fromEntries(formFields))}

JSON schema:
${JSON.stringify(z.toJSONSchema(requestTypeSchema))}

Sources (JSON path-to-text map, line breaks represent source blocks):
${JSON.stringify(Object.fromEntries(sources))}`;
  // What the factory has learned from earlier failures of this stage, plus a fixer's hint for this retry.
  const known = lessonsFor(root, "compile + G1");
  const learned = (known.length ? `\n\nKnown pitfalls from earlier runs (avoid them):\n${known.map((h) => `- ${h}`).join("\n")}` : "") +
    (fix?.hint ? `\n\nThe previous attempt for this procedure failed. Fix: ${fix.hint}` : "");
  const repairNote = repair ? `

REPAIR. The previous version below failed hidden acceptance tests. You only see aggregate failure categories
(test class, failure reason, and whether the compiled rules alone produced the expected decision):
${repair.failures}
Make the smallest change to the previous version that the sources support and that plausibly addresses these
categories: for example, a missing or overly broad rule, an intake field wrongly required, a document required in
the wrong case, or a missing scope boundary. Keep unchanged ids, keys, labels and citations identical. Never add a
requirement the sources don't state to satisfy a test. Return the full JSON object.
Previous version:
${JSON.stringify(repair.previous)}` : "";
  let feedback = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    // Structured output when available: the model fills one tool whose input schema is the procedure schema.
    const reply = model.generateJson
      ? await model.generateJson(prompt + learned + repairNote + feedback, "procedure_schema", toolSchema(requestTypeSchema))
      : await model.generate(prompt + learned + repairNote + feedback);
    let result;
    try {
      const json = JSON.parse(reply);
      const bundle = requestTypeSchema.parse({ ...json, id, version, effective_from: date });
      validateRules(bundle);
      const { errors, checked, verbatim } = verifyCitations(bundle, sources);
      if (errors.length) saveGateReport(root, bundle, { checked, verbatim });
      if (bundle.form) {
        const allowed = formFields.get(bundle.form.pdf) ?? [];
        for (const field of Object.keys(bundle.form.fields)) {
          if (!allowed.includes(field)) errors.push(`Unknown fillable PDF field / 記入できない PDF 項目: ${field}`);
        }
      }
      if (errors.length) throw new Error(errors.join("\n"));
      result = { bundle, checked, verbatim };
    } catch (error) {
      onReject?.(`Compiler attempt ${attempt} rejected / コンパイル試行 ${attempt} を却下: ${String(error)}`);
      if (attempt === 2) throw error;
      feedback = `\nPrevious response failed checks. Correct these errors; return the full JSON object:\n${String(error)}`;
      continue;
    }
    writeJson(root, path, result.bundle);
    saveGateReport(root, result.bundle, { checked: result.checked, verbatim: result.verbatim });
    return result;
  }
  throw new Error("No valid bundle / 有効なバンドルがありません");
}

let lastReportMs = 0;

export function saveGateReport(
  root: string,
  bundle: RequestType,
  citations: GateReport["g1_citations"],
  holdouts?: GateReport["g2_holdouts"],
  visible?: GateReport["g2_visible"],
) {
  // Failed and accepted attempts can finish in the same wall-clock millisecond.
  lastReportMs = Math.max(Date.now(), lastReportMs + 1);
  const run = new Date(lastReportMs).toISOString();
  writeJson(root, `runs/${run.replaceAll(":", "-")}-${randomUUID().slice(0, 8)}/report.json`, {
    run, request_type: bundle.id, version: bundle.version, g1_citations: citations,
    g2_holdouts: holdouts, ...(visible ? { g2_visible: visible } : {}), published: false,
  });
}
