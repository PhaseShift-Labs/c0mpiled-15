import { chromium } from "playwright";
import { z } from "zod";
import { askResidentChat, localAppUrl, openResidentChat } from "./browser-chat.ts";
import { normalizeQuote } from "./sources.ts";
import { readJson } from "./storage.ts";
import { decisionOutcomeSchema, requestId, slug } from "./types.ts";

const journeySchema = z.object({
  procedure: requestId,
  lang: z.enum(["en", "ja"]),
  turns: z.array(z.object({
    label: z.string().min(1),
    input: z.string().min(1),
    expect: z.object({
      outcome: decisionOutcomeSchema,
      official_url: z.url(),
      must_mention: z.array(z.string().trim().min(1)),
      offer_checklist: z.boolean(),
    }),
  })).min(2).max(6),
});

export async function runPublicJourney(root: string, name: string, site = localAppUrl()): Promise<boolean> {
  const { procedure, lang, turns } = journeySchema.parse(readJson(root, `factory/journeys/${slug.parse(name)}.json`));
  const browser = await chromium.launch();
  let passed = 0;
  try {
    const page = await browser.newPage();
    await openResidentChat(page, site, procedure.split("/")[0], lang);
    for (const [i, turn] of turns.entries()) {
      const answer = await askResidentChat(page, turn.input);
      const outcome = await answer.getAttribute("data-outcome");
      const links = await answer.getByTestId("resident-chat-citation").getByRole("link")
        .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute("href")));
      const allLinks = await answer.getByRole("link").evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
      // The app shows the procedure checklist as an option card outside the chat bubble.
      const optionCards = await page.locator("[data-testid=resident-procedure-option]").count();
      const hasChecklist = optionCards > 0 || allLinks.some((href) => {
        const url = new URL(href);
        return url.origin === site.origin && url.pathname === `/${procedure}`;
      });
      const body = normalizeQuote(await answer.innerText()).toLowerCase();
      const checks = [
        outcome === turn.expect.outcome ? null : `outcome: ${outcome ?? "none"}, expected ${turn.expect.outcome}`,
        links.includes(turn.expect.official_url) ? null : "expected official citation not shown",
        turn.expect.must_mention.every((term) => body.includes(normalizeQuote(term).toLowerCase())) ? null : "required wording missing",
        hasChecklist === turn.expect.offer_checklist ? null : "procedure checklist action disagrees with eligibility",
      ].filter(Boolean);
      if (!checks.length) passed++;
      console.log(`${i + 1}. ${turn.label}: ${checks.length ? `FAIL (${checks.join("; ")})` : "PASS"}`);
    }
  } finally {
    await browser.close();
  }
  console.log(`Public journey / 公開シナリオ: ${passed}/${turns.length} checkpoints (not G2 / 非公開ゲートとは別)`);
  return passed === turns.length;
}
