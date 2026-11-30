import type { Estimate, EstimateGroup, EstimateService } from "./contract.ts";

/**
 * Undo the HTML encoding live applies to stored display text.
 *
 * Live's save endpoint does not store a `configSummary` verbatim: it parses the
 * string as HTML, keeps allowed markup, drops anything else, and serializes the
 * text back with ampersands escaped. A definition label
 * `Gigabytes Inserted & Indexed` therefore comes back from the share endpoint as
 * `Gigabytes Inserted &amp; Indexed`, and the read-only page prints that stored
 * text as-is, entity included. Measured on the SES receipt link
 * (`receipts/prep-f-07-ses.json`): the stored payload differs from the payload
 * we posted only in that escape, and the editor recompute - which rebuilds the
 * summary from the definition - says `&`.
 *
 * The definitions themselves are raw (the served SES JSON carries `&`, and none
 * of the 442 cached definitions contains an entity reference), and the loader
 * preserves them byte for byte, so the raw text is the reference. Decode live's
 * side only: an expectation that carries a literal `&amp;` still fails against
 * raw live text, so this cannot hide a label difference.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/** Decode HTML character references in live-owned text, once. */
export function decodeLiveText(value: string): string {
  return value.replace(/&(#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (match, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function decodeService(service: EstimateService): void {
  // Only rewrite a summary the stored copy actually carries: inventing one
  // would change the payload identity this is meant to preserve.
  if (typeof service.configSummary === "string") {
    service.configSummary = decodeLiveText(service.configSummary);
  }
}

function decodeGroup(group: EstimateGroup): void {
  for (const service of Object.values(group.services ?? {})) decodeService(service);
  for (const child of Object.values(group.groups ?? {})) decodeGroup(child);
}

/**
 * The estimate as the calculator would hold it before its save path encoded the
 * summaries: same services, same costs, `configSummary` decoded. Used to decide
 * whether a published link still holds the payload a spec builds, so an
 * entity-bearing label does not read as a different configuration.
 */
export function withLiveEncodingUndone(estimate: Estimate): Estimate {
  const copy = structuredClone(estimate);
  for (const service of Object.values(copy.services ?? {})) decodeService(service);
  for (const group of Object.values(copy.groups ?? {})) decodeGroup(group);
  return copy;
}
