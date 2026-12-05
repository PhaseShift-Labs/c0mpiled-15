**English** | [日本語](README.ja.md)

# CityAgent Factory

**A software factory that turns a city's official website into a resident AI app, and keeps it up to date.**
Built at SanFransokyo #3 (c0mpiled-15) for YC's Request for Startups: **AI for Local Governments**.

![Onboarding Shibuya: the factory found the official site, read 40 pages and listed 30 procedures; staff picked 3](docs/images/shibuya-pick.png)

## What it does

A city worker types the name of their city. The factory:

1. **Finds the official site.** It accepts only government domains, reads the site, and lists the resident procedures it found (moving in, birth certificates, marriage licences…). Staff choose which ones to build.
2. **Compiles each procedure into a typed schema.** Steps, eligibility, documents, fees and deadlines. Every rule carries a verbatim quote from the official page.
3. **Checks every citation.** Each quote is matched against its source page, and a procedure whose quotes don't match is not built.
4. **Writes its own tests** from the schema: resident questions with the expected answer and the quote that supports it.
5. **Assembles the city's app** and runs it in a real browser against those tests. Each failure gets a typed reason, and an LLM judge gives an advisory second opinion.
6. **Repairs itself.** When a step fails, a fixer retries with a corrective hint or skips that one procedure with a reason, so the rest of the app still ships. Fixes that worked are saved as lessons for later runs. Staff can add input at any time, but the factory never waits for it.
7. **Maintains the app.** Staff add an official link or a clarification to a procedure and only that procedure is rebuilt. The factory also checks the official site for updates.

The **factory console** shows each city's build as a live map, with an activity log, the tests and their results, a preview of the app, and a publish step. It ships in English and Japanese.

The **resident app** shows each city's procedures by life event ("Moving in"). It turns a date into deadlines, each quoted from the city's own site, for example Shibuya's 「渋谷区に住みはじめた日から14日以内」 (within 14 days of starting to live in Shibuya).

## Screenshots

| | |
|---|---|
| ![San Francisco onboarding](docs/images/sf-onboarding.png) | ![Shibuya build map](docs/images/shibuya-map.png) |
| **A second city, same factory.** Each city starts with a welcome card (Wikipedia, credited). | **The build as a live map:** procedure → citations checked → app assembled. |
| ![San Francisco tests](docs/images/sf-tests.png) | ![Shibuya resident app deadline](docs/images/app-deadline.png) |
| **Tests the factory wrote:** resident question, expected answer, the official quote, the app's answer and the judge's verdict. | **The resident app:** a move-in date becomes deadlines, each quoted from city.shibuya.tokyo.jp. |
| ![Shibuya resident app in Japanese](docs/images/app-ja.png) | ![Maintain panel](docs/images/maintain.png) |
| **Bilingual:** the same app in Japanese, organised by life event. | **Maintain:** check the official site for updates, add a link or clarification, see resident reports. |

## Demo

- **Shibuya (Tokyo):** discovered and built from city.shibuya.tokyo.jp. The resident app is in English and Japanese.
- **San Francisco:** sf.gov blocks automated reading, so the official pages were saved in a normal browser and ingested (`factory ingest`). All 34 quotes matched, but only 5 of 16 tests passed, so the console shows this app as not ready to publish.
- 90-second video: see the submission.

## How it's built

TypeScript end to end.

- `factory/` is the engine and console: Node, zod, cheerio, unpdf, and Playwright for the browser gate. The console uses React and React Flow and borrows its visual style from [Floorplan](https://github.com/haydenschmitty/floorplan) (MIT).
- `app/` is the resident app (Next.js), assembled per city into `app/generated/<city>/`.
- Models are Claude (Opus or Sonnet) behind a single model interface, so local and cloud models are interchangeable.

```bash
cd factory && npm install
npm run factory -- console                 # factory console on :3300
npm run factory -- build <city> <procedure-ids…> [--fast]
npm run factory -- ingest <city> <proc> <official-url> <saved.html>   # for sites that block automated reading
npm test
```

You need `ANTHROPIC_API_KEY` in your environment or in a local `.env`. Never commit it.

## Repo layout

```
factory/           the software factory: discover → compile → cite-check → tests → assemble → gate → repair
factory/console/   the factory console (onboarding: city → procedures → build & test → publish, then maintain)
app/               the resident app the factory assembles for each city
bundles/           per-city schemas and official-source snapshots produced by the factory
docs/              spec, decision log, playbook, submission notes (each with a Japanese twin)
```
