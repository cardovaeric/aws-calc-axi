import test from "node:test";
import assert from "node:assert/strict";
import { auditExitCode, auditOutcomes, type RowOutcome } from "../scripts/ledger-audit-core.ts";

/**
 * One row, reduced to facts. The audit's jobs are: never call a refusal a defect
 * when the ledger still states what the build makes, never let a stale ledger
 * figure pass because reuse would accept the link, and never report a skipped
 * bucket as a clean one.
 */
function compared(overrides: Partial<Extract<RowOutcome, { kind: "compared" }>> = {}) {
  return {
    kind: "compared" as const,
    id: "row-a",
    receiptPath: "receipts/a.json",
    specPath: "examples/a.yaml",
    ledgerMonthlyCents: 51421,
    ledgerUpfrontCents: 0,
    receiptUpfrontCents: 0,
    buildMonthlyCents: 51421,
    buildUpfrontCents: 0,
    reverify: "yes" as const,
    ...overrides,
  };
}

test("a refusal whose ledger figure still matches the build is cosmetic, not a failure", () => {
  const summary = auditOutcomes([compared({ reverify: "stale" })], { liveRan: false });
  assert.equal(summary.refused.length, 1);
  assert.equal(summary.refused[0]?.falsePass, false);
  assert.deepEqual(summary.falsePass, []);
  assert.equal(auditExitCode(summary), 0);
});

test("a refusal whose ledger figure is stale is a false pass and fails the run", () => {
  const summary = auditOutcomes(
    [compared({ reverify: "stale", ledgerMonthlyCents: 53780, buildMonthlyCents: 51421 })],
    { liveRan: false }
  );
  assert.equal(summary.falsePass.length, 1);
  assert.deepEqual(summary.falsePass[0], {
    id: "row-a",
    receiptPath: "receipts/a.json",
    field: "monthly",
    ledgerCents: 53780,
    buildCents: 51421,
    direction: "the ledger is 2359 cents above the build",
  });
  assert.equal(auditExitCode(summary), 1);
});

test("a stale ledger figure that reuse would accept is reported even though nothing refuses", () => {
  const summary = auditOutcomes(
    [compared({ reverify: "yes", ledgerMonthlyCents: 52000, buildMonthlyCents: 51421 })],
    { liveRan: false }
  );
  assert.equal(summary.refused.length, 0);
  assert.equal(summary.staleLedger.length, 1);
  assert.equal(summary.staleLedger[0]?.field, "monthly");
  assert.equal(auditExitCode(summary), 1);
});

test("a current payload with a matching figure is neither refused nor stale", () => {
  const summary = auditOutcomes([compared()], { liveRan: false });
  assert.deepEqual(summary.refused, []);
  assert.deepEqual(summary.staleLedger, []);
  assert.deepEqual(summary.falsePass, []);
  assert.equal(summary.auditedRowCount, 1);
  assert.equal(auditExitCode(summary), 0);
});

test("an upfront figure the ledger never wrote is a gap, not a stale claim", () => {
  const summary = auditOutcomes(
    [
      compared({
        ledgerUpfrontCents: undefined,
        receiptUpfrontCents: 348200,
        buildUpfrontCents: 348200,
      }),
    ],
    { liveRan: false }
  );
  // Nothing is claimed about upfront, so nothing can be stale; the gap is named.
  assert.deepEqual(summary.staleLedger, []);
  assert.deepEqual(summary.ledgerIncomplete, [
    { id: "row-a", receiptPath: "receipts/a.json", missing: "upfront", receiptCents: 348200 },
  ]);
  assert.equal(auditExitCode(summary), 0);
});

test("an undeclared upfront figure the receipt also leaves at zero is not a gap", () => {
  const summary = auditOutcomes(
    [compared({ ledgerUpfrontCents: undefined, receiptUpfrontCents: 0 })],
    { liveRan: false }
  );
  assert.deepEqual(summary.ledgerIncomplete, []);
});

test("an upfront-only staleness is reported as its own field", () => {
  const summary = auditOutcomes(
    [compared({ reverify: "stale", ledgerUpfrontCents: 100, buildUpfrontCents: 2200 })],
    { liveRan: false }
  );
  assert.equal(summary.falsePass.length, 1);
  assert.equal(summary.falsePass[0]?.field, "upfront");
  assert.match(summary.falsePass[0]?.direction ?? "", /below the build/);
});

test("receipts the ledger does not declare are split from evidence that is not ledger evidence", () => {
  const summary = auditOutcomes(
    [
      { kind: "no-figure", receiptPath: "receipts/rds-native2.json", byDesign: false },
      { kind: "no-figure", receiptPath: "receipts/probes/a.json", byDesign: true },
      { kind: "no-figure", receiptPath: "receipts/probes/b.json", byDesign: true },
      { kind: "no-figure", receiptPath: "receipts/superseded/c.json", byDesign: true },
    ],
    { liveRan: false }
  );
  assert.deepEqual(summary.cannotCompare.noLedgerFigure, [{ receiptPath: "receipts/rds-native2.json" }]);
  assert.deepEqual(summary.cannotCompare.notLedgerEvidence, [
    { folder: "receipts/probes", count: 2 },
    { folder: "receipts/superseded", count: 1 },
  ]);
});

test("every cannot-compare reason keeps its own group", () => {
  const summary = auditOutcomes(
    [
      { kind: "missing-receipt", id: "missing", receiptPath: "receipts/gone.json" },
      { kind: "not-a-pass", id: "failing", receiptPath: "receipts/fail.json", verdict: "fail" },
      {
        kind: "saved-key-disagrees",
        id: "disagrees",
        receiptPath: "receipts/d.json",
        savedKey: "aaa",
        urlKey: "bbb",
      },
      {
        kind: "fixture-did-not-build",
        id: "unbuildable",
        receiptPath: "receipts/u.json",
        specPath: "examples/u.yaml",
        error: "MISSING_PRICE",
      },
    ],
    { liveRan: false }
  );
  assert.deepEqual(summary.cannotCompare.missingReceipt, [
    { id: "missing", receiptPath: "receipts/gone.json" },
  ]);
  assert.deepEqual(summary.cannotCompare.notAPass, [
    { id: "failing", receiptPath: "receipts/fail.json", verdict: "fail" },
  ]);
  assert.deepEqual(summary.cannotCompare.savedKeyDisagrees, [
    { id: "disagrees", receiptPath: "receipts/d.json", savedKey: "aaa", urlKey: "bbb" },
  ]);
  assert.equal(summary.cannotCompare.fixtureDidNotBuild[0]?.error, "MISSING_PRICE");
  // None of these is a false pass: a fixture that will not build is not proof
  // that a figure moved.
  assert.deepEqual(summary.falsePass, []);
  assert.equal(auditExitCode(summary), 0);
});

test("live results fill their own buckets and an unreadable link never fails the run", () => {
  const summary = auditOutcomes(
    [
      compared({ id: "a", live: { kind: "matched" } }),
      compared({
        id: "b",
        live: {
          kind: "did-not-match",
          mismatches: [{ field: "monthly", expected: "514.21", actual: "520.14" }],
        },
      }),
      compared({
        id: "c",
        live: { kind: "unreadable", reason: "link-did-not-resolve", detail: "no estimate id" },
      }),
    ],
    { liveRan: true }
  );
  assert.deepEqual(summary.reverified, [{ id: "a", receiptPath: "receipts/a.json" }]);
  assert.equal(summary.readButDidNotMatch.length, 1);
  assert.equal(summary.readButDidNotMatch[0]?.mismatches.length, 1);
  assert.deepEqual(summary.unreadable, [
    {
      id: "c",
      receiptPath: "receipts/a.json",
      reason: "link-did-not-resolve",
      detail: "no estimate id",
    },
  ]);
  assert.deepEqual(summary.skipped, []);
  assert.equal(auditExitCode(summary), 0);
});

test("the re-read buckets are named as skipped, never reported as zero", () => {
  const summary = auditOutcomes([compared()], { liveRan: false });
  assert.deepEqual(summary.reverified, []);
  assert.equal(summary.skipped.length, 2);
  for (const note of summary.skipped) assert.match(note, /^[a-z]+: skipped/);
  assert.equal(summary.liveRan, false);
});
