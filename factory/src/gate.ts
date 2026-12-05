import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { askResidentChat, localAppUrl, openResidentChat } from "./browser-chat.ts";
import { saveGateReport } from "./compile.ts";
import { verifyCitations } from "./g1.ts";
import { createRuntime } from "./runtime.ts";
import { cachedSources, normalizeQuote } from "./sources.ts";
import { repoPath } from "./storage.ts";
import { holdoutSchema } from "./types.ts";
import type { GateReport, Holdout, RequestType } from "./types.ts";

function typecheckApp(root: string): boolean {
  // The app's pretypecheck rebuilds registry imports before tsc validates them.
  const { status, error } = spawnSync("npm", ["run", "typecheck"], {
    cwd: repoPath(root, "app"), stdio: "inherit", shell: process.platform === "win32",
  });
  if (error) throw error;
  return status === 0;
}

function readScenarios(root: string, id: string, path = `holdouts/${id}.jsonl`): Holdout[] {
  let lines;
  try {
    lines = readFileSync(repoPath(root, path), "utf8")
      .split(/\r?\n/).filter((line) => line.trim());
  } catch {
    throw new Error(`Holdouts unavailable; run G2 in kickoff / ホールドアウト未配置。kickoff で実行: ${id}`);
  }
  const cases = lines.map((line, index) => {
    try {
      return holdoutSchema.parse(JSON.parse(line));
    } catch {
      throw new Error(`Invalid holdout record / 無効なホールドアウト: ${index + 1}`);
    }
  });
  if (!cases.length || new Set(cases.map(({ id }) => id)).size !== cases.length) {
    throw new Error("Holdouts are empty or have duplicate IDs / ホールドアウトが空か ID が重複しています");
  }
  return cases;
}

type HoldoutResults = NonNullable<GateReport["g2_holdouts"]>;

async function browserGate(bundle: RequestType, cases: Holdout[]): Promise<HoldoutResults> {
  const site = localAppUrl();
  const browser = await chromium.launch();
  const failed: HoldoutResults["failed"] = [];
  try {
    const smoke = await browser.newPage();
    try {
      for (const lang of ["en", "ja"] as const) {
        const response = await smoke.goto(new URL(`/${bundle.id}?lang=${lang}`, site).href, { timeout: 20_000 });
        if (!response?.ok()) throw new Error("Procedure page did not load / 手続きページの読み込みに失敗");
        await smoke.getByRole("heading", { level: 1, name: bundle.title[lang], exact: true }).waitFor({ timeout: 10_000 });
        await smoke.getByTestId("application-check").waitFor({ timeout: 10_000 });
      }
    } catch {
      throw new Error("Generated procedure page failed its EN/JA smoke check / 生成ページの EN/JA 表示確認に失敗");
    } finally {
      await smoke.close();
    }

    const city = bundle.id.split("/")[0];
    // Each case runs in its own page and context-free chat, so three at a time is safe and ~3x faster.
    const queue = [...cases];
    const runCase = async (scenario: Holdout) => {
      const page = await browser.newPage();
      let reason: string | undefined;
      let rulesCheck: "matched" | "mismatched" | "not_run" = "not_run";
      let observed: string | undefined;
      try {
        await openResidentChat(page, site, city, scenario.lang);
        if (scenario.class !== "out_of_scope" && Object.keys(scenario.facts).length) {
          const result = await page.request.post(new URL("/api/application", site).href, {
            data: { action: "check", id: bundle.id, facts: scenario.facts }, timeout: 10_000,
          });
          rulesCheck = result.ok() && (await result.json()).outcome === scenario.expect.outcome ? "matched" : "mismatched";
          if (rulesCheck === "mismatched") reason = "Unexpected application check result / 申請チェックが期待値と不一致";
        }
        const answer = await askResidentChat(page, scenario.input);
        const text = normalizeQuote(await answer.innerText()).toLowerCase();
        const shown = await answer.getAttribute("data-outcome");
        observed = shown ?? "none";
        // An information question has no application to decide. The app labels a cited, in-scope answer
        // "guidance"; for a chat-only case that is the "valid" outcome (required terms and citation still apply).
        const outcome = shown === "guidance" && rulesCheck === "not_run" ? "valid" : shown;
        if (!outcome) reason ??= "Resident outcome unavailable / 住民向け回答の判定なし";
        else if (outcome !== scenario.expect.outcome) reason ??= "Unexpected resident outcome / 判定が期待値と不一致";
        else if (!scenario.expect.must_mention.every((word) => text.includes(normalizeQuote(word).toLowerCase()))) {
          reason ??= "Required wording missing / 必須の記述なし";
        } else if (scenario.expect.must_cite && !(await answer.getByTestId("resident-chat-citation").count())) {
          reason ??= "Citation missing from answer / 回答に引用なし";
        }
      } catch {
        // Playwright errors can include hidden input. Store only a safe reason.
        reason ??= "Resident interaction did not complete / 住民向け操作が未完了";
      } finally {
        await page.close();
      }
      if (reason) failed.push({ id: scenario.id, class: scenario.class, reason, rules_check: rulesCheck,
        ...(observed && /^[a-z_]{1,40}$/.test(observed) ? { observed } : {}) });
    };
    await Promise.all(Array.from({ length: Math.min(Number(process.env.FACTORY_GATE_CONCURRENCY || 3), queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await runCase(next);
    }));
    // Report failures in suite order, whatever order they finished in.
    failed.sort((a, b) => cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id));
  } finally {
    await browser.close();
  }
  return { total: cases.length, passed: cases.length - failed.length, failed };
}

export async function gate(root: string, id: string, citationsOnly: boolean): Promise<boolean> {
  const bundle = createRuntime(root).getRequestType(id);
  const { checked, verbatim, errors } = verifyCitations(bundle, await cachedSources(root, id));
  const g1 = { checked, verbatim };
  console.log(`G1: ${verbatim}/${checked} verified / 引用を確認`);
  let g2: HoldoutResults | undefined;
  let visible: GateReport["g2_visible"];
  try {
    if (errors.length) {
      errors.forEach((error) => console.error(error));
      return false;
    }
    if (citationsOnly) return true;
    if (!typecheckApp(root)) {
      console.error("App typecheck failed / アプリの型チェック失敗");
      return false;
    }
    // The visible test set, if the factory wrote one, is scored the same way and reported in full.
    if (existsSync(repoPath(root, `tests/${id}.jsonl`))) {
      const result = await browserGate(bundle, readScenarios(root, id, `tests/${id}.jsonl`));
      visible = { total: result.total, passed: result.passed,
        failed: result.failed.map(({ id, class: kind, reason, observed }) => ({ id, class: kind, reason, ...(observed ? { observed } : {}) })) };
      console.log(`Visible tests / 公開テスト: ${visible.passed}/${visible.total} passed`);
    }
    g2 = await browserGate(bundle, readScenarios(root, id));
    console.log(`G2 Playwright: ${g2.passed}/${g2.total} passed / シナリオ合格`);
    if (g2.failed.length) {
      const count = (value: string) => g2!.failed.filter((f) => f.rules_check === value).length;
      console.log(`G2 failures by layer / 失敗の層: compiled rules matched but chat differed ${count("matched")}, ` +
        `compiled rules mismatched ${count("mismatched")}, chat-only case ${count("not_run")}`);
      const shownBy = new Map<string, number>();
      for (const f of g2.failed) {
        const key = `${f.class} → ${f.observed ?? "no answer"}`;
        shownBy.set(key, (shownBy.get(key) ?? 0) + 1);
      }
      console.log(`G2 failures, expected class → app outcome / 期待分類 → アプリの判定: ${[...shownBy].map(([k, n]) => `${k} ×${n}`).join(", ")}`);
    }
    return !g2.failed.length;
  } finally {
    // Preserve the G1 result even if the app is missing or unable to run.
    saveGateReport(root, bundle, g1, g2, visible);
  }
}
