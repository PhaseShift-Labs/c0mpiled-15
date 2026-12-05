import type { CompilerModel } from "./model.ts";

/** Titles that read like a resident procedure; also the fallback when no model is available. */
export const procedureWords =
  /届|申請|手続|証明|手当|登録|交付|申込|助成|給付|許可|加入|免除|\bapply\b|application|permit|licen[cs]e|register|registration|certificate|request/i;

/**
 * Mark which catalog entries are real resident procedures (notifications, applications, certificates, benefits,
 * registrations, permits, insurance and pension enrolment, taxes) rather than news, events, maps, associations,
 * recruitment or general information. One cheap model call for the whole list; without a model, or if the reply
 * can't be used, fall back to the title words above. Only pre-selection: the operator still decides what to build.
 */
export async function triageProcedures<T extends { title: string; url: string }>(
  entries: T[], model?: CompilerModel,
): Promise<(T & { likely: boolean })[]> {
  const byWords = (entry: T) => procedureWords.test(entry.title);
  if (!model || !entries.length) return entries.map((entry) => ({ ...entry, likely: byWords(entry) }));
  try {
    const list = entries.map((entry) => ({ title: entry.title, url: entry.url }));
    const reply = await model.generate(`From this list of links on a city's official guide page, keep only pages that are
resident procedures: notifications, applications, certificates, benefits, registrations, permits, insurance or pension
enrolment, and taxes. Drop news, events, maps, associations, recruitment and general information.
Reply with JSON {"keep": [urls]} using URLs exactly as given.
${JSON.stringify(list)}`);
    const json = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)) as { keep?: unknown };
    if (!Array.isArray(json.keep)) throw new Error("no keep list");
    const keep = new Set(json.keep.filter((url): url is string => typeof url === "string"));
    // A reply that keeps nothing we offered is unusable; fall back rather than pre-select nothing.
    if (!entries.some((entry) => keep.has(entry.url))) throw new Error("no known urls kept");
    return entries.map((entry) => ({ ...entry, likely: keep.has(entry.url) }));
  } catch {
    return entries.map((entry) => ({ ...entry, likely: byWords(entry) }));
  }
}
