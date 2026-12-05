import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright";
import { amendSources } from "../src/amend.ts";
import { verifyCitations } from "../src/g1.ts";
import { cachedSources, normalizeQuote } from "../src/sources.ts";
import { readJson, writeFile, writeJson } from "../src/storage.ts";
import type { RequestType } from "../src/types.ts";

const id = "testville/move-in";
const notice = "転入届は引っ越した日から30日以内に提出してください。";

async function scanPng(): Promise<Buffer> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 160 } });
    await page.setContent(`<body style="margin:30px;font:28px 'Hiragino Sans',sans-serif;background:#fff">${notice}<br>Moving-in notice: within 30 days.</body>`);
    return await page.screenshot();
  } finally {
    await browser.close();
  }
}

test("a scanned notice (image or image-only PDF) is read with OCR and becomes citable staff evidence", {
  skip: process.env.FACTORY_TEST_OCR !== "1",
}, async (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "ocr-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const html = "<main><p>転入届は窓口で受け付けます</p></main>";
  writeFile(root, `sources/${id}/page.html`, html);
  const meta = { url: "https://www.city.example.lg.jp/move.html", fetched_at: "2026-12-05T00:00:00.000Z",
    sha256: createHash("sha256").update(html).digest("hex") };
  writeJson(root, `sources/${id}/source.json`, { ...meta, files: { "page.html": meta } });

  const png = await scanPng();
  const fromImage = await amendSources(root, id, { kind: "image", bytes: png, ext: "png" });
  assert.equal(fromImage.file, `sources/${id}/staff-1.txt`);

  // The same notice as an image-only PDF: no text layer, so it must go through OCR too.
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(png);
  doc.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0 });
  const fromPdf = await amendSources(root, id, { kind: "pdf", bytes: await doc.save() });
  assert.equal(fromPdf.file, `sources/${id}/staff-2.txt`);

  const manifest = readJson(root, `sources/${id}/source.json`) as { files: Record<string, Record<string, string>> };
  assert.deepEqual([manifest.files["staff-1.txt"].ocr, manifest.files["staff-1.txt"].from, manifest.files["staff-1.txt"].provided_by],
    ["apple-vision", "staff-1.png", "city-staff"]);
  assert.equal(manifest.files["staff-2.txt"].from, "staff-2.pdf");
  assert.ok(existsSync(join(root, `sources/${id}/staff-1.png`)) && existsSync(join(root, `sources/${id}/staff-2.pdf`)), "originals kept");
  assert.equal(manifest.files["staff-1.png"], undefined, "the original scan is not itself an extracted source");

  const sources = await cachedSources(root, id);
  for (const file of ["staff-1.txt", "staff-2.txt"]) {
    const text = normalizeQuote(sources.get(`sources/${id}/${file}`)!);
    assert.match(text, /30日以内/, `${file}: ${text}`);
  }
  const ocrText = readFileSync(join(root, `sources/${id}/staff-1.txt`), "utf8");
  console.log(`OCR (staff-1.txt): ${JSON.stringify(ocrText)}`);
  const bundle = { department: { cite: "c1" }, channels: [], intake: [], documents: [], rules: [], deadlines: [],
    citations: { c1: { source: `sources/${id}/staff-1.txt`, quote: "引っ越した日から30日以内に提出してください" } } } as unknown as RequestType;
  assert.deepEqual(verifyCitations(bundle, sources).errors, [], "a compiled fact can quote the OCR text and pass G1");
});
