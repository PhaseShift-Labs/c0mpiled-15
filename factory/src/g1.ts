import { normalizeQuote } from "./sources.ts";
import type { RequestType } from "./types.ts";

export function verifyCitations(bundle: RequestType, sources: ReadonlyMap<string, string>) {
  const errors: string[] = [];
  const refs = [bundle.department, ...bundle.channels, ...bundle.intake, ...bundle.documents, ...bundle.rules,
    ...(bundle.deadlines ?? []), ...(bundle.eligibility ?? []), ...(bundle.steps ?? [])];
  const missing = [...new Set(refs.map(({ cite }) => cite))].filter((cite) => !Object.hasOwn(bundle.citations, cite));
  for (const cite of missing) errors.push(`Missing citation / 引用なし: ${cite}`);
  let verbatim = 0;
  const entries = Object.entries(bundle.citations);
  for (const [id, citation] of entries) {
    const quote = normalizeQuote(citation.quote);
    const source = sources.get(citation.source);
    const cjk = quote.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu);
    if (!source || quote.length < 4 || (cjk && cjk.length < 4) || !normalizeQuote(source).includes(quote)) {
      errors.push(`Quote not verified / 引用を確認できません: ${id} (${citation.source})`);
    } else {
      verbatim++;
    }
  }
  if (bundle.form && (!/\/form(?:-\d+)?\.pdf$/.test(bundle.form.pdf) || !sources.has(bundle.form.pdf))) {
    errors.push(`Form is not a cached PDF / 未取得の PDF: ${bundle.form.pdf}`);
  }
  return { checked: entries.length + missing.length, verbatim, errors };
}
