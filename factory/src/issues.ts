import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { repoPath } from "./storage.ts";
import { requestId, slug } from "./types.ts";

/**
 * A problem report from a city app back to the factory. The app appends one JSON object per line to
 * apps/data/issues.jsonl. Reports never carry personal details: a short note, what the app showed, and which source.
 */
export const issueSchema = z.object({
  at: z.iso.datetime(),
  city: slug,
  procedure: requestId.optional(),
  from: z.enum(["resident", "staff"]),
  kind: z.enum(["outdated", "wrong_answer", "missing_procedure", "other"]),
  note: z.string().trim().min(1).max(500),
  outcome: z.string().max(40).optional(),
  source: z.string().max(300).optional(),
});
export type Issue = z.infer<typeof issueSchema>;

export const ISSUES_PATH = "apps/data/issues.jsonl";

/** The factory step that answers each kind of report. */
export function suggestedAction(issue: Issue): { command: string; why: { en: string; ja: string } } {
  const target = issue.procedure ? issue.procedure.replace("/", " ") : `${issue.city} <proc>`;
  switch (issue.kind) {
    case "outdated":
      return { command: `check-updates ${target}`, why: {
        en: "Re-fetch the official sources, show what changed, and stage an updated version for review.",
        ja: "公式資料を再取得し、変更点を表示して、更新版を確認用に用意します。" } };
    case "wrong_answer":
      return { command: `gate ${target}`, why: {
        en: "Re-run the tests to see whether the rules or the chat are at fault; repair only rule failures, or add a staff clarification.",
        ja: "テストを再実行し、ルールとチャットのどちらに原因があるかを確認します。ルールが原因の場合だけ修復するか、職員による補足を追加します。" } };
    case "missing_procedure":
      return { command: `catalog ${issue.city} <official-guide-url>`, why: {
        en: "Find the procedure on the city's official guide and build it.",
        ja: "自治体の公式案内ページで手続きを探し、ビルドします。" } };
    default:
      return { command: `amend ${target} --note "<clarification>"`, why: {
        en: "Add a staff clarification as citable evidence, then rebuild.",
        ja: "職員による補足を引用可能な資料として追加し、再ビルドします。" } };
  }
}

/** Open reports for a city, grouped by procedure (most reported first, newest report first within), each with the factory step that answers it. */
export function cityIssues(root: string, city: string) {
  slug.parse(city);
  const path = repoPath(root, ISSUES_PATH);
  if (!existsSync(path)) return [];
  const issues = readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try {
      const issue = issueSchema.parse(JSON.parse(line));
      return issue.city === city ? [issue] : [];
    } catch {
      return []; // A malformed line is skipped, never fatal.
    }
  }).sort((a, b) => b.at.localeCompare(a.at));
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = issue.procedure ?? `${city}/*`;
    groups.set(key, [...(groups.get(key) ?? []), issue]);
  }
  // Procedures with the most reports first; ties keep the newest report first.
  return [...groups].sort((a, b) => b[1].length - a[1].length).map(([procedure, list]) => ({
    procedure, count: list.length,
    issues: list.slice(0, 20).map((issue) => ({ ...issue, action: suggestedAction(issue) })),
  }));
}
