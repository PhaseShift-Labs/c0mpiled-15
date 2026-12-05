import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { existingCityFor } from "../src/console.ts";
import { writeJson } from "../src/storage.ts";

test("a resolved city maps to an existing city whose discovered site has the same host", (t) => {
  const root = mkdtempSync(join(process.env.DELTA_SCRATCH_DIR || tmpdir(), "reuse-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeJson(root, "bundles/shibuya/theme.json", { site: "https://www.city.shibuya.tokyo.jp/" });
  writeJson(root, "bundles/boston/theme.json", { site: "https://www.boston.gov/" });
  assert.equal(existingCityFor(root, "https://www.city.shibuya.tokyo.jp/"), "shibuya", "resolver slug shibuya-city → shibuya");
  assert.equal(existingCityFor(root, "https://city.shibuya.tokyo.jp/kurashi/"), "shibuya", "www. and path ignored");
  assert.equal(existingCityFor(root, "https://www.city.sendai.jp/"), undefined, "a new city keeps its own slug");
  assert.equal(existingCityFor(root, "not a url"), undefined);
});
