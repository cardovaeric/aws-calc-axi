import test from "node:test";
import assert from "node:assert/strict";
import { diffRendered, type RenderedEstimate } from "../src/verify.ts";

function rendered(services: Array<{ name: string; monthly: string; configSummary: string }>): RenderedEstimate {
  return {
    url: "https://calculator.aws/#/estimate?id=test",
    title: "test",
    monthly: "7452.75 USD",
    upfront: "0.00 USD",
    annual: "89433.00 USD",
    monthlyValue: 7452.75,
    upfrontValue: 0,
    annualValue: 89433,
    estimateDate: null,
    banner: null,
    readOnlyNotice: false,
    services: services.map((service) => ({
      ...service,
      upfront: "0.00 USD",
      description: null,
      region: "US East (Ohio)",
      status: "-",
    })),
    groups: [],
    supportRow: null,
    capturedAt: new Date().toISOString(),
  };
}

test("duplicate service names match by config summary", () => {
  const page = rendered([
    { name: "Amazon Elastic Block Store (EBS)", monthly: "205.00 USD", configSummary: "gp3" },
    { name: "Amazon Elastic Block Store (EBS)", monthly: "7247.75 USD", configSummary: "io2" },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      { name: "Amazon Elastic Block Store (EBS)", monthly: 7247.75, configSummary: "io2" },
      { name: "Amazon Elastic Block Store (EBS)", monthly: 205, configSummary: "gp3" },
    ],
  });
  assert.deepEqual(mismatches, []);
});

test("duplicate service names fall back to order when summaries are absent", () => {
  const page = rendered([
    { name: "Amazon EC2", monthly: "70.08 USD", configSummary: "" },
    { name: "Amazon EC2", monthly: "43.80 USD", configSummary: "" },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      { name: "Amazon EC2", monthly: 70.08 },
      { name: "Amazon EC2", monthly: 43.8 },
    ],
  });
  assert.deepEqual(mismatches, []);
});

// Live's save path stores `configSummary` through an HTML sanitizer, so a label
// with `&` is served back as `&amp;` and the read-only page prints the entity.
// The definition and the editor recompute both carry the raw label. These tests
// pin the one-sided rule: live's text is decoded, the expectation never is.
const RAW_LABEL =
  "Gigabytes Inserted & Indexed (10 per month), Gigabytes Already Stored (100 per month)";
const LIVE_LABEL = RAW_LABEL.replace("&", "&amp;");

test("a live summary that stores an ampersand as an entity matches the raw label", () => {
  const page = rendered([
    { name: "Amazon Simple Email Service (SES)", monthly: "358.19 USD", configSummary: LIVE_LABEL },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      { name: "Amazon Simple Email Service (SES)", monthly: 358.19, configSummary: RAW_LABEL },
    ],
  });
  assert.deepEqual(mismatches, []);
});

test("a label with no entity is compared unchanged", () => {
  const summary = "S3 Standard storage (100 GB per month)";
  const page = rendered([
    { name: "Amazon S3", monthly: "2.30 USD", configSummary: summary },
  ]);
  const mismatches = diffRendered(page, {
    services: [{ name: "Amazon S3", monthly: 2.3, configSummary: summary }],
  });
  assert.deepEqual(mismatches, []);
});

test("entity decoding does not hide a different label", () => {
  const page = rendered([
    {
      name: "Amazon Simple Email Service (SES)",
      monthly: "358.19 USD",
      configSummary: "Gigabytes Inserted &amp; Indexed (10 per month)",
    },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      {
        name: "Amazon Simple Email Service (SES)",
        monthly: 358.19,
        configSummary: "Gigabytes Inserted and Indexed (10 per month)",
      },
    ],
  });
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0]?.field, "service:Amazon Simple Email Service (SES):configSummary");
  assert.equal(mismatches[0]?.expected, "Gigabytes Inserted and Indexed (10 per month)");
  assert.equal(mismatches[0]?.actual, "Gigabytes Inserted & Indexed (10 per month)");
});

test("an expectation that carries a literal entity does not match live's raw text", () => {
  // The expectation side is never decoded, so this cannot be satisfied by
  // normalising both sides: a real label difference still fails.
  const page = rendered([
    {
      name: "Amazon Simple Email Service (SES)",
      monthly: "358.19 USD",
      configSummary: "Gigabytes Inserted & Indexed (10 per month)",
    },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      {
        name: "Amazon Simple Email Service (SES)",
        monthly: 358.19,
        configSummary: "Gigabytes Inserted &amp; Indexed (10 per month)",
      },
    ],
  });
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0]?.field, "service:Amazon Simple Email Service (SES):configSummary");
});

test("duplicate rows still pair correctly when summaries differ only by an entity", () => {
  const encoded = "Email messages sent &amp; validated (10000 per month)";
  const raw = "Email messages sent & validated (10000 per month)";
  const plain = "Email messages sent (10000 per month)";
  const page = rendered([
    { name: "Amazon Simple Email Service (SES)", monthly: "1617.61 USD", configSummary: encoded },
    { name: "Amazon Simple Email Service (SES)", monthly: "462.09 USD", configSummary: plain },
  ]);
  const mismatches = diffRendered(page, {
    services: [
      { name: "Amazon Simple Email Service (SES)", monthly: 462.09, configSummary: plain },
      { name: "Amazon Simple Email Service (SES)", monthly: 1617.61, configSummary: raw },
    ],
  });
  assert.deepEqual(mismatches, []);
});
