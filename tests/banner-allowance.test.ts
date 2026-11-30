import test from "node:test";
import assert from "node:assert/strict";
import {
  diffOracleRecompute,
  type RenderedEstimate,
  type RenderedExpectation,
  type ServiceRow,
} from "../src/verify.ts";

/**
 * The shape of examples/prep-d-02.yaml as the editor recompute renders it
 * (measured 2026-11-30): the banner adds each price subtotal already rounded to
 * cents, so it prints 923.11, while every row and the app's own estimate total
 * sum the subtotals at full precision and round once per service, giving 923.12.
 * The page's annual follows its banner.
 */
function row(name: string, monthly: string): ServiceRow {
  return {
    name,
    upfront: "0.00 USD",
    monthly,
    description: null,
    region: "US East (N. Virginia)",
    configSummary: null,
    status: null,
  };
}

function recompute(overrides: Partial<RenderedEstimate> = {}): RenderedEstimate {
  return {
    url: "https://calculator.aws/#/estimate?id=test",
    title: "axi-e2e prep D 02",
    monthly: "923.11 USD",
    upfront: "0.00 USD",
    annual: "11,077.32 USD",
    monthlyValue: 923.11,
    upfrontValue: 0,
    annualValue: 11077.32,
    estimateDate: null,
    banner: "last updated on November 30, 2026",
    readOnlyNotice: false,
    stateTotalMonthly: 923.12,
    loadedEstimateId: "test",
    services: [row("AWS Lambda", "923.12 USD")],
    groups: [],
    supportRow: null,
    capturedAt: "2026-11-30T09:15:00.000Z",
    ...overrides,
  };
}

function expectation(overrides: Partial<RenderedExpectation> = {}): RenderedExpectation {
  return {
    title: "axi-e2e prep D 02",
    monthly: 923.12,
    upfront: 0,
    annual: 11077.44,
    services: [{ name: "AWS Lambda", monthly: 923.12, upfront: 0, region: "US East (N. Virginia)" }],
    groups: [],
    groupRows: [],
    ...overrides,
  };
}

test("a one-cent banner difference passes when the page explains it", () => {
  const { mismatches, allowance } = diffOracleRecompute(recompute(), expectation());
  assert.deepEqual(mismatches, []);
  assert.ok(allowance, "the receipt records the allowance as evidence");
  assert.equal(allowance.field, "monthly");
  assert.equal(allowance.expectedMonthly, 923.12);
  assert.equal(allowance.bannerMonthly, 923.11);
  assert.equal(allowance.stateTotalMonthly, 923.12);
  assert.equal(allowance.bannerAnnual, 11077.32);
  assert.equal(allowance.expectedAnnual, 11077.44);
});

test("the rounding point may move one cent in either direction", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({
      monthly: "923.13 USD",
      monthlyValue: 923.13,
      annual: "11,077.56 USD",
      annualValue: 11077.56,
    }),
    expectation()
  );
  assert.deepEqual(mismatches, []);
  assert.equal(allowance?.bannerMonthly, 923.13);
  assert.equal(allowance?.bannerAnnual, 11077.56);
});

test("a two-cent banner difference fails", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({
      monthly: "923.10 USD",
      monthlyValue: 923.1,
      annual: "11,077.20 USD",
      annualValue: 11077.2,
    }),
    expectation()
  );
  assert.equal(allowance, undefined);
  const fields = mismatches.map((entry) => entry.field);
  assert.ok(fields.includes("monthly"), `monthly must be reported: ${fields.join(", ")}`);
  assert.ok(fields.includes("annual"), `annual must be reported: ${fields.join(", ")}`);
  assert.deepEqual(
    mismatches.find((entry) => entry.field === "monthly"),
    { field: "monthly", expected: "923.12", actual: "923.10" }
  );
});

test("a row difference fails even when the total is only one cent away", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({ services: [row("AWS Lambda", "923.10 USD")] }),
    expectation()
  );
  assert.equal(allowance, undefined);
  const fields = mismatches.map((entry) => entry.field);
  assert.ok(
    fields.includes("service:AWS Lambda:monthly"),
    `the row must be reported: ${fields.join(", ")}`
  );
  assert.deepEqual(
    mismatches.find((entry) => entry.field === "service:AWS Lambda:monthly"),
    { field: "service:AWS Lambda:monthly", expected: "923.12", actual: "923.10" }
  );
});

test("a one-cent difference fails when no row or total carries a sub-cent part", () => {
  // The page's own estimate total agrees with its banner instead of with the
  // rows, so the cent is not the rounding point moving: nothing explains it.
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({ stateTotalMonthly: 923.11 }),
    expectation()
  );
  assert.equal(allowance, undefined);
  assert.ok(mismatches.some((entry) => entry.field === "monthly"));
});

test("a one-cent difference fails when the page cannot name its own total", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({ stateTotalMonthly: null }),
    expectation()
  );
  assert.equal(allowance, undefined);
  assert.ok(mismatches.some((entry) => entry.field === "monthly"));
});

test("a one-cent difference fails when the page annual does not follow its banner", () => {
  // 11,077.44 is our figure, not the one the page derives from 923.11: the page
  // would be inconsistent with itself, which is not the rounding point moving.
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({ annual: "11,077.44 USD", annualValue: 11077.44 }),
    expectation()
  );
  assert.equal(allowance, undefined);
  assert.ok(
    mismatches.some((entry) => entry.field === "monthly"),
    "the banner total stays a failure when its own annual does not follow it"
  );
});

test("a one-cent difference fails when an upfront difference rides along", () => {
  // The annual follows its own banner and upfront (923.11 x 12 + 0.01), so the
  // upfront difference is the only thing that disqualifies the allowance here.
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({
      upfront: "0.01 USD",
      upfrontValue: 0.01,
      annual: "11,077.33 USD",
      annualValue: 11077.33,
    }),
    expectation()
  );
  assert.equal(allowance, undefined);
  assert.ok(
    mismatches.some((entry) => entry.field === "upfront"),
    "an upfront difference is never a banner rounding allowance"
  );
});

test("a support plan leaves the banner and the estimate total as different quantities", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({ supportRow: row("Business Support+", "0.00 USD") }),
    expectation({ support: { nameContains: "Support", monthly: 0 } })
  );
  assert.equal(allowance, undefined);
  assert.ok(mismatches.length > 0);
});

test("an exact total never needs the allowance", () => {
  const { mismatches, allowance } = diffOracleRecompute(
    recompute({
      monthly: "923.12 USD",
      monthlyValue: 923.12,
      annual: "11,077.44 USD",
      annualValue: 11077.44,
    }),
    expectation()
  );
  assert.deepEqual(mismatches, []);
  assert.equal(allowance, undefined);
});
