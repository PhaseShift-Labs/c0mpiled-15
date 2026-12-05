**English** | [日本語](README.ja.md)

# City Hall Factory engine

See [Factory evidence](EVIDENCE.md) for the factory/product boundary and reproducible failure → fix → retest examples.

From `factory/` on Node 22.18+:

```sh
npm ci
npm run factory -- discover shibuya juminhyo-copy https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html
npm run factory -- compile shibuya juminhyo-copy
npm run factory -- assemble shibuya
npm run factory -- gate shibuya juminhyo-copy --citations-only
```

- **Author private tests (kickoff only):** After discovery, run `npm run factory -- author-holdouts shibuya juminhyo-copy`. The dedicated author defaults to `claude-sonnet-5-5` (`FACTORY_HOLDOUT_MODEL` can override it). It sees only the official cache, verifies supporting quotes and coverage, and freezes eight English/Japanese cases without overwriting a prior suite. The compiler never receives them; keep the JSONL uncommitted and reuse it on retries. Humans can still supply a private suite manually, but approval is not required for this workflow. Quote checks do not independently prove the author interpreted the rule correctly.
- **Discover** saves an HTML snapshot (without scripts), linked blank forms, and SHA-256 provenance under `sources/`. Pass `--reference <official-pdf-url>` to include a guidance PDF or fee schedule as citeable evidence, not as a form. Blank `.xlsx` workbooks are cached, not filled. The first discovery for a city also reads its official home page: the city name in English and Japanese, its emblem, brand colors readable on white, and its primary language. These are saved to `bundles/<city>/theme.json`. A name the site states is marked `official`; if the site names the city in one language only, the other name is a model translation marked `translated`. A branding failure is reported, but the procedure sources are still cached.
- **Compile** reads only cached sources. Set `ANTHROPIC_API_KEY` in your environment or untracked `factory/.env`. It defaults to `claude-opus-5-5`; override with `FACTORY_COMPILER_MODEL` only if needed. G1 checks citation references and verbatim quotes with NFKC and whitespace normalization. A rejected bundle is not written. G1 verifies quote presence, not whether a quote supports the whole claim.
- **Assemble** requires `app/COMPONENTS.md`. It generates one procedure page, a registry and `city.json` (name, name source, primary language, emblem, colors, official site) under `app/generated/<city>/`, and copies the emblem to `app/public/generated/<city>/`. The app builds a standalone app for each city from these files (`FACTORY_CITY=<city>`). Assembly fails if the city has no discovered identity, so an app is never named after its slug. Rerun it after compiling a new bundle version.
- **Gate** without `--citations-only` runs the app's `tsc --noEmit` and Playwright. Run it **only in kickoff**, where private scenarios are available. Run `npx playwright install chromium` in `factory/` and start the local app with its resident-model credentials. The gate uses `http://127.0.0.1:3000` by default (`FACTORY_APP_URL` can change the loopback port). The report retains only scenario IDs, classes, failure summaries, and `rules_check`: whether the compiled rules alone produced the expected outcome for that case, which separates a wrong rule from a chat that did not apply a correct one.
- **Public journey**: with the generated Boston permit app running, use `npm run factory -- journey boston-short-form` to replay a fictional resident's clarification and scope correction in one browser session. It checks each decision, official link, and whether the checklist is offered. This public check never reads or scores private scenarios.
- **Runtime**: import `@c0mpiled/factory/runtime` or `factory/src/runtime.ts` from server code. A matching cited `out_of_scope` rule returns its findings before the document checklist. A permit cannot compile without a scope rule over required intake. `check` treats a document key as provided only when its fact is `true`. Set `FACTORY_PDF_FONT` to a local Noto Sans JP `.ttf` path for CJK PDF input. Flat PDF adapters are pinned to the verified form revisions and leave signatures for the resident.

Run `npm test` and `npm run typecheck` for local checks. `FACTORY_TEST_LIVE=1` plus `FACTORY_PDF_FONT` enables the public-source integration test with a fixture model response, not a live model call.
