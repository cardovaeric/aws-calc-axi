import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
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

/**
 * Every code file the repository tracks.
 *
 * The walk asks git rather than the filesystem on purpose. Orca nests each
 * worker's worktree inside this one, untracked, so a filesystem walk also reads
 * every in-flight branch - and a branch that predates a removal would fail this
 * test without anything being wrong with main. What the check has to catch is a
 * merge or cherry-pick that puts the identifier back into a tracked file, so
 * tracked files are the right population. Documentation is excluded for the
 * same reason as before: the decision that removed a name has to be able to
 * name it, and D-041 lives in docs/.
 */
function codeFiles(): string[] {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((name) => name.length > 0);
  return tracked
    .filter((name) => CODE_EXTENSIONS.some((extension) => name.endsWith(extension)))
    .map((name) => join(ROOT, name));
}

test("a removed model stays removed", async () => {
  const files = codeFiles();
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
