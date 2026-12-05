import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { ocrFile } from "./ocr.ts";
import { download, fileSchema, manifestSchema, officialUrl, safeSnapshot } from "./sources.ts";
import { readJson, sha256, writeFile, writeJson } from "./storage.ts";
import { requestId } from "./types.ts";

/** What a city staff member can give the factory when a check shows the sources aren't enough. */
export type Amendment =
  | { kind: "url"; url: string }
  | { kind: "note"; text: string }
  | { kind: "pdf"; bytes: Uint8Array }
  | { kind: "image"; bytes: Uint8Array; ext: "png" | "jpg" | "jpeg" };

/** OCR bytes in a private temp file; the scan itself is never sent anywhere. */
async function ocrBytes(bytes: Uint8Array, ext: string) {
  const dir = mkdtempSync(join(tmpdir(), "factory-ocr-"));
  try {
    const path = join(dir, `scan.${ext}`);
    writeFileSync(path, bytes);
    return await ocrFile(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    return (await extractText(pdf, { mergePages: true })).text.trim();
  } finally {
    await pdf.cleanup();
  }
}

/**
 * Add evidence to a procedure's cached sources. An official link is fetched and fingerprinted like discovery;
 * an upload or a written clarification is stored as staff-provided evidence. The next compile can cite it, and G1
 * checks those quotes like any other. Nothing here edits the compiled schema directly.
 */
export async function amendSources(root: string, id: string, input: Amendment, fetcher: typeof fetch = fetch) {
  const dir = `sources/${requestId.parse(id)}`;
  const manifest = manifestSchema.parse(readJson(root, `${dir}/source.json`));
  const next = (prefix: string) => {
    let n = 1;
    while (Object.keys(manifest.files).some((name) => name.startsWith(`${prefix}-${n}.`))) n++;
    return n;
  };
  const at = new Date().toISOString();
  let name: string;
  let bytes: Uint8Array;
  let meta: typeof fileSchema._output;
  if (input.kind === "url") {
    const fetched = await download(officialUrl(input.url), fetcher);
    const isPdf = fetched.bytes.subarray(0, 5).toString() === "%PDF-";
    if (isPdf && !(await pdfText(fetched.bytes))) throw new Error("That PDF has no text layer / テキストのない PDF です");
    name = `reference-${next("reference")}.${isPdf ? "pdf" : "html"}`;
    bytes = isPdf ? fetched.bytes : Buffer.from(safeSnapshot(fetched.bytes.toString("utf8")));
    meta = { url: fetched.url.href, fetched_at: at, sha256: sha256(bytes) };
  } else if (input.kind === "note") {
    const text = input.text.normalize("NFC").trim();
    if (text.length < 10 || text.length > 2000) throw new Error("Write 10–2,000 characters / 10〜2,000文字で入力してください");
    const n = next("staff");
    name = `staff-${n}.txt`;
    bytes = Buffer.from(text);
    meta = { url: `urn:city-staff:${id.replace("/", ":")}:${n}`, fetched_at: at, sha256: sha256(bytes), provided_by: "city-staff" };
  } else {
    const ext = input.kind === "pdf" ? "pdf" : input.ext === "jpeg" ? "jpg" : input.ext;
    const magic = Buffer.from(input.bytes.subarray(0, 8));
    const valid = input.kind === "pdf" ? magic.subarray(0, 5).toString() === "%PDF-"
      : ext === "png" ? magic.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : magic[0] === 0xff && magic[1] === 0xd8;
    if (input.bytes.length > 10 * 1024 * 1024 || !valid) {
      throw new Error("Upload a PDF, PNG or JPEG up to 10 MB / 10 MB までの PDF・PNG・JPEG をアップロードしてください");
    }
    const n = next("staff");
    const urn = `urn:city-staff:${id.replace("/", ":")}:${n}`;
    if (input.kind === "pdf" && await pdfText(input.bytes)) {
      name = `staff-${n}.pdf`;
      bytes = input.bytes;
      meta = { url: urn, fetched_at: at, sha256: sha256(bytes), provided_by: "city-staff" };
    } else {
      // A scan or photo: read it with OCR, keep the original next to the cache, and cite the OCR text.
      const original = `staff-${n}.${ext}`;
      const { text } = await ocrBytes(input.bytes, ext);
      if (text.replace(/\s/g, "").length < 4) throw new Error("No readable text found in the scan / スキャンから文字を読み取れません");
      writeFile(root, `${dir}/${original}`, input.bytes);
      name = `staff-${n}.txt`;
      bytes = Buffer.from(text);
      meta = { url: urn, fetched_at: at, sha256: sha256(bytes), provided_by: "city-staff", ocr: "apple-vision", from: original };
    }
  }
  writeFile(root, `${dir}/${name}`, bytes);
  writeJson(root, `${dir}/source.json`, { ...manifest, files: { ...manifest.files, [name]: meta } });
  return { file: `${dir}/${name}`, provided_by: meta.provided_by ?? "official" };
}
