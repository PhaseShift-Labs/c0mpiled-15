import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";

function findRepoRoot(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(resolve(dir, "factory/package.json"))) return dir;
    if (dir === dirname(dir)) {
      throw new Error("Run in the City Hall Factory checkout / City Hall Factory の作業ツリーで実行してください");
    }
  }
}

// Next's server bundler can move the module, but the app starts inside the checkout.
export const repoRoot = findRepoRoot(process.cwd());

export function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function repoPath(root: string, path: string): string {
  const target = resolve(root, path);
  const fromRoot = relative(root, target);
  if (isAbsolute(path) || !fromRoot || fromRoot === ".." || fromRoot.startsWith("../")) {
    throw new Error("Expected a repository-relative path / リポジトリ内の相対パスが必要です");
  }
  return target;
}

export function readJson(root: string, path: string): unknown {
  return JSON.parse(readFileSync(repoPath(root, path), "utf8"));
}

export function writeFile(root: string, path: string, content: string | Uint8Array): void {
  const target = repoPath(root, path);
  const tmp = `${target}.${randomUUID()}.tmp`;
  mkdirSync(dirname(target), { recursive: true });
  try {
    writeFileSync(tmp, content, { flag: "wx" });
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function writeJson(root: string, path: string, value: unknown): void {
  writeFile(root, path, `${JSON.stringify(value, null, 2)}\n`);
}

export function missingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}
