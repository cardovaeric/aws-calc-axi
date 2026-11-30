import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { PRICED_CONFIGURATION_VERSION } from "../src/contract.ts";
import { reverifyState, type ReverifyBuild, type ReverifyReceiptView } from "../src/ledger.ts";

const ROOT = join(import.meta.dirname, "..");

function build(overrides: Partial<ReverifyBuild> = {}): ReverifyBuild {
  return {
    payloadHash: "0123456789abcdef",
    monthly: 514.21,
    upfront: 0,
    services: [
      {
        code: "awsGlueDataBrewInteractiveSessions",
        template: "glueDataBrew",
        region: "us-east-2",
        monthly: 1.41,
        upfront: 0,
        summary: "Number of interactive sessions for DataBrew (1), Number of nodes consumed for DataBrew job (5)",
      },
    ],
    ...overrides,
  };
}

/** A receipt's recorded service facts, with the fields `ReverifyBuild` requires. */
function factsOf(receipt: ReverifyReceiptView): ReverifyBuild["services"] {
  return (receipt.native?.services ?? []).map((service) => ({
    code: service.code ?? "",
    template: service.template ?? "",
    region: service.region ?? "",
    monthly: service.monthly ?? 0,
    upfront: service.upfront ?? 0,
    summary: service.summary ?? "",
  }));
}

function receipt(overrides: Partial<ReverifyReceiptView> = {}): ReverifyReceiptView {
  return {
    verdict: "pass",
    payloadVersion: PRICED_CONFIGURATION_VERSION,
    payloadHash: "0123456789abcdef",
    native: { monthly: 514.21, upfront: 0, services: build().services },
    ...overrides,
  };
}

/** A receipt minted before the priced hash: no version, no comparable hash. */
function legacyReceipt(overrides: Partial<ReverifyReceiptView> = {}): ReverifyReceiptView {
  return {
    verdict: "pass",
    native: { monthly: 514.21, upfront: 0, services: build().services },
    ...overrides,
  };
}

test("no receipt, or a fixture that did not build, is never a pass", () => {
  assert.equal(reverifyState(undefined, build()), "none");
  assert.equal(reverifyState(receipt(), undefined), "unchecked");
  // A receipt with neither a comparable hash nor recorded facts cannot be
  // compared, and "cannot be compared" must not read as "yes".
  assert.equal(reverifyState({ verdict: "pass" }, build()), "unchecked");
});

test("a receipt with the current priced hash answers exactly", () => {
  assert.equal(reverifyState(receipt(), build()), "yes");
  assert.equal(reverifyState(receipt({ payloadHash: "fedcba9876543210" }), build()), "stale");
});

test("the priced hash outranks the recorded facts, in both directions", () => {
  // Same hash but different recorded money: the hash is the answer, because it
  // covers the components the facts cannot see.
  const changedFacts = receipt({
    native: { monthly: 999, upfront: 0, services: [] },
  });
  assert.equal(reverifyState(changedFacts, build()), "yes");
  // Different hash but matching facts: still stale. A quantity that leaves the
  // price alone is exactly what the facts cannot see.
  const matchingFactsStaleHash = receipt({ payloadHash: "fedcba9876543210" });
  assert.equal(reverifyState(matchingFactsStaleHash, build()), "stale");
});

test("a receipt minted before the priced hash is compared by the money it recorded", () => {
  const legacy = legacyReceipt();
  assert.equal(reverifyState(legacy, build()), "yes");
  // A price that moved is caught.
  assert.equal(reverifyState(legacy, build({ monthly: 490.21 })), "stale", "the estimate total moved");
  assert.equal(
    reverifyState(
      legacy,
      build({
        services: [
          {
            code: "awsGlueDataBrewInteractiveSessions",
            template: "glueDataBrew",
            region: "us-east-2",
            monthly: 25,
            upfront: 0,
            summary: build().services[0]!.summary,
          },
        ],
      })
    ),
    "stale",
    "one service row moved"
  );
  // A label that changed is caught too: the legacy path cannot tell a relabel
  // from a reconfiguration, and the summary is the only quantity evidence there.
  assert.equal(
    reverifyState(
      legacy,
      build({
        services: [{ ...build().services[0]!, summary: "Number of nodes consumed for DataBrew job (5)" }],
      })
    ),
    "stale"
  );
  // Record order is not part of the answer.
  const twoRows = build({
    services: [
      build().services[0]!,
      {
        code: "awsGlueCrawlers",
        template: "glueCrawlers",
        region: "us-east-2",
        monthly: 7.33,
        upfront: 0,
        summary: "Number of crawlers (1)",
      },
    ],
  });
  assert.equal(
    reverifyState(
      legacyReceipt({
        native: { monthly: 514.21, upfront: 0, services: [...twoRows.services].reverse() },
      }),
      twoRows
    ),
    "yes"
  );
});

test("the DataBrew receipt that moved a number reads stale against today's build", async () => {
  // Real receipts, no engine: the superseded Glue receipt froze 537.80 with
  // 25.00 on the DataBrew row, and the current one records 514.21 with 1.41.
  // Comparing each against today's recorded facts is the column's answer, and
  // it is what would have shown the stale pass before the row was re-minted.
  const superseded = JSON.parse(
    await readFile(
      join(
        ROOT,
        "receipts/superseded/w23-awsGlue-children-superseded-databrew-unit-hours-for-minutes.json"
      ),
      "utf8"
    )
  ) as ReverifyReceiptView;
  const current = JSON.parse(
    await readFile(join(ROOT, "receipts/w23-awsGlue-children.json"), "utf8")
  ) as ReverifyReceiptView;
  const today = build({
    monthly: current.native?.monthly ?? 0,
    services: factsOf(current),
  });

  assert.equal(reverifyState(superseded, today), "stale", "25.00 on that row is not today's 1.41");
  assert.equal(reverifyState(current, today), "yes");

  // The same receipts when the number was still what the engine built.
  const whenMinted = build({
    monthly: superseded.native?.monthly ?? 0,
    services: factsOf(superseded),
  });
  assert.equal(reverifyState(superseded, whenMinted), "yes");
  assert.equal(reverifyState(current, whenMinted), "stale");
});
