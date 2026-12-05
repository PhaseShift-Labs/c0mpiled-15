import type { Page } from "playwright";

export function localAppUrl(): URL {
  const url = new URL(process.env.FACTORY_APP_URL || "http://127.0.0.1:3000");
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("FACTORY_APP_URL must point to a local app / FACTORY_APP_URL はローカルアプリを指定してください");
  }
  return url;
}

export async function openResidentChat(page: Page, site: URL, city: string, lang: "en" | "ja") {
  const response = await page.goto(new URL(`/${city}?lang=${lang}`, site).href, { timeout: 20_000 });
  if (!response?.ok() || new URL(page.url()).origin !== site.origin) {
    throw new Error("Resident chat did not load on the local app / ローカルの住民チャットを開けません");
  }
}

export async function askResidentChat(page: Page, input: string) {
  const answers = page.getByTestId("resident-chat-answer");
  // On later turns, wait for a new answer rather than re-reading the previous one.
  const index = await answers.count();
  await page.getByTestId("resident-chat-input").fill(input, { timeout: 10_000 });
  await page.getByTestId("resident-chat-send").click({ timeout: 10_000 });
  const answer = answers.nth(index);
  await answer.waitFor({ timeout: 90_000 });
  return answer;
}
