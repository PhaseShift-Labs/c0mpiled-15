import { compile } from "./compile.ts";
import { assemble } from "./assemble.ts";
import { gate } from "./gate.ts";
import { authorHoldouts } from "./holdout-author.ts";
import { runPublicJourney } from "./journey.ts";
import { repair } from "./repair.ts";
import { anthropicCompiler, anthropicHoldoutAuthor } from "./model.ts";
import { discover } from "./sources.ts";
import { repoRoot } from "./storage.ts";
import { requestId, slug } from "./types.ts";

async function main() {
  const [command, city, proc, source, ...extra] = process.argv.slice(2);
  if (command === "discover" && city && proc && source && extra.length % 2 === 0 &&
      extra.every((arg, index) => index % 2 === 1 || arg === "--reference")) {
    const id = requestId.parse(`${city}/${proc}`);
    // Only called when the city's site names it in one language; the result is labelled "translated".
    const translate = async (name: string, to: "en" | "ja") => {
      const reply = JSON.parse(await anthropicCompiler().generate(
        `Give the official ${to === "ja" ? "Japanese" : "English"} name of the municipality "${name}" as {"name": "..."}.`));
      if (typeof reply?.name !== "string" || !reply.name.trim() || reply.name.length > 40) throw new Error("Invalid city name translation");
      return reply.name.trim();
    };
    const { files, theme, themeError } = await discover(repoRoot, id, source, fetch, extra.filter((_, index) => index % 2 === 1), translate);
    console.log(`Cached / 保存済み: sources/${id}/ (${Object.keys(files).join(", ")})`);
    if (theme) console.log(`Theme / テーマ: bundles/${slug.parse(city)}/theme.json (${theme.city.en} / ${theme.city.ja})`);
    else console.warn(`City identity not found / 自治体の識別情報なし: ${themeError}`);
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
  if (command === "repair" && city && proc && !source) {
    const id = requestId.parse(`${city}/${proc}`);
    const result = await repair(repoRoot, id, anthropicCompiler(), () => gate(repoRoot, id, false));
    const score = (s?: { passed: number; total: number }) => s ? `${s.passed}/${s.total}` : "not scored / 未採点";
    console.log(`Repair / 修復: ${result.status} · v${result.from_version} ${score(result.before)}` +
      (result.to_version ? ` → v${result.to_version} ${score(result.after)}` : ""));
    if (result.status === "app_layer") {
      console.log("Compiled rules already give the expected decisions; the failures are in the app's chat, not the bundle. / ルールは期待どおり。失敗はアプリ側");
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
  npm run factory -- journey <public-journey-name>`;
  if (command === "--help" || command === "help") console.log(usage);
  else throw new Error(usage);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
