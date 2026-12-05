import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { runPublicJourney } from "../src/journey.ts";
import { repoRoot } from "../src/storage.ts";

function fixture(staleScope: boolean) {
  return `<!doctype html>
    <form>
      <textarea data-testid="resident-chat-input"></textarea>
      <button data-testid="resident-chat-send">Send</button>
    </form>
    <main></main>
    <script>
      let count = 0;
      const button = document.querySelector("button");
      document.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
        const turn = ++count;
        button.disabled = true;
        setTimeout(() => {
          const inScope = turn < 3 || ${staleScope};
          const outcome = inScope ? "needs_documents" : "out_of_scope";
          const checklist = inScope ? '<a href="/boston/short-form-building-permit?lang=en">Checklist</a>' : '';
          const text = ["Need the waiver and affidavit.", "Need the waiver.", "Scope changed."][turn - 1];
          document.querySelector("main").insertAdjacentHTML("beforeend",
            '<article data-testid="resident-chat-answer" data-outcome="' + outcome + '">' + text +
            '<p data-testid="resident-chat-citation"><a href="https://www.boston.gov/permitting/permits/short-form-permit">Official source</a></p>' +
            checklist + "</article>");
          button.disabled = false;
        }, 100);
      };
    </script>`;
}

test("the public journey checks the new answer each turn and fails if eligibility stays stale", {
  skip: process.env.FACTORY_TEST_BROWSER !== "1",
}, async () => {
  let staleScope = false;
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(fixture(staleScope));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const local = new URL(`http://127.0.0.1:${addr.port}`);
    assert.equal(await runPublicJourney(repoRoot, "boston-short-form", local), true);
    staleScope = true;
    assert.equal(await runPublicJourney(repoRoot, "boston-short-form", local), false);
  } finally {
    server.close();
  }
});
