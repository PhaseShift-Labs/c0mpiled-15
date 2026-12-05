import { extractText, getDocumentProxy } from "unpdf";
import { download, fileSchema, manifestSchema, officialUrl, safeSnapshot } from "./sources.ts";
import { readJson, sha256, writeFile, writeJson } from "./storage.ts";
import { requestId } from "./types.ts";

/** What a city staff member can give the factory when a check shows the sources aren't enough. */
export type Amendment =
  | { kind: "url"; url: string }
  | { kind: "note"; text: string }
  | { kind: "pdf"; bytes: Uint8Array };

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
    if (input.bytes.length > 10 * 1024 * 1024 || Buffer.from(input.bytes.subarray(0, 5)).toString() !== "%PDF-") {
      throw new Error("Upload a PDF up to 10 MB / 10 MB までの PDF をアップロードしてください");
    }
    // Scanned images need OCR, which the factory doesn't do yet; say so rather than store unreadable evidence.
    if (!(await pdfText(input.bytes))) throw new Error("This PDF is a scan without text; OCR isn't supported yet / 文字情報のないスキャン PDF です（OCR は未対応）");
    const n = next("staff");
    name = `staff-${n}.pdf`;
    bytes = input.bytes;
    meta = { url: `urn:city-staff:${id.replace("/", ":")}:${n}`, fetched_at: at, sha256: sha256(bytes), provided_by: "city-staff" };
  }
  writeFile(root, `${dir}/${name}`, bytes);
  writeJson(root, `${dir}/source.json`, { ...manifest, files: { ...manifest.files, [name]: meta } });
  return { file: `${dir}/${name}`, provided_by: meta.provided_by ?? "official" };
}
