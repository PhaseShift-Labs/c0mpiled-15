import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { askResidentChat, localAppUrl, openResidentChat } from "./browser-chat.ts";
import { saveGateReport } from "./compile.ts";
import { verifyCitations } from "./g1.ts";
import { createRuntime } from "./runtime.ts";
import { cachedSources, normalizeQuote } from "./sources.ts";
import { repoPath } from "./storage.ts";
import { judgeCases } from "./judge.ts";
import { anthropicJudge } from "./model.ts";
import { holdoutSchema, visibleCaseSchema } from "./types.ts";
import type { FailureKind, GateReport, Holdout, RequestType, VisibleCase } from "./types.ts";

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

type HoldoutResultsWithCases = HoldoutResults & { cases?: VisibleCase[] };

/**
 * Run each case in a browser. `record` is for the VISIBLE set only: it keeps the full transcript (question, answer,
 * citations, checks) so people can inspect it. Hidden cases are never recorded beyond their aggregate fields.
 */
async function browserGate(bundle: RequestType, cases: Holdout[], record = false): Promise<HoldoutResultsWithCases> {
  const site = localAppUrl();
  const browser = await chromium.launch();
  const failed: HoldoutResults["failed"] = [];
  const recorded: VisibleCase[] = [];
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
      let kind: FailureKind | undefined;
      const fail = (k: FailureKind, r: string) => { if (!reason) { kind = k; reason = r; } };
      let rulesCheck: "matched" | "mismatched" | "not_run" = "not_run";
      let observed: string | undefined;
      let answerText = "";
      let citations: VisibleCase["citations"] = [];
      const checks = { outcome: false, wording: false, citation: false };
      try {
        await openResidentChat(page, site, city, scenario.lang);
        if (scenario.class !== "out_of_scope" && Object.keys(scenario.facts).length) {
          const result = await page.request.post(new URL("/api/application", site).href, {
            data: { action: "check", id: bundle.id, facts: scenario.facts }, timeout: 10_000,
          });
          rulesCheck = result.ok() && (await result.json()).outcome === scenario.expect.outcome ? "matched" : "mismatched";
          if (rulesCheck === "mismatched") fail("rule_wrong_decision", "Unexpected application check result / 申請チェックが期待値と不一致");
        }
        const answer = await askResidentChat(page, scenario.input);
        answerText = normalizeQuote(await answer.innerText());
        const text = answerText.toLowerCase();
        const shown = await answer.getAttribute("data-outcome");
        observed = shown ?? "none";
        const citationEls = answer.getByTestId("resident-chat-citation");
        if (record) {
          citations = (await citationEls.evaluateAll((els) => els.slice(0, 10).map((el) => {
            const link = el.querySelector("a");
            const quote = el.querySelector("q, blockquote")?.textContent ?? undefined;
            return { href: link?.getAttribute("href") ?? undefined, quote: quote?.trim() || undefined,
              label: (link?.textContent ?? el.textContent ?? "").trim() };
          }))).map((c) => ({ href: c.href?.slice(0, 500), quote: c.quote?.slice(0, 500), label: c.label.slice(0, 200) }));
        }
        // An information question has no application to decide. The app labels a cited, in-scope answer
        // "guidance"; for a chat-only case that is the "valid" outcome (required terms and citation still apply).
        const outcome = shown === "guidance" && rulesCheck === "not_run" ? "valid" : shown;
        checks.outcome = !!outcome && outcome === scenario.expect.outcome;
        checks.wording = scenario.expect.must_mention.every((word) => text.includes(normalizeQuote(word).toLowerCase()));
        checks.citation = !scenario.expect.must_cite || (await citationEls.count()) > 0;
        if (!outcome) fail("app_unreachable", "Resident outcome unavailable / 住民向け回答の判定なし");
        else if (!checks.outcome) fail("app_wrong_decision", "Unexpected resident outcome / 判定が期待値と不一致");
        else if (!checks.wording) fail("app_missing_wording", "Required wording missing / 必須の記述なし");
        else if (!checks.citation) fail("app_missing_citation", "Citation missing from answer / 回答に引用なし");
      } catch {
        // Playwright errors can include hidden input. Store only a safe reason.
        fail("app_unreachable", "Resident interaction did not complete / 住民向け操作が未完了");
      } finally {
        await page.close();
      }
      if (reason) failed.push({ id: scenario.id, class: scenario.class, reason, rules_check: rulesCheck, kind,
        ...(observed && /^[a-z_]{1,40}$/.test(observed) ? { observed } : {}) });
      if (record) {
        recorded.push(visibleCaseSchema.parse({
          id: scenario.id.slice(0, 80), lang: scenario.lang, input: scenario.input.slice(0, 2000),
          expected: { outcome: scenario.expect.outcome, must_mention: scenario.expect.must_mention.slice(0, 10).map((w) => w.slice(0, 200)),
            must_cite: scenario.expect.must_cite },
          ...(observed && /^[a-z_]{1,40}$/.test(observed) ? { observed } : {}),
          answer: answerText.slice(0, 1500), citations, checks, pass: !reason, ...(kind ? { kind } : {}),
        }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(Number(process.env.FACTORY_GATE_CONCURRENCY || 3), queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await runCase(next);
    }));
    // Report failures in suite order, whatever order they finished in.
    const order = (id: string) => cases.findIndex((c) => c.id === id);
    failed.sort((a, b) => order(a.id) - order(b.id));
    recorded.sort((a, b) => order(a.id) - order(b.id));
  } finally {
    await browser.close();
  }
  return { total: cases.length, passed: cases.length - failed.length, failed, ...(record ? { cases: recorded } : {}) };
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
      const result = await browserGate(bundle, readScenarios(root, id, `tests/${id}.jsonl`), true);
      // The judge only gives an opinion on visible answers; it never changes the score.
      const cases = result.cases && process.env.ANTHROPIC_API_KEY ? await judgeCases(result.cases, anthropicJudge()) : result.cases;
      visible = { total: result.total, passed: result.passed,
        failed: result.failed.map(({ id, class: c, reason, observed, kind }) => ({ id, class: c, reason, ...(observed ? { observed } : {}), ...(kind ? { kind } : {}) })),
        ...(cases ? { cases } : {}) };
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
