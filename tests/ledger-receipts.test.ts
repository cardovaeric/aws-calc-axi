import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  LEDGER,
  classifyReceipts,
  declaredReceiptPaths,
  normalizeServiceCode,
  receiptServiceCodes,
  ServiceCodeSet,
  type ReceiptFile,
} from "../src/ledger.ts";
import { rowsFromCsv, type QueueRow } from "../scripts/receipt-queue.ts";

const ROOT = join(import.meta.dirname, "..");

function file(path: string, parsed: unknown): ReceiptFile {
  return { path, parsed };
}

/** A receipt shaped like a rendered one: service codes on the native services. */
function rendered(...codes: string[]): unknown {
  return { native: { services: codes.map((code) => ({ code, template: "t", monthly: 1 })) } };
}

async function realReceiptFiles(): Promise<ReceiptFile[]> {
  const names = (await readdir(join(ROOT, "receipts")))
    .filter((name) => name.endsWith(".json"))
    .sort();
  const files: ReceiptFile[] = [];
  for (const name of names) {
    files.push(file(join("receipts", name), JSON.parse(await readFile(join(ROOT, "receipts", name), "utf8"))));
  }
  return files;
}

async function trackerRows(): Promise<QueueRow[]> {
  return rowsFromCsv(await readFile(join(ROOT, "analysis/coverage-matrix.csv"), "utf8"));
}

test("a conformance batch the ledger declares is ledger evidence", () => {
  // The ledger's `receiptPath` is the authority. Three rows point at
  // receipts/conformance-p0-{1,2,3}.json, so those files prove their services.
  const declared = declaredReceiptPaths();
  assert.ok(declared.has("receipts/conformance-p0-1.json"));
  assert.ok(declared.has("receipts/conformance-p0-2.json"));
  assert.ok(declared.has("receipts/conformance-p0-3.json"));
  const sets = classifyReceipts([
    file("receipts/conformance-p0-1.json", rendered("awsEks", "amazonElasticBlockStore")),
  ]);
  assert.equal(sets.ledger.has("awsEks"), true);
  assert.equal(sets.ledger.has("amazonElasticBlockStore"), true);
  // It is still a conformance batch too; classifying it as ledger evidence must
  // not lose what kind of evidence it is.
  assert.equal(sets.conformance.has("awsEks"), true);
});

test("the filename is only a fallback for files the ledger does not declare", () => {
  const sets = classifyReceipts([
    file("receipts/conformance-not-in-the-ledger.json", rendered("awsXRay")),
    file("receipts/sim-not-in-the-ledger.json", { services: [{ code: "awsEcs", group: "ECS", monthly: 1 }] }),
    file("receipts/p9-not-in-the-ledger.json", rendered("awsGlue")),
  ]);
  assert.equal(sets.ledger.has("awsXRay"), false, "an undeclared conformance file is not ledger evidence");
  assert.equal(sets.conformance.has("awsXRay"), true);
  assert.equal(sets.ledger.has("awsEcs"), false, "an undeclared simulation is not ledger evidence");
  assert.equal(sets.simulation.has("awsEcs"), true);
  assert.equal(sets.ledger.has("awsGlue"), true, "an undeclared plain file falls back to ledger");
});

test("a declared file is ledger evidence whatever its name", () => {
  const entries = [
    { ...LEDGER[0]!, receiptPath: "receipts/conformance-p0-1.json" },
  ];
  const sets = classifyReceipts(
    [file("receipts/conformance-p0-1.json", rendered("awsEks"))],
    entries
  );
  assert.equal(sets.ledger.has("awsEks"), true);
});

test("a research probe is never evidence", () => {
  const sets = classifyReceipts([
    file("receipts/probe.json", { kind: "research-probe", services: [{ serviceCode: "awsGlue" }] }),
  ]);
  assert.equal(sets.ledger.has("awsGlue"), false);
  assert.equal(sets.ledger.size, 0);
});

test("service codes match case-insensitively on both sides", () => {
  assert.equal(normalizeServiceCode("  AmazonWorkSpaces "), "amazonworkspaces");
  const codes = new ServiceCodeSet();
  codes.add("amazonWorkspaces");
  // The WorkSpaces menu is `amazonWorkSpaces` with a capital S; the child and
  // the receipt that proves it are `amazonWorkspaces`.
  assert.equal(codes.has("amazonWorkSpaces"), true);
  assert.equal(codes.has("AMAZONWORKSPACES"), true);
  assert.equal(codes.has("amazonWorkSpacesPools"), false);
  assert.equal(codes.size, 1);
  const sets = classifyReceipts([
    file("receipts/p1-utilization-workSpaces.json", rendered("amazonWorkspaces")),
  ]);
  assert.equal(sets.ledger.has("amazonWorkSpaces"), true);
});

test("every receipt the ledger declares marks the tracker rows the ledger points at", async () => {
  // The defect this guards: the tracker classified receipts by filename, so the
  // files the ledger names as its own evidence never counted and 16 services
  // read `ledger_receipt=no` while the ledger pointed straight at their
  // receipts. This is the invariant that makes that impossible to repeat.
  const files = await realReceiptFiles();
  const sets = classifyReceipts(files);
  const rows = await trackerRows();
  const byCode = new Map(rows.map((row) => [normalizeServiceCode(row.service_code), row]));
  for (const entry of LEDGER) {
    const evidence = files.find((candidate) => candidate.path === entry.receiptPath);
    assert.ok(evidence, `the ledger's receipt exists: ${entry.receiptPath}`);
    for (const code of receiptServiceCodes(evidence.parsed).values()) {
      const row = byCode.get(normalizeServiceCode(code));
      if (!row || row.kind !== "service") continue;
      assert.equal(
        row.ledger_receipt,
        "yes",
        `${entry.id} declares ${code} in ${entry.receiptPath}, so the tracker must count it`
      );
    }
  }
  // And the classification itself carries the code, so nothing above passes by
  // accident: the conformance batches are in the ledger set.
  assert.equal(sets.ledger.has("awsEks"), true);
  assert.equal(sets.ledger.has("amazonElasticBlockStore"), true);
  assert.equal(sets.ledger.has("vpcRouteServer"), true);
});

test("the WorkSpaces menu row is matched by the receipt that spells it differently", async () => {
  const rows = await trackerRows();
  const parent = rows.find((row) => row.service_code === "amazonWorkSpaces");
  assert.ok(parent, "the menu row keeps the live spelling, capital S");
  const child = rows.find((row) => row.service_code === "amazonWorkspaces");
  assert.ok(child, "the child row keeps its own spelling");
  // The receipt names the child spelling; the normalised match is what lets the
  // parent see its own evidence.
  const sets = classifyReceipts(await realReceiptFiles());
  assert.equal(sets.ledger.has("amazonWorkSpaces"), true);
  assert.equal(parent.selector_own_ledger, "yes");
  const receiptsText = await readFile(join(ROOT, "receipts/p1-utilization-workSpaces.json"), "utf8");
  assert.match(receiptsText, /"serviceCode": "amazonWorkspaces"/);
});
