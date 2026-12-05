import assert from "node:assert/strict";
import test from "node:test";
import { resolveCity } from "../src/resolve.ts";
import { isGovernmentHost, officialUrl } from "../src/sources.ts";

function site(pages: Record<string, string>) {
  return (async (input: string | URL) => {
    const href = String(input);
    if (!(href in pages)) throw new Error(`offline: ${href}`);
    const response = new Response(pages[href]);
    Object.defineProperty(response, "url", { value: href });
    return response;
  }) as typeof fetch;
}

test("a city name resolves to every place it could mean; government domains are official, others need confirmation", async () => {
  const model = { generate: async (prompt: string) => {
    assert.match(prompt, /"London"/);
    return JSON.stringify({ candidates: [
      { name_en: "London", region: "England", country: "United Kingdom", home: "https://www.london.gov.uk/" },
      { name_en: "London", region: "Ontario", country: "Canada", home: "https://london.ca/" },
      { name_en: "London", region: "Kentucky", country: "United States", home: "https://www.made-up-london.example/" },
    ] });
  } };
  const fetcher = site({
    "https://www.london.gov.uk/": `<title>London City Hall</title><main><a href="/moving">Moving to London</a></main>`,
    "https://london.ca/": `<title>City of London</title><main>Residents</main>`,
  });
  const found = await resolveCity("London", model, fetcher);
  assert.deepEqual(found.map((c) => [c.label, c.official]), [
    ["London, England, United Kingdom", "government-domain"],
    ["London, Ontario, Canada", "needs-confirmation"],
  ], "an unreachable suggestion is dropped, never trusted");
  assert.deepEqual(found[0].guides.map((g) => g.title), ["Moving to London"]);
  assert.deepEqual(found[1].guides, [], "no guides until a person confirms the site");
});

test("a suggested page that doesn't name the place is rejected", async () => {
  const model = { generate: async () => JSON.stringify({ candidates: [
    { name_en: "Sendai", name_local: "仙台市", country: "Japan", home: "https://www.city.sendai.jp/" },
  ] }) };
  assert.deepEqual(await resolveCity("仙台", model, site({ "https://www.city.sendai.jp/": "<title>Other town</title>" })), []);
  const ok = await resolveCity("仙台", model, site({ "https://www.city.sendai.jp/": "<title>仙台市</title>" }));
  assert.equal(ok[0].slug, "sendai");
});

test("government domains worldwide are official; lookalikes are not", () => {
  for (const host of ["www.london.gov.uk", "www.service-public.gouv.fr", "www.canada.gc.ca", "www.city.sendai.jp", "nyc.gov",
    "wellington.govt.nz", "www.cityofsydney.nsw.gov.au", "www.seoul.go.kr", "www.comune.milano.mi.it", "www.city.shibuya.tokyo.jp",
    "www.digital.go.jp", "www.city.yokohama.lg.jp"]) {
    assert.ok(isGovernmentHost(host), host);
  }
  for (const host of ["london.ca", "toronto.ca", "berlin.de", "gov.uk.example.com", "www.gouvernement.fr", "london.org",
    "shop.go.it", "go.com", "www.mycity.sendai.jp", "comune.milano.it.example.com"]) {
    assert.equal(isGovernmentHost(host), false, host);
  }
  assert.throws(() => officialUrl("https://london.ca/"), /official/);
});
