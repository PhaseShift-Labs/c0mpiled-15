import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/ocr.swift", import.meta.url));

export type OcrResult = { text: string; pages: number; engine: "apple-vision" };

function run(command: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // argv array, never a shell: the file path is passed verbatim.
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

/** Compile the Vision script once per script version; interpreting it costs ~25 s per call. */
async function binary(): Promise<string> {
  const source = readFileSync(script);
  const dir = join(tmpdir(), "city-hall-factory-ocr");
  const bin = join(dir, `ocr-${createHash("sha256").update(source).digest("hex").slice(0, 12)}`);
  if (existsSync(bin)) return bin;
  mkdirSync(dir, { recursive: true });
  const built = await run("swiftc", ["-O", script, "-o", bin], 300_000);
  if (built.code !== 0 || !existsSync(bin)) throw new Error(`OCR build failed: ${built.stderr.split("\n")[0]}`);
  return bin;
}

/**
 * Read the text of a scanned PDF (up to 10 pages) or an image with Apple Vision (Japanese + English).
 * Runs locally on macOS; nothing is uploaded.
 */
export async function ocrFile(path: string): Promise<OcrResult> {
  if (process.platform !== "darwin") throw new Error("OCR needs macOS Vision on this machine / OCR には macOS の Vision が必要です");
  let bin: string;
  try {
    bin = await binary();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("OCR needs macOS Vision on this machine (swiftc not found) / OCR には macOS の Vision が必要です");
    }
    throw error;
  }
  const result = await run(bin, [path], 120_000);
  if (result.code !== 0) throw new Error(`OCR failed / OCR に失敗: ${result.stderr.split("\n")[0] || `exit ${result.code}`}`);
  const pages = (JSON.parse(result.stdout).pages as { text: string }[]).map((p) => p.text.normalize("NFC").trim());
  return { text: pages.filter(Boolean).join("\n\n"), pages: pages.length, engine: "apple-vision" };
}
