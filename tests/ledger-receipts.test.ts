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

/** A receipt shaped like a rendered one: a pass verdict and the codes it names. */
function rendered(...codes: string[]): unknown {
  return {
    verdict: "pass",
    native: { services: codes.map((code) => ({ code, template: "t", monthly: 1 })) },
  };
}

async function realReceiptFiles(): Promise<ReceiptFile[]> {
  // Research probes live in receipts/probes/; read them too so this test classifies
  // the same file set scripts/coverage.ts does.
  const names = (await readdir(join(ROOT, "receipts"), { recursive: true }))
    .map((name) => String(name).replace(/\\/g, "/"))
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

test("only a passing receipt can mark a service proved", () => {
  // The defect this closes: receipts/prep-a-02.json carries `verdict: "fail"`
  // and named nine services, and because nothing read the verdict every one of
  // them read `ledger_receipt=yes`. A failed receipt is a defect finding; it can
  // never be coverage.
  const sets = classifyReceipts([
    file("receipts/prep-a-02.json", {
      verdict: "fail",
      oracle: { verdict: "fail" },
      native: { services: [{ code: "awsCloudHsm", template: "t", monthly: 1 }] },
    }),
    file("receipts/prep-passing.json", rendered("awsSecretsManager")),
  ]);
  assert.equal(sets.ledger.has("awsCloudHsm"), false, "a fail verdict is not proof");
  assert.equal(sets.ledger.has("awsSecretsManager"), true, "a pass still proves its rows");
});

test("a pass with a failing oracle is not proof either", () => {
  // src/verify.ts already refuses this pair - pass means render AND oracle - so
  // the classifier must not accept what the publisher refuses to write.
  const sets = classifyReceipts([
    file("receipts/w12-workload-graphs.json", {
      verdict: "pass",
      oracle: { verdict: "fail" },
      native: { services: [{ code: "awsGlue", template: "t", monthly: 1 }] },
    }),
  ]);
  assert.equal(sets.ledger.has("awsGlue"), false);
});

test("a receipt with no verdict is not proof, because absence asserts nothing", () => {
  const sets = classifyReceipts([
    file("receipts/p9-no-verdict.json", {
      native: { services: [{ code: "awsCodePipeline", template: "t", monthly: 1 }] },
    }),
    // An oracle object with no verdict is not agreement either.
    file("receipts/p9-oracle-no-verdict.json", {
      verdict: "pass",
      oracle: { mismatches: [] },
      native: { services: [{ code: "awsApplicationMigrationSvc", template: "t", monthly: 1 }] },
    }),
  ]);
  assert.equal(sets.ledger.has("awsCodePipeline"), false);
  assert.equal(sets.ledger.has("awsApplicationMigrationSvc"), false);
});

test("a stored simulation is still simulation evidence without a verdict", () => {
  // Simulations assert a number, not a rendered page, so the verdict gate is
  // about proof and must not erase them from the tracker's simulation column.
  const sets = classifyReceipts([
    file("receipts/sim-top-services.json", {
      services: [{ code: "awsEcs", group: "ECS", monthly: 1 }],
    }),
  ]);
  assert.equal(sets.simulation.has("awsEcs"), true);
  assert.equal(sets.ledger.has("awsEcs"), false);
});

test("a research probe is never evidence", () => {
  const sets = classifyReceipts([
    file("receipts/probe.json", { kind: "research-probe", services: [{ serviceCode: "awsGlue" }] }),
    file("receipts/probes/w29-probe.json", {
      kind: "research-probe",
      services: [{ serviceCode: "amazonEc2DedicatedHosts" }],
    }),
  ]);
  assert.equal(sets.ledger.has("awsGlue"), false);
  assert.equal(sets.ledger.has("amazonEc2DedicatedHosts"), false);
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

test("a superseded receipt never proves anything, whatever its old verdict", () => {
  // A landing merged a superseded receipt whose old verdict was pass, and the
  // recursive receipt read let it mark windowsWorkloads as proved. The folder is
  // the rule: receipts/superseded/ is history, not evidence.
  const code = "windowsWorkloads";
  const passing = {
    verdict: "pass",
    native: { services: [{ code, template: "EC2WinSQL", region: "us-east-2", monthly: 1 }] },
  };
  const superseded = classifyReceipts([
    { path: "receipts/superseded/w42-windows-shared-superseded-4.json", parsed: passing },
  ]);
  assert.equal(superseded.ledger.has(code), false, "a superseded pass proves nothing");
  const live = classifyReceipts([{ path: "receipts/w42-windows-shared.json", parsed: passing }]);
  assert.equal(live.ledger.has(code), true, "the same receipt outside the folder does prove it");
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

test("an advisory-only receipt proves the page's zero, not a chargeable surface", async () => {
  const codes = ["amazonDevOpsGuru", "awsOutposts", "awsSnowmobile", "modularDataCenter"];
  for (const code of codes) {
    const entry = LEDGER.find((candidate) => candidate.service.startsWith(code));
    assert.ok(entry, `${code} has a ledger entry`);
    assert.equal(entry.expectedMonthlyCents, 0, `${code} is the live 0.00`);
    assert.match(
      entry.notes ?? "",
      /not that the service has a chargeable surface/,
      `${code}'s ledger note says what the zero proves and does not prove`
    );
    // The page accepted the estimate: one rehydrated row at 0.00, not an
    // Empty Estimate and not services: []. The editor recompute agrees, so the
    // 0.00 is live's own figure rather than our payload echoed back.
    const receipt = JSON.parse(await readFile(join(ROOT, entry.receiptPath), "utf8")) as {
      verdict?: string;
      native?: { monthly?: number; services?: unknown[] };
      rendered?: { monthly?: string; services?: unknown[] };
      oracle?: { verdict?: string };
    };
    assert.equal(receipt.verdict, "pass", `${code}'s receipt passes`);
    assert.equal(receipt.native?.monthly, 0);
    assert.equal(receipt.rendered?.monthly, "0.00 USD", `${code}'s page renders 0.00`);
    assert.equal(receipt.rendered?.services?.length, 1, `${code}'s page keeps one row`);
    assert.equal(receipt.oracle?.verdict, "pass", `${code}'s editor recompute agrees`);
  }
});

test("the ledger holds one row per receipt, so two branches cannot both claim one", async () => {
  // Two branches each added a row for receipts/fallback-firewall-manager-full.json
  // and the merge kept both, with contradictory claims: one said
  // template_firewallmanager in us-east-2 (which is what the receipt holds) and
  // the other template_0 in us-east-1. The interface says one row per service,
  // template, region and fixture, so a second row for the same receipt claims
  // the same evidence twice and its figures are attributed twice.
  //
  // This is the class the removed-model guard cannot cover: a duplicated or
  // concatenated row is not an identifier, so nothing greps for it. The rows are
  // the population, and these two invariants are what a bad merge breaks.
  const ids = LEDGER.map((entry) => entry.id);
  assert.deepEqual(
    [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))],
    [],
    "every ledger id is unique"
  );
  const paths = LEDGER.map((entry) => entry.receiptPath);
  const claimedTwice = [...new Set(paths.filter((path, index) => paths.indexOf(path) !== index))];
  assert.deepEqual(
    claimedTwice.map((path) => ({
      receiptPath: path,
      ids: LEDGER.filter((entry) => entry.receiptPath === path).map((entry) => entry.id),
    })),
    [],
    "one receipt backs one ledger row"
  );
});
