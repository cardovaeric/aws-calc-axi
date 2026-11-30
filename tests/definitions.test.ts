import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { clearDefinitionMemo, loadDefinition } from "../src/data/definitions.ts";
import { definitionUrl } from "../src/endpoints.ts";

/**
 * The label a definition serves must reach the engine exactly as the source
 * carries it. Live stores `configSummary` through an HTML sanitizer that
 * escapes ampersands (`Gigabytes Inserted & Indexed` comes back as
 * `... &amp; ...`) and its share page prints that stored text verbatim; the
 * definition it serves carries the raw `&` and the editor recompute says `&`.
 * A loader that decoded entities would therefore move every label away from
 * live's own definition, not toward it. analysis/FINDINGS.md section 27.
 */

/** Write a definition body into a private cache so `loadDefinition` reads it offline. */
async function cacheDefinition(serviceCode: string, body: unknown): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "axi-definition-"));
  process.env["AWSCALC_CACHE_DIR"] = root;
  const url = definitionUrl(serviceCode);
  const hash = createHash("sha256").update(url).digest("hex");
  const path = join(root, "http", hash.slice(0, 2), `${hash}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify({ url, fetchedAt: new Date().toISOString(), body: JSON.stringify(body) }),
    "utf8"
  );
}

function definitionWithLabel(serviceCode: string, label: string): unknown {
  return {
    version: "0.0.1",
    serviceName: "Test Service",
    serviceCode,
    templates: [
      {
        id: "testTemplate",
        cards: [
          {
            title: "Archive",
            inputSection: {
              components: [{ type: "input", subType: "frequency", id: "gb", label }],
            },
          },
        ],
      },
    ],
  };
}

async function loadedLabel(serviceCode: string, label: string): Promise<string | undefined> {
  clearDefinitionMemo();
  await cacheDefinition(serviceCode, definitionWithLabel(serviceCode, label));
  const definition = await loadDefinition(serviceCode, { offline: true });
  return definition.templates?.[0]?.cards?.[0]?.inputSection?.components?.[0]?.["label"] as
    | string
    | undefined;
}

test("loadDefinition preserves a raw ampersand exactly as the definition carries it", async () => {
  // The live SES definition serves this label raw: the `&` is a byte in the
  // JSON string, not an entity reference.
  assert.equal(
    await loadedLabel("testRawAmpersand", "Gigabytes Inserted & Indexed"),
    "Gigabytes Inserted & Indexed"
  );
});

test("loadDefinition preserves a character reference exactly as carried", async () => {
  // If a definition ever does carry an entity, the loader must not decode it:
  // live's definition JSON is the reference, byte for byte.
  assert.equal(
    await loadedLabel("testEntityLabel", "Gigabytes Inserted &amp; Indexed"),
    "Gigabytes Inserted &amp; Indexed"
  );
});

test("loadDefinition leaves a label with no entity unchanged", async () => {
  assert.equal(
    await loadedLabel("testPlainLabel", "Gigabytes Already Stored"),
    "Gigabytes Already Stored"
  );
});
