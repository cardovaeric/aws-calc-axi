/**
 * Ledger honesty audit: does every ledger row still state what the engine builds,
 * and (with `--live`) does every receipted link still read as what it claimed?
 *
 * Usage:
 *   node --experimental-strip-types scripts/ledger-audit.ts            # offline, seconds
 *   node --experimental-strip-types scripts/ledger-audit.ts --live     # adds the re-read buckets
 *   node --experimental-strip-types scripts/ledger-audit.ts --json     # for a CI step
 *
 * The two halves answer different questions and must not be confused: the offline
 * half proves the ledger matches the build and says nothing about whether the links
 * still resolve; `--live` adds the page reads. See D-043.
 *
 * Read-only: no publish, no receipt written, no ledger edited.
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildEstimate } from "../src/estimate/builder.ts";
import { loadSpecFile } from "../src/estimate/spec.ts";
import { loadCatalog } from "../src/data/catalog.ts";
import { loadRuntimeConfig } from "../src/data/support.ts";
import {
  LEDGER,
  reverifyState,
  type ReverifyBuild,
  type ReverifyReceiptView,
} from "../src/ledger.ts";
import { pricedConfigurationHash } from "../src/contract.ts";
import { retrieveEstimate } from "../src/publish.ts";
import {
  diffRendered,
  IdentityError,
  readRenderedEstimate,
  type Mismatch,
} from "../src/verify.ts";
import { expectationFrom } from "../src/commands/publish.ts";
import { savedKeyFromUrl } from "../src/endpoints.ts";
import { auditExitCode, auditOutcomes, type LiveOutcome, type RowOutcome } from "./ledger-audit-core.ts";

const ROOT = join(import.meta.dirname, "..");
const HELP = `aws-calc-axi ledger audit - is the ledger still honest, and are its links still readable?

Usage:
  npm run ledger-audit [-- --live] [-- --json]

Flags:
  --live   also re-read every receipted link (agent-browser, minutes); without it
           the re-read buckets are reported as skipped, never as zero
  --json   machine-readable summary; exit code is the same as the prose mode.
           In CI use npm run --silent ledger-audit -- --json, because npm prints
           its own banner on stdout and would corrupt the document.

Buckets:
  reverified        (--live) link re-read, identity proved, figures match the build
  refused           the receipt's payload is no longer what the build produces,
                    with the ledger's figure, the build's figure and the direction
  unreadable        (--live) link could not be read; a fact about the site, not a
                    defect, and never a failure
  staleLedger       must be empty: ledger states a stale figure and reuse accepts
  falsePass         must be empty: refused, and the ledger figure is also stale

Exit: 1 when falsePass or staleLedger is non-empty, 0 otherwise.
`;

interface Args {
  live: boolean;
  json: boolean;
}

function parseArgs(argv: string[]): Args {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  return { live: argv.includes("--live"), json: argv.includes("--json") };
}

function auditedCommit(): { commit: string; dirty: boolean } {
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  return { commit, dirty: status.trim().length > 0 };
}

/** Tracked receipt files, the same population rule the removed-name guard uses. */
function trackedReceipts(): string[] {
  return execFileSync("git", ["ls-files", "-z", "--", "receipts"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((name) => name.endsWith(".json"))
    .sort();
}

function buildFacts(result: Awaited<ReturnType<typeof buildEstimate>>): ReverifyBuild {
  return {
    payloadHash: pricedConfigurationHash(result.estimate),
    monthly: result.serviceTotal.monthly,
    upfront: result.serviceTotal.upfront,
    services: result.services.map((entry) => ({
      code: entry.evaluated.serviceCode,
      template: entry.evaluated.estimateFor,
      region: entry.evaluated.region,
      monthly: entry.evaluated.serviceCost.monthly ?? 0,
      upfront: entry.evaluated.serviceCost.upfront ?? 0,
      summary: entry.evaluated.configSummary,
    })),
  };
}

function cents(value: number | undefined): number {
  return Math.round((value ?? 0) * 100);
}

/** Why a live read failed, in the words that separate a dead link from a wrong page. */
function liveFailure(error: unknown): LiveOutcome {
  if (error instanceof IdentityError) {
    return error.actual === null
      ? {
          kind: "unreadable",
          reason: "link-did-not-resolve",
          detail: `the page never named a loaded estimate; expected ${error.expected}`,
        }
      : {
          kind: "unreadable",
          reason: "holds-another-estimate",
          detail: `the page holds ${error.actual}, not ${error.expected}`,
        };
  }
  return {
    kind: "unreadable",
    reason: "read-failed",
    detail: error instanceof Error ? error.message.slice(0, 300) : String(error),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const { commit, dirty } = auditedCommit();
  const cache = { offline: true };
  const catalog = await loadCatalog(cache);
  const receipts = trackedReceipts();
  const parsed = new Map<string, ReverifyReceiptView>();
  for (const path of receipts) {
    try {
      parsed.set(path, JSON.parse(await readFile(join(ROOT, path), "utf8")) as ReverifyReceiptView);
    } catch {
      // An unparseable receipt is not a claim the audit can check; the receipt
      // parse test owns that failure.
    }
  }
  const declared = new Set(LEDGER.map((entry) => entry.receiptPath.replace(/^\.\//, "")));
  const outcomes: RowOutcome[] = [];

  for (const path of receipts) {
    const normalised = path.replace(/^\.\//, "");
    if (declared.has(normalised)) continue;
    // Folders that hold evidence of another kind on purpose: listing them beside
    // a genuinely unmapped receipt would hide the one that needs a ledger row.
    const byDesign = /^receipts\/(probes|superseded|conformance)\//.test(normalised);
    outcomes.push({ kind: "no-figure", receiptPath: normalised, byDesign });
  }

  let supportConfig: Awaited<ReturnType<typeof loadRuntimeConfig>> | undefined;
  for (const entry of LEDGER) {
    const receiptPath = entry.receiptPath.replace(/^\.\//, "");
    const receipt = parsed.get(receiptPath);
    if (!receipt) {
      outcomes.push({ kind: "missing-receipt", id: entry.id, receiptPath });
      continue;
    }
    if (receipt.verdict !== "pass") {
      outcomes.push({
        kind: "not-a-pass",
        id: entry.id,
        receiptPath,
        verdict: receipt.verdict ?? "missing",
      });
      continue;
    }
    // The receipt's own keys must agree before anything is read; a disagreement
    // is a finding, not a link to pick.
    const savedKey = (receipt as { savedKey?: string }).savedKey;
    const urlKey = savedKeyFromUrl((receipt as { url?: string }).url ?? "");
    if (savedKey && urlKey && savedKey !== urlKey) {
      outcomes.push({ kind: "saved-key-disagrees", id: entry.id, receiptPath, savedKey, urlKey });
      continue;
    }

    let spec;
    let build;
    let facts;
    try {
      spec = await loadSpecFile(entry.specPath);
      if (spec.support && !supportConfig) supportConfig = await loadRuntimeConfig(cache);
      build = await buildEstimate(spec, {
        catalog,
        cache,
        ...(supportConfig ? { supportConfig } : {}),
      });
      facts = buildFacts(build);
    } catch (error) {
      outcomes.push({
        kind: "fixture-did-not-build",
        id: entry.id,
        receiptPath,
        specPath: entry.specPath,
        error: error instanceof Error ? error.message.slice(0, 240) : String(error),
      });
      continue;
    }

    const state = reverifyState(receipt, facts);
    if (state !== "yes" && state !== "stale") {
      outcomes.push({
        kind: "fixture-did-not-build",
        id: entry.id,
        receiptPath,
        specPath: entry.specPath,
        error: `reverifyState reported ${state}, so the receipt records nothing comparable`,
      });
      continue;
    }

    let live: LiveOutcome | undefined;
    if (args.live) {
      const key = savedKey ?? urlKey;
      const url = (receipt as { url?: string }).url;
      if (!key || !url) {
        live = {
          kind: "unreadable",
          reason: "link-not-recorded",
          detail: "the receipt records no savedKey or url to read",
        };
      } else {
        try {
          const stored = await retrieveEstimate(key);
          const rendered = readRenderedEstimate(url, { expectedEstimateId: key });
          const expectation = expectationFrom(build, {
            ...spec,
            name: stored.name || spec.name,
          });
          const mismatches: Mismatch[] = diffRendered(rendered, expectation);
          live = mismatches.length === 0 ? { kind: "matched" } : { kind: "did-not-match", mismatches };
        } catch (error) {
          live = liveFailure(error);
        }
      }
    }

    outcomes.push({
      kind: "compared",
      id: entry.id,
      receiptPath,
      specPath: entry.specPath,
      ledgerMonthlyCents: entry.expectedMonthlyCents,
      ...(entry.expectedUpfrontCents === undefined
        ? {}
        : { ledgerUpfrontCents: entry.expectedUpfrontCents }),
      receiptUpfrontCents: cents(receipt.native?.upfront),
      buildMonthlyCents: cents(facts.monthly),
      buildUpfrontCents: cents(facts.upfront),
      reverify: state,
      ...(live ? { live } : {}),
    });
  }

  const summary = auditOutcomes(outcomes, { liveRan: args.live });
  const exitCode = auditExitCode(summary);
  const payload = {
    auditedRowCount: summary.auditedRowCount,
    auditedReceiptCount: summary.auditedReceiptCount,
    auditedCommit: commit,
    worktreeDirty: dirty,
    liveRan: summary.liveRan,
    buckets: {
      reverified: summary.reverified,
      refused: summary.refused,
      readButDidNotMatch: summary.readButDidNotMatch,
      unreadable: summary.unreadable,
      staleLedger: summary.staleLedger,
    },
    falsePass: summary.falsePass,
    ledgerIncomplete: summary.ledgerIncomplete,
    cannotCompare: summary.cannotCompare,
    skipped: summary.skipped,
  };

  if (args.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    print(summary, { commit, dirty });
  }
  process.exitCode = exitCode;
}

function print(
  summary: ReturnType<typeof auditOutcomes>,
  audit: { commit: string; dirty: boolean }
): void {
  const lines: string[] = [];
  lines.push(
    `ledger audit at ${audit.commit}${audit.dirty ? " (worktree dirty, so not comparable with a clean run)" : ""}`
  );
  lines.push(
    `audited ${summary.auditedRowCount} ledger rows against ${summary.auditedReceiptCount} receipts; live re-read ${summary.liveRan ? "ran" : "did not run"}`
  );
  lines.push("");
  lines.push(`reverified (link re-read and matched): ${summary.reverified.length}`);
  for (const row of summary.reverified) lines.push(`  ${row.id}`);
  lines.push(`refused (payload no longer what the build produces): ${summary.refused.length}`);
  for (const row of summary.refused) {
    lines.push(
      `  ${row.id}: ledger ${row.ledgerCents} cents, build ${row.buildCents} cents, ${row.direction}` +
        (row.falsePass ? " - FALSE PASS" : " - cosmetic, the figures agree")
    );
    for (const difference of row.differences) {
      lines.push(`    ${difference.field}: ledger ${difference.ledgerCents} vs build ${difference.buildCents}`);
    }
  }
  lines.push(`unreadable (a fact about the site, never a failure): ${summary.unreadable.length}`);
  for (const row of summary.unreadable) lines.push(`  ${row.id}: ${row.reason} - ${row.detail}`);
  lines.push(`read but did not match: ${summary.readButDidNotMatch.length}`);
  for (const row of summary.readButDidNotMatch) {
    lines.push(`  ${row.id}`);
    for (const mismatch of row.mismatches) {
      lines.push(`    ${mismatch.field}: expected ${mismatch.expected}, actual ${mismatch.actual}`);
    }
  }
  lines.push(`stale ledger (must be empty, reuse would accept): ${summary.staleLedger.length}`);
  for (const row of summary.staleLedger) {
    lines.push(
      `  ${row.id} ${row.field}: ledger ${row.ledgerCents} vs build ${row.buildCents}, ${row.direction}`
    );
  }
  lines.push(`FALSE PASS (must be empty): ${summary.falsePass.length}`);
  for (const row of summary.falsePass) {
    lines.push(
      `  ${row.id} ${row.field}: ledger ${row.ledgerCents} vs build ${row.buildCents}, ${row.direction}`
    );
  }
  lines.push(`ledger rows missing a figure their receipt records: ${summary.ledgerIncomplete.length}`);
  for (const row of summary.ledgerIncomplete) {
    lines.push(`  ${row.id}: no ${row.missing} figure, receipt records ${row.receiptCents} cents`);
  }
  const groups = summary.cannotCompare;
  lines.push(`cannot compare (no ledger figure, receipt not declared): ${groups.noLedgerFigure.length}`);
  for (const row of groups.noLedgerFigure) lines.push(`  ${row.receiptPath}`);
  lines.push(`not ledger evidence by design (counted, not listed): ${groups.notLedgerEvidence.length} folders`);
  for (const row of groups.notLedgerEvidence) lines.push(`  ${row.folder}: ${row.count}`);
  lines.push(`cannot compare (receipt file missing): ${groups.missingReceipt.length}`);
  for (const row of groups.missingReceipt) lines.push(`  ${row.id}: ${row.receiptPath}`);
  lines.push(`cannot compare (fixture did not build): ${groups.fixtureDidNotBuild.length}`);
  for (const row of groups.fixtureDidNotBuild) {
    lines.push(`  ${row.id}: ${row.specPath} - ${row.error}`);
  }
  lines.push(`cannot compare (receipt keys disagree): ${groups.savedKeyDisagrees.length}`);
  for (const row of groups.savedKeyDisagrees) {
    lines.push(`  ${row.id}: savedKey ${row.savedKey} vs url ${row.urlKey}`);
  }
  lines.push(`cannot compare (receipt is not a pass): ${groups.notAPass.length}`);
  for (const row of groups.notAPass) lines.push(`  ${row.id}: ${row.verdict}`);
  if (summary.skipped.length > 0) {
    lines.push("");
    for (const note of summary.skipped) lines.push(`skipped: ${note}`);
  }
  lines.push("");
  lines.push(
    summary.falsePass.length === 0 && summary.staleLedger.length === 0
      ? "no false pass, no stale ledger figure"
      : "RELEASE BLOCKER: a bucket that must be empty is not"
  );
  process.stdout.write(`${lines.join("\n")}\n`);
}

await main();
