import { readFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFTextField, StandardFonts } from "pdf-lib";
import type { Facts, RequestType } from "./types.ts";
import { repoPath, sha256 } from "./storage.ts";

type FlatField = { x: number; y: number; width: number };
// Never draw on a newer edition without first checking its layout. In particular the
// claimant name boxes below are not signature boxes. Sensitive numbers stay blank.
const flatForms = new Map<string, Map<string, FlatField>>([
  // Shibuya residence certificate copy: section 1, subject information.
  ["0a5590a5fb6caa0c88c9d1b5792705e9928d2a6eefd02b7038659027c9e5fbb0", new Map([
    ["住所", { x: 133, y: 711, width: 420 }],
    ["氏名", { x: 91, y: 644, width: 236 }],
    ["電話番号", { x: 410, y: 633, width: 139 }],
  ])],
  // Shibuya child allowance initial claim, applicant panel (top left).
  ["c26ae12b69556ac7d835fdd756197062f469f67cd8cb067304e3b834a1be772e", new Map([
    ["請求者氏名", { x: 159, y: 480, width: 181 }],
    ["請求者住所", { x: 183, y: 461, width: 248 }],
  ])],
  // Shinjuku child allowance initial claim, applicant panel (top left).
  ["71c6820726c5d18800d2e38ca06ee945180d312e7d337b257503382fe46162d7", new Map([
    ["請求者氏名", { x: 132, y: 475, width: 152 }],
    ["請求者住所", { x: 157, y: 453, width: 336 }],
  ])],
]);

export function flatFormLabels(hash: string): string[] {
  return [...flatForms.get(hash)?.keys() ?? []];
}

export async function fillableFields(root: string, path: string): Promise<string[]> {
  const bytes = readFileSync(repoPath(root, path));
  const pdf = await PDFDocument.load(bytes);
  const fields = pdf.getForm().getFields();
  return fields.length ? fields.filter((field) =>
    field instanceof PDFTextField || field instanceof PDFCheckBox || field instanceof PDFDropdown)
    .map((field) => field.getName()) : flatFormLabels(sha256(bytes));
}

export async function fillPdf(
  root: string, bundle: RequestType, facts: Facts, fontBytes?: Uint8Array,
): Promise<Uint8Array> {
  const mapping = bundle.form;
  if (!mapping || !mapping.pdf.startsWith(`sources/${bundle.id}/`) || !mapping.pdf.endsWith(".pdf")) {
    throw new Error("No cached form for this procedure / この手続きの申請書はありません");
  }
  const bytes = readFileSync(repoPath(root, mapping.pdf));
  const doc = await PDFDocument.load(bytes);
  const form = doc.getForm();
  const values = Object.entries(mapping.fields).flatMap(([name, key]) => {
    const value = Object.hasOwn(facts, key) ? facts[key] : null;
    return value == null || String(value).trim() === "" ? [] : [{ name, value }];
  });
  if (!values.length) throw new Error("No mapped values to fill / 記入する項目がありません");
  const font = await (async () => {
    if (fontBytes) {
      doc.registerFontkit(fontkit);
      // Variable Noto Sans JP subsets can extract correctly yet render blank glyphs in
      // native PDF viewers. Embed the full font so the printed form matches the text layer.
      return doc.embedFont(fontBytes);
    }
    if (values.some(({ value }) => /[^\x20-\x7e]/.test(String(value)))) {
      throw new Error("Set FACTORY_PDF_FONT to a Noto Sans JP font path / FACTORY_PDF_FONT に Noto Sans JP のパスを設定してください");
    }
    return doc.embedFont(StandardFonts.Helvetica);
  })();

  if (form.getFields().length) {
    for (const { name, value } of values) {
      const field = form.getField(name);
      if (field instanceof PDFTextField) field.setText(String(value));
      else if (field instanceof PDFCheckBox && typeof value === "boolean") value ? field.check() : field.uncheck();
      else if (field instanceof PDFDropdown && field.getOptions().includes(String(value))) field.select(String(value));
      else throw new Error(`Unsupported PDF field or value / 非対応の PDF 項目または値: ${name}`);
    }
    form.updateFieldAppearances(font);
  } else {
    const fields = flatForms.get(sha256(bytes));
    if (!fields) {
      throw new Error("Unsupported flat PDF revision / 非対応の固定レイアウト PDF です");
    }
    const page = doc.getPage(0);
    for (const { name, value } of values) {
      const field = fields.get(name);
      if (!field) throw new Error(`Unsupported flat PDF field / 非対応の PDF 項目: ${name}`);
      const text = String(value).replace(/\s+/gu, " ");
      const size = Math.min(11, 11 * field.width / font.widthOfTextAtSize(text, 11));
      if (size < 7) throw new Error(`Value too long for PDF field / PDF 項目の文字数超過: ${name}`);
      page.drawText(text, { x: field.x, y: field.y, size, font });
    }
  }
  return doc.save({ updateFieldAppearances: false });
}
