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

/**
 * The editor banner adds one rounded subtotal at a time, so it can sit a cent
 * under the row sum. `prep-d-02` is the measured case: AWS IoT Analytics is
 * 23.002412 + 0.634764, the banner uses 23.00 + 0.63 = 23.63 while the row
 * shows 23.64, and the editor prints 923.11 where its own rows and the stored
 * total are 923.12.
 */
function iotAnalyticsBundle(bannerMonthly: number): RenderedEstimate {
  const rows = [
    ["Amazon Lookout for Equipment", "185.78 USD"],
    ["AWS IoT Things Graph", "0.93 USD"],
    ["AWS Wickr", "500.00 USD"],
    ["AWS Data Pipeline", "161.00 USD"],
    ["AWS IoT Device Management", "1.28 USD"],
    ["Amazon Fraud Detector", "40.39 USD"],
    ["AWS IoT Analytics", "23.64 USD"],
    ["Amazon Pinpoint", "1.70 USD"],
    ["AWS IoT Device Defender", "2.30 USD"],
    ["AWS HealthImaging", "6.10 USD"],
  ] as const;
  return rendered({
    readOnlyNotice: false,
    monthly: `${bannerMonthly.toFixed(2)} USD`,
    monthlyValue: bannerMonthly,
    annual: `${(bannerMonthly * 12).toFixed(2)} USD`,
    annualValue: Math.round(bannerMonthly * 12 * 100) / 100,
    stateTotalMonthly: 923.12,
    services: rows.map(([name, monthly]) => row(name, monthly)),
  });
}

test("a two-cent banner difference is a defect, not rounding", () => {
  const recomputed = iotAnalyticsBundle(923.1);
  const rounding = oracleBannerEvidence(recomputed, 923.11);
  assert.equal(rounding.bannerExplainedByRounding, false);

  const receipt = finalizePublicationReceipt(
    draft({
      native: { monthly: 923.12, upfront: 0 },
      expectation: { title: "axi-e2e test", monthly: 923.12, annual: 11077.44 },
      oracle: {
        kind: "editor-recompute",
        url: "https://calculator.aws/#/estimate?id=test",
        savedKey: "test",
        recomputed,
        mismatches: [
          { field: "monthly", expected: "923.11", actual: "923.10" },
          { field: "annual", expected: "11077.32", actual: "11077.20" },
        ],
        verdict: "fail",
        banner: rounding,
      },
    })
  );
  assert.equal(receipt.verdict, "fail");
  assert.match(receipt.verdictReason ?? "", /oracle: monthly, annual/);
  assert.match(receipt.verdictReason ?? "", /oracle banner: 923\.1 vs service rows 923\.12/);
});

test("a row difference fails even when the totals agree", () => {
  const recomputed = iotAnalyticsBundle(923.11);
  const receipt = finalizePublicationReceipt(
    draft({
      native: { monthly: 923.12, upfront: 0 },
      expectation: { title: "axi-e2e test", monthly: 923.12, annual: 11077.44 },
      oracle: {
        kind: "editor-recompute",
        url: "https://calculator.aws/#/estimate?id=test",
        savedKey: "test",
        recomputed,
        // A row moved, so the banner allowance must decline and the row is the
        // finding. The allowance itself is covered in tests/banner-allowance.test.ts.
        mismatches: [{ field: "service:AWS IoT Analytics:monthly", expected: "23.64", actual: "23.63" }],
        verdict: "fail",
      },
    })
  );
  assert.equal(receipt.verdict, "fail");
  assert.match(receipt.verdictReason ?? "", /oracle: service:AWS IoT Analytics:monthly/);
});

