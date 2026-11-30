import test from "node:test";
import assert from "node:assert/strict";
import {
  finalizePublicationReceipt,
  oracleBannerEvidence,
  type PublicationReceipt,
} from "../src/commands/publish.ts";
import type { RenderedEstimate, ServiceRow } from "../src/verify.ts";

function row(name: string, monthly: string): ServiceRow {
  return {
    name,
    upfront: "0.00 USD",
    monthly,
    description: null,
    region: "US East (Ohio)",
    configSummary: null,
    status: null,
  };
}

function rendered(overrides: Partial<RenderedEstimate> = {}): RenderedEstimate {
  return {
    url: "https://calculator.aws/#/estimate?id=test",
    title: "axi-e2e test",
    monthly: "8.53 USD",
    upfront: "0.00 USD",
    annual: "102.36 USD",
    monthlyValue: 8.53,
    upfrontValue: 0,
    annualValue: 102.36,
    estimateDate: null,
    banner: null,
    readOnlyNotice: true,
    stateTotalMonthly: null,
    services: [
      row("Amazon EC2", "1.53 USD"),
      row("Amazon EC2", "2.31 USD"),
      row("Amazon EC2", "2.85 USD"),
      row("Amazon EC2", "1.84 USD"),
    ],
    groups: [],
    supportRow: null,
    capturedAt: "2026-11-30T04:48:00.000Z",
    ...overrides,
  };
}

function draft(
  overrides: Partial<Omit<PublicationReceipt, "verdict">> = {}
): Parameters<typeof finalizePublicationReceipt>[0] {
  const base: Omit<PublicationReceipt, "verdict"> = {
    estimate: "axi-e2e test",
    specHash: "spec",
    url: "https://calculator.aws/#/estimate?id=test",
    savedKey: "test",
    publishedAt: "2026-11-30T04:48:00.000Z",
    expires: "2027-11-30",
    native: { monthly: 8.53, upfront: 0 },
    stored: {
      services: [],
      totalCost: { monthly: 8.53, upfront: 0 },
    },
    rendered: rendered(),
    expectation: { title: "axi-e2e test", monthly: 8.53, annual: 102.36 },
    mismatches: [],
  };
  return { ...base, ...overrides };
}

test("a receipt passes only when the render and the oracle both pass", () => {
  const pass = finalizePublicationReceipt(
    draft({
      oracle: {
        kind: "editor-recompute",
        url: "https://calculator.aws/#/estimate?id=test",
        savedKey: "test",
        recomputed: rendered({ readOnlyNotice: false, stateTotalMonthly: 8.53 }),
        mismatches: [],
        verdict: "pass",
      },
    })
  );
  assert.equal(pass.verdict, "pass");
  assert.equal(pass.verdictReason, undefined);
  assert.deepEqual(pass.oracle?.banner, {
    bannerMonthly: 8.53,
    serviceRowsMonthly: 8.53,
    stateTotalMonthly: 8.53,
    bannerMatchesServiceRows: true,
  });
});

test("a render pass with a failing oracle is not a pass", () => {
  const receipt = finalizePublicationReceipt(
    draft({
      oracle: {
        kind: "editor-recompute",
        url: "https://calculator.aws/#/estimate?id=test",
        savedKey: "test",
        // The live editor banner was stale at 8.51 while its own rows and its
        // redux totalCost were 8.53 (the w12-workload-graphs finding).
        recomputed: rendered({
          readOnlyNotice: false,
          monthly: "8.51 USD",
          monthlyValue: 8.51,
          annual: "102.12 USD",
          annualValue: 102.12,
          stateTotalMonthly: 8.53,
        }),
        mismatches: [
          { field: "monthly", expected: "8.53", actual: "8.51" },
          { field: "annual", expected: "102.36", actual: "102.12" },
        ],
        verdict: "fail",
      },
    })
  );
  assert.equal(receipt.verdict, "fail");
  assert.match(receipt.verdictReason ?? "", /oracle: monthly, annual/);
  assert.match(receipt.verdictReason ?? "", /oracle banner: 8\.51 vs service rows 8\.53/);
  assert.match(receipt.verdictReason ?? "", /state total 8\.53/);
  assert.deepEqual(receipt.oracle?.banner, {
    bannerMonthly: 8.51,
    serviceRowsMonthly: 8.53,
    stateTotalMonthly: 8.53,
    bannerMatchesServiceRows: false,
  });
  // The two banner mismatches stay recorded on the oracle.
  assert.deepEqual(
    receipt.oracle?.mismatches.map((entry) => entry.field),
    ["monthly", "annual"]
  );
});

test("a banner that disagrees with its own rows fails even without a diff mismatch", () => {
  const receipt = finalizePublicationReceipt(
    draft({
      oracle: {
        kind: "editor-recompute",
        url: "https://calculator.aws/#/estimate?id=test",
        savedKey: "test",
        recomputed: rendered({
          readOnlyNotice: false,
          monthly: "8.51 USD",
          monthlyValue: 8.51,
          stateTotalMonthly: 8.53,
        }),
        mismatches: [],
        verdict: "pass",
      },
    })
  );
  assert.equal(receipt.verdict, "fail");
  assert.match(receipt.verdictReason ?? "", /oracle banner: 8\.51 vs service rows 8\.53/);
});

test("a render mismatch fails without an oracle and a plain render pass stays a pass", () => {
  const failed = finalizePublicationReceipt(
    draft({ mismatches: [{ field: "monthly", expected: "8.53", actual: "8.51" }] })
  );
  assert.equal(failed.verdict, "fail");
  assert.match(failed.verdictReason ?? "", /^render: monthly$/);

  const renderOnly = finalizePublicationReceipt(draft());
  assert.equal(renderOnly.verdict, "pass");
  assert.equal(renderOnly.verdictReason, undefined);
});

test("banner evidence handles a row list the extractor could not parse", () => {
  const evidence = oracleBannerEvidence(
    rendered({ services: [row("Amazon EC2", "-")], monthlyValue: null })
  );
  assert.deepEqual(evidence, {
    bannerMonthly: null,
    serviceRowsMonthly: null,
    stateTotalMonthly: null,
    bannerMatchesServiceRows: false,
  });
});
