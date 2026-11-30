import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  noLivePage,
  orderQueue,
  renderReceiptQueue,
  rowsFromCsv,
  simulationOnlyRows,
  unprovedRows,
  type QueueRow,
} from "../scripts/receipt-queue.ts";

const ROOT = join(import.meta.dirname, "..");
const MATRIX = "analysis/coverage-matrix.csv";
const QUEUE = "analysis/RECEIPT_QUEUE.md";

function row(overrides: Partial<QueueRow>): QueueRow {
  return {
    priority: "P2",
    plan_phase: "Phase 1 - receipts",
    service_code: "serviceA",
    service_name: "Service A",
    kind: "service",
    components_total: 10,
    static_class: "clean",
    ledger_receipt: "no",
    conformance_receipt: "no",
    simulation_receipt: "no",
    next_action: "Add fixtures and a rendered receipt",
    ...overrides,
  };
}

test("the queue is clean rows with no proof at all", () => {
  const rows = [
    row({ service_code: "proved", ledger_receipt: "yes" }),
    row({ service_code: "conformance", conformance_receipt: "yes" }),
    row({ service_code: "simulated", simulation_receipt: "yes" }),
    row({ service_code: "blocked", static_class: "blocked:subtype" }),
    row({ service_code: "queued" }),
  ];
  assert.deepEqual(
    unprovedRows(rows).map((entry) => entry.service_code),
    ["queued"]
  );
  assert.deepEqual(
    simulationOnlyRows(rows).map((entry) => entry.service_code),
    ["simulated"]
  );
});

test("a row the calculator cannot configure is not receipts work", () => {
  const rows = [
    row({
      service_code: "stale",
      next_action:
        "Keep the native fixture; no live page (isActive=false: live sells S3 through amazonSimpleStorageServiceGroup); a research probe is the ceiling",
    }),
    row({
      service_code: "down",
      next_action:
        "No live page; research probe is the ceiling: #/addService/eC2Next is rewritten to the EC2 form",
    }),
    row({
      service_code: "down-legacy",
      next_action:
        "Keep the native fixture; no live page (ec2Down: #/addService redirects to the EC2 form)",
    }),
    row({ service_code: "queued" }),
  ];
  assert.deepEqual(
    rows.map((entry) => noLivePage(entry)),
    [true, true, true, false]
  );
  assert.deepEqual(
    unprovedRows(rows).map((entry) => entry.service_code),
    ["queued"]
  );
});

test("the queue orders by priority, then services, then fewest components, then code", () => {
  const rows = [
    row({ service_code: "p3", priority: "P3" }),
    row({ service_code: "p0-selector", priority: "P0", kind: "selector", components_total: 1 }),
    row({ service_code: "p0-big", priority: "P0", components_total: 40 }),
    row({ service_code: "p0-small", priority: "P0", components_total: 3 }),
    row({ service_code: "p0-tie", priority: "P0", components_total: 3 }),
    row({ service_code: "p2", priority: "P2", components_total: 1 }),
  ];
  assert.deepEqual(
    orderQueue(rows).map((entry) => entry.service_code),
    // P0 services first (fewest components, then code), the selector after every
    // service despite being the smallest row, then P2, then P3.
    ["p0-small", "p0-tie", "p0-big", "p0-selector", "p2", "p3"]
  );
});

test("the checked-in queue is exactly what the checked-in matrix renders", async () => {
  // Regenerating with nothing changed has to leave no diff: the queue carries no
  // timestamp and its order is total, so this compares byte for byte.
  const rows = rowsFromCsv(await readFile(join(ROOT, MATRIX), "utf8"));
  const rendered = renderReceiptQueue(rows, { source: MATRIX });
  assert.equal(
    await readFile(join(ROOT, QUEUE), "utf8"),
    rendered,
    `${QUEUE} is stale: run \`npm run coverage\` or \`npm run receipt-queue\``
  );
});

test("an unproved stale isActive=false catalog entry is named and kept out of the queue", async () => {
  const rows = rowsFromCsv(await readFile(join(ROOT, MATRIX), "utf8"));
  const matrix = new Map(rows.map((entry) => [entry.service_code, entry]));
  for (const code of ["amazonElasticIP", "codeGuruReviewer"]) {
    const entry = matrix.get(code);
    assert.ok(entry, `${code} is in the matrix`);
    assert.match(
      entry.next_action,
      /no live page \(isActive=false: .+\); a research probe is the ceiling/,
      `${code} names why live no longer sells it`
    );
    assert.ok(noLivePage(entry), `${code} is a no-live-page row`);
    assert.ok(!unprovedRows(rows).includes(entry), `${code} is not in the receipt queue`);
  }
});

test("a stale row proved as a zero keeps its ledger receipt and says what it proves", async () => {
  const rows = rowsFromCsv(await readFile(join(ROOT, MATRIX), "utf8"));
  const entry = rows.find((row) => row.service_code === "amazonS3");
  assert.ok(entry, "amazonS3 is in the matrix");
  assert.equal(entry.ledger_receipt, "yes", "the zero receipt is ledger evidence");
  assert.equal(
    noLivePage(entry),
    false,
    "a proved row is not a no-live-page row, so isProved() is what keeps it out of the queue"
  );
  assert.match(
    entry.next_action,
    /the receipt proves live's 0\.00 for a stale definition \(isActive=false: .+\); it does not prove the duplicate live replaced is supported/,
    "the pass carries its own context and cannot read as support for the duplicate"
  );
  assert.ok(!unprovedRows(rows).includes(entry), "amazonS3 is not in the receipt queue");
});

test("the two ec2Down rows say why a receipt is impossible and name their probe", async () => {
  // These two rows are the deliberate unproved pair: the calculator rewrites their
  // #/addService route to the EC2 form and the live editor echoes a posted row, so a
  // render receipt would prove nothing. The row has to say that, name the probe, and
  // stay out of the receipt queue (analysis/FINDINGS.md section 27).
  const rows = rowsFromCsv(await readFile(join(ROOT, MATRIX), "utf8"));
  const matrix = new Map(rows.map((entry) => [entry.service_code, entry]));
  const probes: Record<string, string> = {
    amazonEc2DedicatedHosts: "receipts/probes/w29-amazon-ec2-dedicated-hosts.json",
    eC2Next: "receipts/probes/w29-ec2-next.json",
  };
  for (const [code, probe] of Object.entries(probes)) {
    const entry = matrix.get(code);
    assert.ok(entry, `${code} is in the matrix`);
    assert.match(entry.next_action, /No live page; research probe is the ceiling/, `${code} names the ceiling`);
    assert.ok(
      entry.next_action.includes("#/createCalculator/ec2-enhancement"),
      `${code} records where the redirect lands`
    );
    assert.ok(entry.next_action.includes(probe), `${code} names its probe`);
    assert.equal(entry.ledger_receipt, "no", `${code} stays unproved`);
    assert.ok(noLivePage(entry), `${code} is a no-live-page row`);
    assert.ok(!unprovedRows(rows).includes(entry), `${code} is not in the receipt queue`);
    const parsed = JSON.parse(await readFile(join(ROOT, probe), "utf8")) as { kind?: string };
    assert.equal(parsed.kind, "research-probe", `${probe} is a research probe, not a receipt`);
  }
});

test("the queue lists only clean rows with no proof, and flags simulation-only rows apart", async () => {
  const rows = rowsFromCsv(await readFile(join(ROOT, MATRIX), "utf8"));
  const queue = unprovedRows(rows);
  const simulations = simulationOnlyRows(rows);
  // The queue may legitimately be empty: on 2026-11-30 every clean row that a
  // live page can prove had been proved, and the only unproved rows left were
  // the recorded no-live-page ones, which the queue excludes by design. So
  // assert the shape and the consistency of the list rather than its size -
  // an emptiness check would fail exactly when the work is finished.
  assert.equal(
    queue.length,
    rows.filter((row) => row.static_class === "clean" && row.ledger_receipt === "no"
      && row.conformance_receipt === "no" && row.simulation_receipt === "no"
      && !noLivePage(row)).length,
    "the queue is exactly the clean unproved rows that have a live page"
  );
  for (const entry of queue) {
    assert.equal(entry.static_class, "clean", `${entry.service_code} is clean`);
    assert.equal(entry.ledger_receipt, "no", `${entry.service_code} has no ledger receipt`);
    assert.equal(entry.conformance_receipt, "no", `${entry.service_code} has no conformance receipt`);
    assert.equal(entry.simulation_receipt, "no", `${entry.service_code} has no simulation`);
    assert.ok(!noLivePage(entry), `${entry.service_code} has a live page to configure`);
  }
  // Every clean simulation-only row has now been promoted to a ledger receipt,
  // so there is no stored-data batch left to flag. The first test covers the
  // filter itself; keep checking the shape if such rows reappear.
  for (const entry of simulations) {
    assert.equal(entry.static_class, "clean", `${entry.service_code} is clean`);
    assert.equal(entry.simulation_receipt, "yes");
    assert.equal(entry.ledger_receipt, "no");
    assert.equal(entry.conformance_receipt, "no");
    assert.ok(!queue.includes(entry), `${entry.service_code} is not in the unproved queue`);
  }
});
