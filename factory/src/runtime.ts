import { readdirSync, readFileSync } from "node:fs";
import { fillPdf } from "./forms.ts";
import { intakeProblem, parseCondition } from "./rules.ts";
import { missingFile, readJson, repoPath, repoRoot } from "./storage.ts";
import { z } from "zod";
import { cityThemeSchema, gateReportSchema, lifeEvent, requestId, requestTypeSchema, slug } from "./types.ts";
import type { CheckDecision, Facts, GateReport, RequestType } from "./types.ts";

export type { CheckDecision, Citation, CityTheme, Facts, GateReport, RequestType } from "./types.ts";

export function checkBundle(bundle: RequestType, facts: Facts): CheckDecision {
  const missing = new Set<string>();
  const invalid: { key: string; reason: string }[] = [];
  for (const field of bundle.intake) {
    const value = Object.hasOwn(facts, field.key) ? facts[field.key] : null;
    if (value == null || (typeof value === "string" && !value.trim())) {
      if (field.required) missing.add(field.key);
      continue;
    }
    const problem = intakeProblem(field, value);
    // An invalid value counts as not provided (so rules never act on it), and says why for the form to show.
    if (problem) {
      missing.add(field.key);
      invalid.push({ key: field.key, reason: problem });
    }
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
  return { outcome, missing: [...missing], findings, ...(invalid.length ? { invalid } : {}) };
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
        .filter((file) => file.isFile() && file.name !== "theme.json" && !file.name.startsWith("intro-") && file.name.endsWith(".json"))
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
    // z.iso.date rejects impossible dates (Date alone would turn 2026-02-30 into March 2).
    if (!z.iso.date().safeParse(eventDate).success) throw new Error("eventDate must be a valid YYYY-MM-DD date");
    const lifeEventId = lifeEvent.parse(event);
    const start = new Date(`${eventDate}T00:00:00Z`);
    return listRequestTypes(city)
      .filter((bundle) => bundle.life_events?.includes(lifeEventId) || bundle.deadlines?.some((d) => d.event === lifeEventId))
      .map((bundle) => ({
        id: bundle.id, title: bundle.title,
        deadlines: (bundle.deadlines ?? []).filter((d) => d.event === lifeEventId).map((d) => ({
          id: d.id, label: d.label, within_days: d.within_days,
          due: new Date(start.getTime() + d.within_days * 86_400_000).toISOString().slice(0, 10),
          citation: bundle.citations[d.cite],
        })),
      }))
      .sort((a, b) => (a.deadlines[0]?.due ?? "9999").localeCompare(b.deadlines[0]?.due ?? "9999"));
  }

  /**
   * Verbatim passages from a procedure's cached official pages that match a question, for facts the schema doesn't
   * model (amounts, payment dates, opening hours). Each passage is an exact line of the cached source, so a citation
   * to it passes the same G1 check as compiled citations. Matching is literal (Japanese by character pairs, other
   * text by words), so callers should search with the official terms (e.g. 支給日, 受付時間, fee), not the raw question.
   */
  async function searchSources(id: string, query: string, limit = 5) {
    // Loaded on demand so the app's bundle doesn't pull in the HTML/PDF readers unless search is used.
    const { cachedSources, normalizeQuote } = await import("./sources.ts");
    const sources = await cachedSources(root, requestId.parse(id));
    const q = normalizeQuote(query).toLowerCase();
    const terms = new Set<string>();
    for (const word of q.split(/[\s、。,.?？!！()（）「」]+/).filter(Boolean)) {
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) {
        for (let i = 0; i + 1 < word.length; i++) terms.add(word.slice(i, i + 2));
      } else if (word.length > 2) terms.add(word);
    }
    if (!terms.size) return [];
    const hits: { source: string; quote: string; score: number }[] = [];
    for (const [source, text] of sources) {
      for (const line of text.split("\n")) {
        const quote = normalizeQuote(line);
        if (quote.length < 6 || quote.length > 400) continue;
        const lower = quote.toLowerCase();
        let score = 0;
        for (const term of terms) if (lower.includes(term)) score++;
        if (score) hits.push({ source, quote, score: score / Math.sqrt(terms.size) });
      }
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  return {
    searchSources,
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

/** RFC 5545 text: escape backslash, semicolon, comma and line breaks. */
function icsText(text: string): string {
  return text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, "\\n");
}

/** RFC 5545 folding: lines of at most 75 octets, continuation lines start with a space, never splitting a UTF-8 character. */
function foldIcs(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    const limit = parts.length ? 74 : 75;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** An iCalendar file of all-day reminders, one per dated deadline, for any calendar app. */
export function deadlinesIcs(plan: ReturnType<typeof planLifeEvent>, lang: "en" | "ja", stamp = new Date()): string {
  const day = (iso: string) => iso.replaceAll("-", "");
  const now = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = plan.flatMap((item) => item.deadlines.flatMap((d) => [
    "BEGIN:VEVENT", `UID:${item.id.replace("/", "-")}-${d.id}-${d.due}@city-hall-factory`, `DTSTAMP:${now}`,
    `DTSTART;VALUE=DATE:${day(d.due)}`, `SUMMARY:${icsText(`${d.label[lang]} · ${item.title[lang]}`)}`,
    ...(d.citation ? [`DESCRIPTION:${icsText(d.citation.quote)}`] : []),
    "BEGIN:VALARM", "TRIGGER:-P3D", "ACTION:DISPLAY", `DESCRIPTION:${icsText(d.label[lang])}`, "END:VALARM",
    "END:VEVENT",
  ]));
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//City Hall AI Factory//EN", ...lines, "END:VCALENDAR"]
    .map(foldIcs).join("\r\n") + "\r\n";
}
