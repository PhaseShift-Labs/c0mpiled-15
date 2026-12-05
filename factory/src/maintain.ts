import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assemble } from "./assemble.ts";
import { compile, saveGateReport } from "./compile.ts";
import type { CompilerModel } from "./model.ts";
import { cachedSources, download, manifestSchema, safeSnapshot } from "./sources.ts";
import { readJson, repoPath, sha256, writeFile, writeJson } from "./storage.ts";
import { requestId, requestTypeSchema, type RequestType } from "./types.ts";

type Manifest = ReturnType<typeof manifestSchema.parse>;
export type FileCheck = {
  name: string; url: string; status: "unchanged" | "changed" | "gone";
  textDiff?: { added: string[]; removed: string[] };
};
export type DiffLine = { en: string; ja: string };

const candidateDir = (id: string) => `sources/${id}/.candidate`;
const stagedPath = (id: string) => `bundles/${id.split("/")[0]}/staged/${id.split("/")[1]}.json`;

/** A throwaway root holding one procedure's sources as described by `manifest`, with files taken from `files`. */
function scratchRoot(root: string, id: string, manifest: Manifest, files: Map<string, string>) {
  const temp = mkdtempSync(join(tmpdir(), "factory-candidate-"));
  for (const name of Object.keys(manifest.files)) {
    const from = files.get(name) ?? repoPath(root, `sources/${id}/${name}`);
    writeFile(temp, `sources/${id}/${name}`, readFileSync(from));
  }
  writeJson(temp, `sources/${id}/source.json`, manifest);
  return temp;
}

function lines(text: string) {
  return new Set(text.split("\n").map((line) => line.trim()).filter(Boolean));
}

/**
 * Re-fetch every official file of a procedure and compare it with the live cache. Changed files go to
 * sources/<id>/.candidate/ with a candidate manifest; the live cache, schema and app are not touched.
 */
export async function checkForUpdates(root: string, id: string, fetcher: typeof fetch = fetch): Promise<FileCheck[]> {
  requestId.parse(id);
  const live = manifestSchema.parse(readJson(root, `sources/${id}/source.json`));
  const results: FileCheck[] = [];
  const changed = new Map<string, string>();
  const candidate: Manifest = structuredClone(live);
  const at = new Date().toISOString();
  rmSync(repoPath(root, candidateDir(id)), { recursive: true, force: true });
  for (const [name, meta] of Object.entries(live.files)) {
    // Staff clarifications and uploads have no official URL to re-check.
    if (!meta.url.startsWith("https:")) continue;
    let fetched;
    try {
      fetched = await download(new URL(meta.url), fetcher);
    } catch (error) {
      if (/HTTP (404|410)\b/.test(String(error))) {
        results.push({ name, url: meta.url, status: "gone" });
        if (name !== "page.html") delete candidate.files[name];
        continue;
      }
      throw error;
    }
    // Normalise exactly like discovery, so an unchanged page has the same fingerprint.
    const bytes = name.endsWith(".html") ? Buffer.from(safeSnapshot(fetched.bytes.toString("utf8"))) : fetched.bytes;
    const hash = sha256(bytes);
    if (hash === meta.sha256) {
      results.push({ name, url: meta.url, status: "unchanged" });
      continue;
    }
    writeFile(root, `${candidateDir(id)}/${name}`, bytes);
    changed.set(name, repoPath(root, `${candidateDir(id)}/${name}`));
    candidate.files[name] = { ...meta, url: fetched.url.href, fetched_at: at, sha256: hash };
    if (name === "page.html") Object.assign(candidate, { url: fetched.url.href, fetched_at: at, sha256: hash });
    results.push({ name, url: meta.url, status: "changed" });
  }
  if (!changed.size && !results.some((r) => r.status === "gone")) return results;
  writeJson(root, `${candidateDir(id)}/source.json`, candidate);
  // Line-level diff of the extracted text, so a person can see what the city changed.
  const temp = scratchRoot(root, id, candidate, changed);
  try {
    const [before, after] = await Promise.all([cachedSources(root, id), cachedSources(temp, id)]);
    for (const result of results.filter((r) => r.status === "changed")) {
      const path = `sources/${id}/${result.name}`;
      const old = lines(before.get(path) ?? "");
      const now = lines(after.get(path) ?? "");
      result.textDiff = {
        added: [...now].filter((line) => !old.has(line)).slice(0, 20),
        removed: [...old].filter((line) => !now.has(line)).slice(0, 20),
      };
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return results;
}

/** Plain-language differences between the live schema and a staged one, in English and Japanese. */
export function schemaDiff(live: RequestType, staged: RequestType): DiffLine[] {
  const out: DiffLine[] = [];
  const byKey = <T>(items: T[] | undefined, key: (item: T) => string) => new Map((items ?? []).map((item) => [key(item), item]));
  const compare = <T>(kind: { en: string; ja: string }, a: Map<string, T>, b: Map<string, T>, name: (item: T) => { en: string; ja: string },
    changed: (x: T, y: T) => DiffLine | null) => {
    for (const [k, item] of b) if (!a.has(k)) out.push({ en: `Added ${kind.en}: ${name(item).en}`, ja: `${kind.ja}を追加: ${name(item).ja}` });
    for (const [k, item] of a) if (!b.has(k)) out.push({ en: `Removed ${kind.en}: ${name(item).en}`, ja: `${kind.ja}を削除: ${name(item).ja}` });
    for (const [k, item] of a) {
      const next = b.get(k);
      const line = next && changed(item, next);
      if (line) out.push(line);
    }
  };
  compare({ en: "question", ja: "入力項目" }, byKey(live.intake, (f) => f.key), byKey(staged.intake, (f) => f.key), (f) => f.label,
    (x, y) => JSON.stringify([x.type, x.required, x.options, x.label.en]) === JSON.stringify([y.type, y.required, y.options, y.label.en]) ? null
      : { en: `Changed question: ${y.label.en}`, ja: `入力項目を変更: ${y.label.ja}` });
  compare({ en: "rule", ja: "ルール" }, byKey(live.rules, (r) => r.id), byKey(staged.rules, (r) => r.id), (r) => r.explain,
    (x, y) => JSON.stringify([x.when, x.require, x.outcome, x.severity, x.explain.en]) === JSON.stringify([y.when, y.require, y.outcome, y.severity, y.explain.en]) ? null
      : { en: `Changed rule: ${y.explain.en}`, ja: `ルールを変更: ${y.explain.ja}` });
  compare({ en: "document", ja: "書類" }, byKey(live.documents, (d) => d.key), byKey(staged.documents, (d) => d.key), (d) => d.label,
    (x, y) => x.label.en === y.label.en ? null : { en: `Renamed document: ${x.label.en} → ${y.label.en}`, ja: `書類名を変更: ${x.label.ja} → ${y.label.ja}` });
  compare({ en: "deadline", ja: "期限" }, byKey(live.deadlines, (d) => d.id), byKey(staged.deadlines, (d) => d.id), (d) => d.label,
    (x, y) => x.within_days === y.within_days && x.event === y.event ? null
      : { en: `Deadline "${y.label.en}": ${x.within_days} → ${y.within_days} days`, ja: `期限「${y.label.ja}」: ${x.within_days}日 → ${y.within_days}日` });
  compare({ en: "channel", ja: "窓口" }, byKey(live.channels, (c) => c.id), byKey(staged.channels, (c) => c.id), (c) => ({ en: c.id, ja: c.id }),
    (x, y) => x.fee_jpy === y.fee_jpy && x.online === y.online ? null
      : { en: `Channel ${y.id}: fee ${x.fee_jpy ?? "not fixed"} → ${y.fee_jpy ?? "not fixed"} JPY${x.online !== y.online ? `, online ${x.online} → ${y.online}` : ""}`,
          ja: `窓口 ${y.id}: 手数料 ${x.fee_jpy ?? "未確定"} → ${y.fee_jpy ?? "未確定"} 円${x.online !== y.online ? `、オンライン ${x.online} → ${y.online}` : ""}` });
  return out;
}

/**
 * Compile the candidate sources into a staged schema (version = live + 1) beside the live one. G1 must pass against
 * the candidate sources. The live schema and the city app keep serving the current version until publish.
 */
export async function stageUpdate(root: string, id: string, compiler: CompilerModel, log: (message: string) => void = console.log) {
  requestId.parse(id);
  if (!existsSync(repoPath(root, `${candidateDir(id)}/source.json`))) {
    throw new Error("No source changes to stage; run check-updates first / 変更がありません。先に check-updates を実行してください");
  }
  const candidate = manifestSchema.parse(readJson(root, `${candidateDir(id)}/source.json`));
  const live = requestTypeSchema.parse(readJson(root, `bundles/${id}.json`));
  const changedFiles = readdirSync(repoPath(root, candidateDir(id))).filter((name) => name !== "source.json");
  const temp = scratchRoot(root, id, candidate,
    new Map(changedFiles.map((name) => [name, repoPath(root, `${candidateDir(id)}/${name}`)])));
  try {
    // Compile in the scratch root so a failure or a pass never overwrites the live schema.
    writeJson(temp, `bundles/${id}.json`, live);
    const { bundle, checked, verbatim } = await compile(temp, id, compiler, (message) => log(`  ${message.split("\n")[0]}`));
    writeJson(root, stagedPath(id), bundle);
    const diff = schemaDiff(live, bundle);
    const at = new Date().toISOString();
    const record = { run: at, request_type: id, live_version: live.version, staged_version: bundle.version,
      effective_from: bundle.effective_from, changed_files: changedFiles, g1_citations: { checked, verbatim }, schema_diff: diff };
    writeJson(root, `runs/${at.replaceAll(":", "-")}-update-${id.replace("/", "-")}/update.json`, record);
    return record;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function latestUpdate(root: string, id: string, version: number) {
  let dirs: string[] = [];
  try {
    dirs = readdirSync(repoPath(root, "runs")).filter((d) => d.endsWith(`-update-${id.replace("/", "-")}`)).sort().reverse();
  } catch { /* no runs yet */ }
  for (const dir of dirs) {
    const record = readJson(root, `runs/${dir}/update.json`) as { staged_version?: number; g1_citations?: { checked: number; verbatim: number };
      schema_diff?: DiffLine[]; effective_from?: string };
    if (record.staged_version === version) return record;
  }
  return null;
}

/**
 * Make the staged schema live: promote the candidate sources and the staged bundle, reassemble the city app and record
 * the publish. Requires a staged version whose G1 passed. Hidden tests are not re-run here; run `gate` afterwards.
 */
export function publishUpdate(root: string, id: string) {
  requestId.parse(id);
  const city = id.split("/")[0];
  if (!existsSync(repoPath(root, stagedPath(id)))) throw new Error("Nothing staged to publish / 公開待ちの更新がありません");
  const staged = requestTypeSchema.parse(readJson(root, stagedPath(id)));
  const live = requestTypeSchema.parse(readJson(root, `bundles/${id}.json`));
  const update = latestUpdate(root, id, staged.version);
  const g1 = update?.g1_citations;
  if (!g1 || !g1.checked || g1.verbatim !== g1.checked) {
    throw new Error("The staged version has no passing G1 record / 公開待ちのバージョンに G1 の合格記録がありません");
  }
  if (!existsSync(repoPath(root, "app/COMPONENTS.md"))) throw new Error("App contract missing: app/COMPONENTS.md / アプリの部品契約が未配置です");
  // Promote candidate sources into the live cache, then the schema, then regenerate the city app.
  const dir = candidateDir(id);
  if (existsSync(repoPath(root, `${dir}/source.json`))) {
    for (const name of readdirSync(repoPath(root, dir)).filter((n) => n !== "source.json")) {
      cpSync(repoPath(root, `${dir}/${name}`), repoPath(root, `sources/${id}/${name}`));
    }
    writeJson(root, `sources/${id}/source.json`, readJson(root, `${dir}/source.json`));
    rmSync(repoPath(root, dir), { recursive: true, force: true });
  }
  writeJson(root, `bundles/${id}.json`, staged);
  rmSync(repoPath(root, stagedPath(id)), { force: true });
  const assembled = assemble(root, city);
  saveGateReport(root, staged, g1);
  const at = new Date().toISOString();
  const record = { run: at, request_type: id, from_version: live.version, to_version: staged.version,
    effective_from: staged.effective_from, g1_citations: g1, schema_diff: update?.schema_diff ?? [],
    hidden_tests: "not run on this version; run gate to score it" };
  writeJson(root, `runs/${at.replaceAll(":", "-")}-publish-${id.replace("/", "-")}/publish.json`, record);
  return { ...record, pages: assembled.pages };
}

/** Procedures of a city that have a cached snapshot. */
export function cachedProcedures(root: string, city: string): string[] {
  try {
    return readdirSync(repoPath(root, `sources/${city}`), { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(repoPath(root, `sources/${city}/${d.name}/source.json`)))
      .map((d) => `${city}/${d.name}`);
  } catch {
    return [];
  }
}
