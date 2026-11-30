import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalPayload } from "../src/contract.ts";
import { navigationUrl } from "../src/verify.ts";
import type { Estimate, EstimateGroup, EstimateService } from "../src/contract.ts";

function service(code: string, monthly: number): EstimateService {
  return {
    calculationComponents: { numberOfAPIRequests: { value: 1, unit: "perMonth" } },
    serviceCode: code,
    region: "us-east-2",
    estimateFor: `${code}_template`,
    version: "0.0.1",
    description: null,
    serviceCost: { monthly, upfront: 0 },
    serviceName: code,
    regionName: "US East (Ohio)",
    configSummary: "one request",
  };
}

function estimate(overrides: Partial<Estimate> = {}): Estimate {
  return {
    name: "axi-e2e fixture",
    services: { "key-a": service("amazonS3Standard", 2.3) },
    groups: {},
    groupSubtotal: { monthly: 2.3 },
    totalCost: { monthly: 2.3, upfront: 0 },
    support: {},
    metaData: {
      locale: "en_US",
      currency: "USD",
      createdOn: "2026-11-30T07:36:52.194Z",
      source: "calculator-platform",
    },
    ...overrides,
  };
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

test("the payload shape ignores the parts a save rewrites", () => {
  const local = estimate();
  const stored: Estimate = {
    ...estimate(),
    // The save assigns its own keys and adds its own identity.
    services: { "server-side-uuid": service("amazonS3Standard", 2.3) },
    metaData: {
      locale: "en_US",
      currency: "USD",
      createdOn: "2026-11-30T07:43:00.183Z",
      source: "calculator-platform",
      estimateId: "e85e514c985665a8c7ebd3eaa17342a6869a134a",
    },
  };
  assert.equal(hash(canonicalPayload(local)), hash(canonicalPayload(stored)));
});

test("the payload shape is independent of record and key order", () => {
  const forward = estimate();
  const reversed: Estimate = {
    ...estimate(),
    services: {
      "key-b": service("amazonS3Standard", 5),
      "key-a": service("ab", 1),
    },
  };
  const sorted: Estimate = {
    ...estimate(),
    services: {
      "key-z": service("ab", 1),
      "key-y": service("amazonS3Standard", 5),
    },
  };
  assert.equal(hash(canonicalPayload(forward)), hash(canonicalPayload(forward)));
  assert.equal(hash(canonicalPayload(reversed)), hash(canonicalPayload(sorted)));
});

test("a different cost or component makes the payload shape differ", () => {
  const baseline = hash(canonicalPayload(estimate()));
  const otherCost = hash(
    canonicalPayload(
      estimate({
        services: { "key-a": service("amazonS3Standard", 2.31) },
        totalCost: { monthly: 2.31, upfront: 0 },
      })
    )
  );
  assert.notEqual(baseline, otherCost);
});

test("a renamed estimate makes the payload shape differ", () => {
  const baseline = hash(canonicalPayload(estimate()));
  const renamed = hash(canonicalPayload(estimate({ name: "axi-e2e other fixture" })));
  assert.notEqual(baseline, renamed);
});

test("groups are compared by name and content, not by their save-assigned key", () => {
  const group = (key: string): EstimateGroup => ({
    name: "Group A",
    services: { [key]: service("amazonS3Standard", 2.3) },
    groups: {},
    groupSubtotal: { monthly: 2.3 },
    totalCost: { monthly: 2.3, upfront: 0 },
  });
  const local = estimate({ groups: { "local-key": group("service-a") } });
  const stored = estimate({ groups: { "server-key": group("service-b") } });
  assert.equal(hash(canonicalPayload(local)), hash(canonicalPayload(stored)));
});

test("an estimate URL is opened as given, with no query in front of the fragment", () => {
  const url = "https://calculator.aws/#/estimate?id=e85e514c985665a8c7ebd3eaa17342a6869a134a";
  assert.equal(navigationUrl(url), url);
  // A cache-busting query before the fragment is renormalized into the fragment
  // by the calculator, which is a navigation that kills the in-flight read and
  // drops the estimate id. The tool must never reintroduce one.
  assert.doesNotMatch(navigationUrl(url), /\?axi=/);
});
