import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");

/**
 * Identifiers a landed decision removed, and that a merge from an older branch
 * must not bring back.
 *
 * This repository has had three merges reintroduce something that was
 * deliberately gone: a duplicated ledger field, concatenated entries, and the
 * rejected editor-banner model - whose function, its 40-line argument for a
 * five-cent cap and its constant survived the landing because only its tests
 * were removed. Dead code that argues for a rejected decision is worse than no
 * code, because the suite no longer contradicts it.
 *
 * Naming the identifier here is the only check that survives a cherry-pick from
 * a branch that still has it. Each name is assembled from its parts so this file
 * does not match its own search.
 */
const REMOVED = [
  {
    name: ["editorBanner", "Rounding"].join(""),
    why: "it predicted the banner from our own subtotals with a five-cent cap; the measured allowance in src/verify.ts replaced it (D-041)",
  },
  {
    name: ["MAX_ROUNDING", "_RESIDUE_CENTS"].join(""),
    why: "it was the cap that prediction was bounded by",
  },
];

const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
const SKIP_DIRECTORIES = new Set(["node_modules", ".git"]);

/**
 * Every code file in the tree. Documentation is not scanned on purpose: the
 * decisions that removed these names have to be able to say what they removed,
 * and `docs/*.md` and `analysis/*.md` carry no code.
 */
async function codeFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIP_DIRECTORIES.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await codeFiles(path)));
      continue;
    }
    if (CODE_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) found.push(path);
  }
  return found;
}

test("a removed model stays removed", async () => {
  const files = await codeFiles(ROOT);
  // A broken walk must not pass for a clean tree.
  assert.ok(files.length > 100, `the scan found ${files.length} code files, which is too few to trust`);
  const hits: string[] = [];
  for (const entry of REMOVED) {
    for (const file of files) {
      const text = await readFile(file, "utf8");
      if (text.includes(entry.name)) hits.push(`${relative(ROOT, file)} carries ${entry.name}`);
    }
  }
  assert.deepEqual(
    hits,
    [],
    `${REMOVED.map((entry) => `${entry.name}: ${entry.why}`).join("; ")}. A merge or cherry-pick brought one back`
  );
});
