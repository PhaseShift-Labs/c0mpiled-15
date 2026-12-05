import { readdirSync, readFileSync } from "node:fs";
import { fillPdf } from "./forms.ts";
import { acceptsIntakeValue, parseCondition } from "./rules.ts";
import { missingFile, readJson, repoPath, repoRoot } from "./storage.ts";
import { cityThemeSchema, gateReportSchema, requestId, requestTypeSchema, slug } from "./types.ts";
import type { CheckDecision, Facts, GateReport, RequestType } from "./types.ts";

export type { CheckDecision, Citation, CityTheme, Facts, GateReport, RequestType } from "./types.ts";

export function checkBundle(bundle: RequestType, facts: Facts): CheckDecision {
  const missing = new Set<string>();
  for (const field of bundle.intake) {
    const value = Object.hasOwn(facts, field.key) ? facts[field.key] : null;
    if (value == null || (typeof value === "string" && !value.trim())) {
      if (field.required) missing.add(field.key);
      continue;
    }
    if (!acceptsIntakeValue(field, value)) missing.add(field.key);
  }
  const usableFacts = Object.fromEntries(Object.entries(facts).filter(([key]) => !missing.has(key)));
  const triggered = bundle.rules.filter((rule) => parseCondition(rule.when).match(usableFacts));
  const finding = (rule: RequestType["rules"][number], missing: string[]) => ({
    rule: rule.id, explain: rule.explain, cite: rule.cite, severity: rule.severity, missing,
  });
  const scope = triggered.filter(({ outcome }) => outcome === "out_of_scope");
  if (scope.length) {
    return { outcome: "out_of_scope", missing: [], findings: scope.map((rule) => finding(rule, [])) };
  }
  const findings = triggered.flatMap((rule) => {
    const required = rule.require.filter((doc) => !Object.hasOwn(facts, doc) || facts[doc] !== true);
    if (rule.require.length && !required.length) return [];
    if (rule.severity === "blocking") required.forEach((doc) => missing.add(doc));
    return [finding(rule, required)];
  });
  const outcome = findings.some((finding) => finding.severity === "blocking" && !finding.missing.length)
    ? "should_reject"
    : findings.some((finding) => finding.severity === "blocking")
      ? "needs_documents"
      : missing.size ? "incomplete" : "valid";
  return { outcome, missing: [...missing], findings };
}

export function createRuntime(root = repoRoot, fontBytes?: Uint8Array) {
  function getRequestType(id: string) {
    const bundle = requestTypeSchema.parse(readJson(root, `bundles/${requestId.parse(id)}.json`));
    if (bundle.id !== id) throw new Error(`Bundle ID mismatch / バンドル ID 不一致: ${id}`);
    return bundle;
  }

  function listRequestTypes(city: string) {
    const path = repoPath(root, `bundles/${slug.parse(city)}`);
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((file) => file.isFile() && file.name !== "theme.json" && file.name.endsWith(".json"))
        .flatMap((file) => {
          // One malformed bundle must not take down every procedure in the city.
          try {
            return [getRequestType(`${city}/${file.name.slice(0, -5)}`)];
          } catch (error) {
            console.warn(`Skipping invalid bundle / 無効なバンドルを除外: ${city}/${file.name}`, error instanceof Error ? error.name : "");
            return [];
          }
        })
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch (error) {
      if (missingFile(error)) return [];
      throw error;
    }
  }

  function getTheme(city: string) {
    try {
      return cityThemeSchema.parse(readJson(root, `bundles/${slug.parse(city)}/theme.json`));
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
  }

  function latestReport(id: string): GateReport | null {
    requestId.parse(id);
    let runs;
    try {
      runs = readdirSync(repoPath(root, "runs"), { withFileTypes: true });
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
    let latest: GateReport | null = null;
    for (const entry of runs) {
      if (!entry.isDirectory()) continue;
      try {
        const report = gateReportSchema.parse(readJson(root, `runs/${entry.name}/report.json`));
        if (report.request_type === id && (!latest || report.run > latest.run)) latest = report;
      } catch (error) {
        if (!missingFile(error)) throw error;
      }
    }
    return latest;
  }

  /**
   * A resident's to-do list for a life event in this city: every procedure tagged with the event, and the
   * source-stated deadline converted to a date. Deadlines without a source don't exist here.
   */
  function planLifeEvent(city: string, event: string, eventDate: string) {
    const start = new Date(`${eventDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(start.getTime())) throw new Error("eventDate must be YYYY-MM-DD");
    return listRequestTypes(city)
      .filter((bundle) => bundle.life_events?.includes(event as never) || bundle.deadlines?.some((d) => d.event === event))
      .map((bundle) => ({
        id: bundle.id, title: bundle.title,
        deadlines: (bundle.deadlines ?? []).filter((d) => d.event === event).map((d) => ({
          id: d.id, label: d.label, within_days: d.within_days,
          due: new Date(start.getTime() + d.within_days * 86_400_000).toISOString().slice(0, 10),
          citation: bundle.citations[d.cite],
        })),
      }))
      .sort((a, b) => (a.deadlines[0]?.due ?? "9999").localeCompare(b.deadlines[0]?.due ?? "9999"));
  }

  return {
    planLifeEvent,
    listRequestTypes,
    getRequestType,
    check: (id: string, facts: Facts) => checkBundle(getRequestType(id), facts),
    fillForm: (id: string, facts: Facts) => fillPdf(root, getRequestType(id), facts,
      fontBytes ?? (process.env.FACTORY_PDF_FONT ? readFileSync(process.env.FACTORY_PDF_FONT) : undefined)),
    getTheme,
    latestReport,
  };
}

export const { listRequestTypes, getRequestType, check, fillForm, getTheme, latestReport, planLifeEvent } = createRuntime();

/** An iCalendar file of all-day reminders, one per dated deadline, for any calendar app. */
export function deadlinesIcs(plan: ReturnType<typeof planLifeEvent>, lang: "en" | "ja", stamp = new Date()): string {
  const escape = (text: string) => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  const day = (iso: string) => iso.replaceAll("-", "");
  const now = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const events = plan.flatMap((item) => item.deadlines.map((d) => [
    "BEGIN:VEVENT", `UID:${item.id.replace("/", "-")}-${d.id}-${d.due}@city-hall-factory`, `DTSTAMP:${now}`,
    `DTSTART;VALUE=DATE:${day(d.due)}`, `SUMMARY:${escape(`${d.label[lang]} · ${item.title[lang]}`)}`,
    ...(d.citation ? [`DESCRIPTION:${escape(`${d.citation.quote}`)}`] : []),
    "BEGIN:VALARM", "TRIGGER:-P3D", "ACTION:DISPLAY", `DESCRIPTION:${escape(d.label[lang])}`, "END:VALARM",
    "END:VEVENT",
  ].join("\r\n")));
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//City Hall AI Factory//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
}
