import { readFileSync } from "node:fs";
import { compile } from "./compile.ts";
import { amendSources } from "./amend.ts";
import { assemble } from "./assemble.ts";
import { build } from "./build.ts";
import { catalog } from "./catalog.ts";
import { explore } from "./explore.ts";
import { resolveCity } from "./resolve.ts";
import { cityIssues } from "./issues.ts";
import { startConsole } from "./console.ts";
import { gate } from "./gate.ts";
import { authorHoldouts } from "./holdout-author.ts";
import { runPublicJourney } from "./journey.ts";
import { repair } from "./repair.ts";
import { cachedProcedures, checkForUpdates, publishUpdate, stageUpdate } from "./maintain.ts";
import { anthropicCompiler, anthropicHoldoutAuthor } from "./model.ts";
import { discover, discoverTheme, ingestSavedPage } from "./sources.ts";
import { repoRoot } from "./storage.ts";
import { requestId, slug } from "./types.ts";

// Only called when the city's site names it in one language; the result is labelled "translated".
async function translate(name: string, to: "en" | "ja") {
  const text = await anthropicCompiler().generate(
    `Give the official ${to === "ja" ? "Japanese" : "English"} name of the municipality "${name}". Reply only {"name": "..."}.`);
  // Tolerate prose or code fences around the JSON object.
  const reply = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "{}");
  if (typeof reply?.name !== "string" || !reply.name.trim() || reply.name.length > 60) throw new Error("Invalid city name translation");
  return reply.name.trim();
}

async function main() {
  const [command, city, proc, source, ...extra] = process.argv.slice(2);
  if (command === "discover" && city && proc && source && extra.length % 2 === 0 &&
      extra.every((arg, index) => index % 2 === 1 || arg === "--reference")) {
    const id = requestId.parse(`${city}/${proc}`);
    const { files, theme, themeError } = await discover(repoRoot, id, source, fetch, extra.filter((_, index) => index % 2 === 1), translate);
    console.log(`Cached / 保存済み: sources/${id}/ (${Object.keys(files).join(", ")})`);
    if (theme) console.log(`Theme / テーマ: bundles/${slug.parse(city)}/theme.json (${theme.city.en} / ${theme.city.ja})`);
    else console.warn(`City identity not found / 自治体の識別情報なし: ${themeError}`);
    return;
  }
  if (command === "ingest" && city && proc && source && extra.length === 1) {
    // factory ingest <city> <proc> <official-url> <saved-page.html>: a page saved in a normal browser.
    const id = requestId.parse(`${city}/${proc}`);
    ingestSavedPage(repoRoot, id, source, readFileSync(extra[0], "utf8"));
    console.log(`Cached the saved official page / 保存した公式ページを登録: sources/${id}/ (provided_by operator-browser)`);
    try {
      const theme = await discoverTheme(repoRoot, city, new URL(source), fetch, translate);
      console.log(`Theme / テーマ: ${theme.city.en} / ${theme.city.ja}${theme.auto_fixes?.length ? ` · auto-fixed: ${theme.auto_fixes.join("; ")}` : ""}`);
    } catch (error) {
      console.warn(`City identity not found / 自治体の識別情報なし: ${error instanceof Error ? error.message : error}`);
    }
    return;
  }
  if (command === "compile" && city && proc && !source) {
    const id = requestId.parse(`${city}/${proc}`);
    const { checked, verbatim } = await compile(repoRoot, id, anthropicCompiler(), (message) => console.warn(message));
    console.log(`G1: ${verbatim}/${checked} verified / 引用を確認`);
    console.log(`Bundle / バンドル: bundles/${id}.json`);
    return;
  }
  if (command === "author-holdouts" && city && proc && !source) {
    const id = requestId.parse(`${city}/${proc}`);
    const total = await authorHoldouts(repoRoot, id, anthropicHoldoutAuthor());
    console.log(`Frozen private suite: ${total} cases / 非公開スイートを保存: ${total} 件`);
    return;
  }
  if (command === "assemble" && city && !proc) {
    const { pages, registry } = assemble(repoRoot, city);
    console.log(`Generated / 生成済み: ${pages} page(s), ${registry}`);
    return;
  }
  if (command === "gate" && city && proc && (!source || source === "--citations-only") && !extra.length) {
    const ok = await gate(repoRoot, requestId.parse(`${city}/${proc}`), source === "--citations-only");
    if (!ok) process.exitCode = 1;
    return;
  }
  if (command === "amend" && city && proc && source && extra.length === 1) {
    const id = requestId.parse(`${city}/${proc}`);
    const value = extra[0];
    const input = source === "--url" ? { kind: "url" as const, url: value }
      : source === "--note" ? { kind: "note" as const, text: value }
      : source === "--pdf" ? { kind: "pdf" as const, bytes: readFileSync(value) }
      : source === "--image" && /\.(png|jpe?g)$/i.test(value)
        ? { kind: "image" as const, bytes: readFileSync(value), ext: value.split(".").pop()!.toLowerCase() as "png" | "jpg" | "jpeg" }
      : undefined;
    if (!input) throw new Error("Use --url <official-url>, --note <text>, --pdf <file> or --image <file.png|jpg>");
    const { file, provided_by } = await amendSources(repoRoot, id, input);
    console.log(`Added ${provided_by} evidence / 資料を追加: ${file}. Rebuild with: build ${city} ${proc}=<its url> (or compile ${city} ${proc})`);
    return;
  }
  if (command === "issues" && city && !proc) {
    const groups = cityIssues(repoRoot, city);
    if (!groups.length) console.log("No reports from the app / アプリからの報告はありません");
    for (const group of groups) {
      console.log(`${group.procedure} · ${group.count} report(s) / 件`);
      for (const issue of group.issues) {
        console.log(`  ${issue.at} ${issue.from} ${issue.kind}: ${issue.note}\n    → factory ${issue.action.command}  (${issue.action.why.en})`);
      }
    }
    return;
  }
  if (command === "console" && !city) {
    const port = Number(process.env.FACTORY_CONSOLE_PORT || 3300);
    startConsole(repoRoot, port);
    console.log(`Factory console / ファクトリーコンソール: http://127.0.0.1:${port}/`);
    return;
  }
  if (command === "explore" && city) {
    // explore <city-or-home-url> [--goal "<text>"] [--json]
    const args = process.argv.slice(4);
    const goalAt = args.indexOf("--goal");
    const goal = goalAt >= 0 ? args[goalAt + 1] : undefined;
    const json = args.includes("--json");
    const model = process.env.ANTHROPIC_API_KEY ? anthropicCompiler({ fast: true }) : undefined;
    let home = city;
    if (!/^https:\/\//.test(city)) {
      const found = (await resolveCity(city, model)).find((c) => c.official === "government-domain" && !c.blocked);
      if (!found) throw new Error(`No official site found for ${city} / 公式サイトが見つかりません`);
      home = found.home;
    }
    const started = Date.now();
    const result = await explore(home, { model, goal, onProgress: json ? undefined : (e) => {
      if (e.kind === "found") console.error(`  found  ${e.title} · ${e.url}`);
    } });
    if (json) { console.log(JSON.stringify(result, null, 2)); return; }
    console.log(`${home} · visited ${result.visited} page(s)${result.sitemap ? " (sitemap used)" : ""} · ${result.procedures.length} procedure(s) · ${Math.round((Date.now() - started) / 1000)} s`);
    for (const p of result.procedures) console.log(`- [${p.life_event}] ${p.title}\n    ${p.reason}\n    "${p.evidence}"\n    ${p.url}`);
    return;
  }
  if (command === "catalog" && city && proc && !source) {
    slug.parse(city);
    // JSON on stdout so the factory console can offer the list; proc holds the index URL here.
    console.log(JSON.stringify(await catalog(proc), null, 2));
    return;
  }
  if (command === "build" && city && proc) {
    const args = process.argv.slice(4);
    const runGates = !args.includes("--no-gate");
    // --fast: the quicker compiler model; every quote is still checked against the official page (G1).
    const fast = args.includes("--fast");
    // --tests-first: freeze both test sets before compiling (default: they start together).
    const testsFirst = args.includes("--tests-first");
    const procedures = args.filter((arg) => !["--no-gate", "--fast", "--tests-first"].includes(arg)).map((arg) => {
      const at = arg.indexOf("=");
      if (at < 1) throw new Error(`Expected <proc>=<official-url> / <proc>=<公式URL> の形式で指定してください: ${arg}`);
      return { proc: arg.slice(0, at), url: arg.slice(at + 1) };
    });
    const steps = await build(repoRoot, city, procedures,
      { compiler: () => anthropicCompiler({ fast }), author: anthropicHoldoutAuthor, fixer: () => anthropicCompiler({ fast: true }),
        translate, runGates, testsFirst });
    const failed = steps.filter((s) => !s.ok).length;
    console.log(`Build / ビルド: ${steps.length - failed}/${steps.length} steps passed / ステップ成功`);
    if (failed) process.exitCode = 1;
    return;
  }
  if (command === "check-updates" && city && !source) {
    const ids = proc ? [requestId.parse(`${city}/${proc}`)] : cachedProcedures(repoRoot, slug.parse(city));
    for (const id of ids) {
      const results = await checkForUpdates(repoRoot, id);
      const changed = results.filter((r) => r.status !== "unchanged");
      console.log(`${id}: ${changed.length ? `${changed.length} changed / 変更あり` : "up to date / 最新"}`);
      for (const r of changed) {
        console.log(`  ${r.status} ${r.name} (${r.url})`);
        for (const line of r.textDiff?.removed ?? []) console.log(`    - ${line}`);
        for (const line of r.textDiff?.added ?? []) console.log(`    + ${line}`);
      }
    }
    return;
  }
  if (command === "stage-update" && city && proc && !source) {
    const update = await stageUpdate(repoRoot, requestId.parse(`${city}/${proc}`), anthropicCompiler());
    console.log(`Staged / ステージ済み: v${update.live_version} → v${update.staged_version} · G1 ${update.g1_citations.verbatim}/${update.g1_citations.checked}`);
    for (const line of update.schema_diff) console.log(`  ${line.en} / ${line.ja}`);
    return;
  }
  if (command === "publish" && city && proc && !source) {
    const result = publishUpdate(repoRoot, requestId.parse(`${city}/${proc}`));
    console.log(`Published / 公開: v${result.from_version} → v${result.to_version} (effective ${result.effective_from}); app reassembled (${result.pages} page(s)). Run gate to score hidden tests.`);
    return;
  }
  if (command === "repair" && city && proc && !source) {
    const id = requestId.parse(`${city}/${proc}`);
    const result = await repair(repoRoot, id, anthropicCompiler(), () => gate(repoRoot, id, false));
    const score = (s?: { passed: number; total: number }) => s ? `${s.passed}/${s.total}` : "not scored / 未採点";
    console.log(`Repair / 修復: ${result.status} · v${result.from_version} ${score(result.before)}` +
      (result.to_version ? ` → v${result.to_version} ${score(result.after)}` : ""));
    if (result.status === "not_attributable") {
      console.log("No failure shows the compiled rules giving a wrong decision; not recompiled. / ルール起因の失敗がないため再コンパイルしません");
    }
    if (!result.green) process.exitCode = 1;
    return;
  }
  if (command === "journey" && city && !proc) {
    const ok = await runPublicJourney(repoRoot, city);
    if (!ok) process.exitCode = 1;
    return;
  }
  const usage = `Usage / 使い方:
  npm run factory -- discover <city> <proc> <official-https-url> [--reference <official-pdf-url>]...
  npm run factory -- author-holdouts <city> <proc>
  npm run factory -- compile <city> <proc>
  npm run factory -- assemble <city>
  npm run factory -- gate <city> <proc> [--citations-only]
  npm run factory -- repair <city> <proc>
  npm run factory -- check-updates <city> [proc]
  npm run factory -- stage-update <city> <proc>
  npm run factory -- publish <city> <proc>
  npm run factory -- amend <city> <proc> (--url <official-url> | --note <text> | --pdf <file> | --image <file>)
  npm run factory -- issues <city>
  npm run factory -- ingest <city> <proc> <official-url> <saved-page.html>
  npm run factory -- console
  npm run factory -- explore <city-or-home-url> [--goal "<situation>"] [--json]
  npm run factory -- catalog <city> <official-index-url>
  npm run factory -- build <city> <proc>=<official-url>... [--no-gate] [--fast] [--tests-first]
  npm run factory -- journey <public-journey-name>`;
  if (command === "--help" || command === "help") console.log(usage);
  else throw new Error(usage);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
