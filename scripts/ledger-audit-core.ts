/**
 * The classification half of `npm run ledger-audit`.
 *
 * Kept separate from the CLI on purpose: gathering needs the data plane and 130
 * fixture builds (and, with `--live`, a browser), while the decision of what a
 * row means is pure and cheap to test. The bucket names are the vocabulary the
 * decision entry and any CI step use, so they live here rather than in prose.
 */
import type { Mismatch } from "../src/verify.ts";
import type { ReverifyState } from "../src/ledger.ts";

/** What a live re-read of one link produced. Absent when `--live` was not given. */
export type LiveOutcome =
  | { kind: "matched" }
  | { kind: "did-not-match"; mismatches: Mismatch[] }
  | { kind: "unreadable"; reason: string; detail: string };

/**
 * One audited row, already reduced to facts.
 *
 * `no-figure` is the only outcome that is not a ledger row: it describes a
 * receipt file nothing in the ledger declares, which is a row the ledger is
 * missing rather than a defect in a row that exists.
 */
export type RowOutcome =
  | {
      kind: "no-figure";
      receiptPath: string;
      /**
       * True for the folders whose receipts are not ledger evidence by design
       * (probes, superseded findings, conformance batches). Listing those beside
       * a genuinely unmapped receipt would bury the one that needs a row.
       */
      byDesign: boolean;
    }
  | { kind: "missing-receipt"; id: string; receiptPath: string }
  | { kind: "not-a-pass"; id: string; receiptPath: string; verdict: string }
  | {
      kind: "saved-key-disagrees";
      id: string;
      receiptPath: string;
      savedKey: string;
      urlKey: string;
    }
  | {
      kind: "fixture-did-not-build";
      id: string;
      receiptPath: string;
      specPath: string;
      error: string;
    }
  | {
      kind: "compared";
      id: string;
      receiptPath: string;
      specPath: string;
      /** The frozen figure the ledger states for this fixture. */
      ledgerMonthlyCents: number;
      /**
       * Absent when the ledger does not state an upfront figure. An undeclared
       * figure is not a claim, so it is reported as an incomplete row rather than
       * compared against a zero the ledger never wrote.
       */
      ledgerUpfrontCents?: number | undefined;
      /** Upfront the receipt itself recorded, to size the incomplete row. */
      receiptUpfrontCents: number;
      /** What the current build produces for the same fixture. */
      buildMonthlyCents: number;
      buildUpfrontCents: number;
      /** `reverifyState`: whether today's build still produces the receipt. */
      reverify: Extract<ReverifyState, "yes" | "stale">;
      live?: LiveOutcome;
    };

/** A row whose ledger figure and current build disagree. */
export interface FigureDifference {
  id: string;
  receiptPath: string;
  field: "monthly" | "upfront";
  ledgerCents: number;
  buildCents: number;
  /** How the ledger figure sits against the build, in words. */
  direction: string;
}

/** A refused row, with the honesty check that the refusal alone cannot make. */
export interface RefusedRow extends FigureDifference {
  falsePass: boolean;
  /** Every field that differs, monthly first. */
  differences: FigureDifference[];
  live?: LiveOutcome;
}

export interface AuditSummary {
  /** Ledger rows audited (one per declared receipt). */
  auditedRowCount: number;
  /** Receipt files seen, declared or not. */
  auditedReceiptCount: number;
  liveRan: boolean;
  /** `--live`: the link re-read, proved its identity, and matched the build. */
  reverified: Array<{ id: string; receiptPath: string }>;
  /** `--live`: the link re-read but disagreed with the build. */
  readButDidNotMatch: Array<{ id: string; receiptPath: string; mismatches: Mismatch[] }>;
  /** The payload the receipt recorded is no longer what the build produces. */
  refused: RefusedRow[];
  /** Must be empty: the ledger states a stale figure and reuse still accepts. */
  staleLedger: FigureDifference[];
  /** `--live`: links that could not be read at all. Never a failure. */
  unreadable: Array<{ id: string; receiptPath: string; reason: string; detail: string }>;
  /** Must be empty: a refused row whose ledger figure the build no longer makes. */
  falsePass: FigureDifference[];
  /**
   * Ledger rows that state a monthly figure but omit an upfront one their
   * receipt records. Not a failure: a missing figure is not a claim about one,
   * but it is a gap the audit can see and the interface asks rows to fill.
   */
  ledgerIncomplete: Array<{
    id: string;
    receiptPath: string;
    missing: "upfront";
    receiptCents: number;
  }>;
  cannotCompare: {
    /** Receipts no ledger row declares, itemised: a row the ledger is missing. */
    noLedgerFigure: Array<{ receiptPath: string }>;
    /** Receipts that are not ledger evidence by design, counted by folder. */
    notLedgerEvidence: Array<{ folder: string; count: number }>;
    /** A ledger row pointing at a receipt file that is not in the checkout. */
    missingReceipt: Array<{ id: string; receiptPath: string }>;
    /** The fixture did not build here, so nothing can be compared. */
    fixtureDidNotBuild: Array<{ id: string; receiptPath: string; specPath: string; error: string }>;
    /** The receipt's own keys disagree, which is a finding rather than a read. */
    savedKeyDisagrees: Array<{ id: string; receiptPath: string; savedKey: string; urlKey: string }>;
    /** A receipt that is not a pass; already a finding, not a claim to re-check. */
    notAPass: Array<{ id: string; receiptPath: string; verdict: string }>;
  };
  /** Buckets that were not run, and why. A zero here is not a zero. */
  skipped: string[];
}

const FIGURE_FIELDS = ["monthly", "upfront"] as const;

function differencesFor(row: Extract<RowOutcome, { kind: "compared" }>): FigureDifference[] {
  const found: FigureDifference[] = [];
  const values: Record<(typeof FIGURE_FIELDS)[number], [number, number] | undefined> = {
    monthly: [row.ledgerMonthlyCents, row.buildMonthlyCents],
    // An upfront figure the ledger never wrote is not a stale claim about one.
    upfront:
      row.ledgerUpfrontCents === undefined
        ? undefined
        : [row.ledgerUpfrontCents, row.buildUpfrontCents],
  };
  for (const field of FIGURE_FIELDS) {
    const declared = values[field];
    if (!declared) continue;
    const [ledgerCents, buildCents] = declared;
    if (ledgerCents === buildCents) continue;
    found.push({
      id: row.id,
      receiptPath: row.receiptPath,
      field,
      ledgerCents,
      buildCents,
      direction:
        ledgerCents > buildCents
          ? `the ledger is ${ledgerCents - buildCents} cents above the build`
          : `the ledger is ${buildCents - ledgerCents} cents below the build`,
    });
  }
  return found;
}

/**
 * Sort each row into its bucket.
 *
 * The rule that matters: a refusal is cosmetic while the ledger still states
 * what the build produces, and a FALSE PASS when it does not. That is the state
 * a ledger must never be in - the row says pass at a figure nothing produces any
 * more - and the refusal on its own would have reported it as merely stale.
 */
export function auditOutcomes(rows: readonly RowOutcome[], options: { liveRan: boolean }): AuditSummary {
  const summary: AuditSummary = {
    auditedRowCount: 0,
    auditedReceiptCount: 0,
    liveRan: options.liveRan,
    reverified: [],
    readButDidNotMatch: [],
    refused: [],
    staleLedger: [],
    unreadable: [],
    falsePass: [],
    ledgerIncomplete: [],
    cannotCompare: {
      noLedgerFigure: [],
      notLedgerEvidence: [],
      missingReceipt: [],
      fixtureDidNotBuild: [],
      savedKeyDisagrees: [],
      notAPass: [],
    },
    skipped: options.liveRan
      ? []
      : [
          "reverified: skipped, --live re-reads the published link and nothing offline can prove a page still renders",
          "unreadable: skipped, the same reason",
        ],
  };
  for (const row of rows) {
    switch (row.kind) {
      case "no-figure": {
        summary.auditedReceiptCount += 1;
        if (!row.byDesign) {
          summary.cannotCompare.noLedgerFigure.push({ receiptPath: row.receiptPath });
          break;
        }
        const folder = row.receiptPath.split("/").slice(0, -1).join("/") || "receipts";
        const counted = summary.cannotCompare.notLedgerEvidence.find((entry) => entry.folder === folder);
        if (counted) counted.count += 1;
        else summary.cannotCompare.notLedgerEvidence.push({ folder, count: 1 });
        break;
      }
      case "missing-receipt":
        summary.auditedRowCount += 1;
        summary.cannotCompare.missingReceipt.push({ id: row.id, receiptPath: row.receiptPath });
        break;
      case "not-a-pass":
        summary.auditedRowCount += 1;
        summary.cannotCompare.notAPass.push({
          id: row.id,
          receiptPath: row.receiptPath,
          verdict: row.verdict,
        });
        break;
      case "saved-key-disagrees":
        summary.auditedRowCount += 1;
        summary.cannotCompare.savedKeyDisagrees.push({
          id: row.id,
          receiptPath: row.receiptPath,
          savedKey: row.savedKey,
          urlKey: row.urlKey,
        });
        break;
      case "fixture-did-not-build":
        summary.auditedRowCount += 1;
        summary.cannotCompare.fixtureDidNotBuild.push({
          id: row.id,
          receiptPath: row.receiptPath,
          specPath: row.specPath,
          error: row.error,
        });
        break;
      case "compared": {
        summary.auditedRowCount += 1;
        summary.auditedReceiptCount += 1;
        if (row.ledgerUpfrontCents === undefined && row.receiptUpfrontCents !== 0) {
          summary.ledgerIncomplete.push({
            id: row.id,
            receiptPath: row.receiptPath,
            missing: "upfront",
            receiptCents: row.receiptUpfrontCents,
          });
        }
        const differences = differencesFor(row);
        if (row.live) {
          if (row.live.kind === "matched") {
            summary.reverified.push({ id: row.id, receiptPath: row.receiptPath });
          } else if (row.live.kind === "did-not-match") {
            summary.readButDidNotMatch.push({
              id: row.id,
              receiptPath: row.receiptPath,
              mismatches: row.live.mismatches,
            });
          } else {
            summary.unreadable.push({
              id: row.id,
              receiptPath: row.receiptPath,
              reason: row.live.reason,
              detail: row.live.detail,
            });
          }
        }
        if (row.reverify === "stale") {
          const first = differences[0];
          summary.refused.push({
            id: row.id,
            receiptPath: row.receiptPath,
            field: first?.field ?? "monthly",
            ledgerCents: row.ledgerMonthlyCents,
            buildCents: row.buildMonthlyCents,
            direction: first?.direction ?? "the totals agree",
            falsePass: differences.length > 0,
            differences,
            ...(row.live ? { live: row.live } : {}),
          });
          summary.falsePass.push(...differences);
        } else if (differences.length > 0) {
          // Payload current, ledger figure not: reuse would accept the link, so
          // no refusal will ever surface this row. That is the bucket that must
          // be empty.
          summary.staleLedger.push(...differences);
        }
        break;
      }
    }
  }
  return summary;
}

/** Non-zero when a bucket that must be empty is not. */
export function auditExitCode(summary: AuditSummary): number {
  return summary.falsePass.length > 0 || summary.staleLedger.length > 0 ? 1 : 0;
}
