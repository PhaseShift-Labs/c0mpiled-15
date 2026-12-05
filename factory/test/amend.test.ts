import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { amendSources } from "../src/amend.ts";
import { verifyCitations } from "../src/g1.ts";
import { cachedSources } from "../src/sources.ts";
import { readJson, writeFile, writeJson } from "../src/storage.ts";
import type { RequestType } from "../src/types.ts";

const id = "testville/move-in";

function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "amend-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const html = "<main><p>転入届は窓口で受け付けます</p></main>";
  writeFile(root, `sources/${id}/page.html`, html);
  const meta = { url: "https://www.city.example.lg.jp/move.html", fetched_at: "2026-12-05T00:00:00.000Z",
    sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });
  return root;
}

test("staff clarifications and official links become hashed, citable evidence; scans without text are refused", async (t) => {
  const root = setup(t);
  const note = "転入届は引っ越した日から14日以内に提出してください。土日は受け付けていません。";
  const added = await amendSources(root, id, { kind: "note", text: note });
  assert.deepEqual(added, { file: `sources/${id}/staff-1.txt`, provided_by: "city-staff" });
  const fetcher = (async () => new Response("<main><p>国民健康保険の加入は14日以内です</p><script>x()</script></main>")) as typeof fetch;
  assert.equal((await amendSources(root, id, { kind: "url", url: "https://www.city.example.lg.jp/kokuho.html" }, fetcher)).file,
    `sources/${id}/reference-1.html`);
  await assert.rejects(amendSources(root, id, { kind: "url", url: "https://example.com/x.html" }, fetcher), /official/);

  const sources = await cachedSources(root, id);
  assert.match(sources.get(`sources/${id}/staff-1.txt`)!, /14日以内に提出/);
  assert.doesNotMatch(sources.get(`sources/${id}/reference-1.html`)!, /x\(\)/);
  const manifest = readJson(root, `sources/${id}/source.json`) as { files: Record<string, { provided_by?: string; url: string }> };
  assert.equal(manifest.files["staff-1.txt"].provided_by, "city-staff");
  assert.match(manifest.files["staff-1.txt"].url, /^urn:city-staff:testville:move-in:1$/);
  assert.equal(manifest.files["reference-1.html"].provided_by, undefined);

  // A compiled fact quoting the staff clarification passes G1 like any other source.
  const bundle = { department: { cite: "c1" }, channels: [], intake: [], documents: [], rules: [], deadlines: [],
    citations: { c1: { source: `sources/${id}/staff-1.txt`, quote: "引っ越した日から14日以内に提出してください" } } } as unknown as RequestType;
  assert.deepEqual(verifyCitations(bundle, sources).errors, []);

  const blank = await PDFDocument.create();
  blank.addPage();
  // A blank scan goes to OCR and is refused for having no text (or OCR is unavailable off macOS).
  await assert.rejects(amendSources(root, id, { kind: "pdf", bytes: await blank.save() }), /No readable text|OCR needs/);
  await assert.rejects(amendSources(root, id, { kind: "note", text: "short" }), /10–2,000/);
});
