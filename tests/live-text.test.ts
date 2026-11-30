import test from "node:test";
import assert from "node:assert/strict";
import { decodeLiveText, withLiveEncodingUndone } from "../src/live-text.ts";
import type { Estimate } from "../src/contract.ts";

test("decodeLiveText undoes the one escape live's save path adds", () => {
  assert.equal(
    decodeLiveText("Gigabytes Inserted &amp; Indexed (10 per month)"),
    "Gigabytes Inserted & Indexed (10 per month)"
  );
});

test("decodeLiveText is a single pass, so a literal entity survives one level", () => {
  // Live parses the string as HTML and serializes it back, so a definition that
  // really carried `&amp;` would arrive as `&amp;amp;`. One pass restores it.
  assert.equal(decodeLiveText("A &amp;amp; B"), "A &amp; B");
});

test("decodeLiveText leaves text with no entity unchanged", () => {
  const plain = "Gigabytes Already Stored (100 per month)";
  assert.equal(decodeLiveText(plain), plain);
  const dashed = "Email Validation - API Validations";
  assert.equal(decodeLiveText(dashed), dashed);
});

test("decodeLiveText handles character references and unknown names", () => {
  assert.equal(decodeLiveText("a &#38; b &#x26; c &quot;d&quot;"), 'a & b & c "d"');
  assert.equal(decodeLiveText("keep &notanentity; as is"), "keep &notanentity; as is");
});

test("withLiveEncodingUndone decodes every stored summary and changes nothing else", () => {
  const estimate = {
    name: "SES & more",
    services: {
      one: {
        serviceCode: "amazonSimpleEmailService",
        region: "us-east-2",
        estimateFor: "sesAlaCarte",
        version: "0",
        description: null,
        serviceCost: { monthly: 1617.61 },
        serviceName: "Amazon Simple Email Service (SES)",
        regionName: "US East (Ohio)",
        calculationComponents: {},
        configSummary: "Gigabytes Inserted &amp; Indexed (10 per month)",
      },
    },
    groups: {
      prod: {
        name: "Prod",
        services: {},
        groups: {
          nested: {
            name: "Nested",
            services: {
              two: {
                serviceCode: "amazonSimpleEmailService",
                region: "us-east-2",
                estimateFor: "sesPro",
                version: "0",
                description: null,
                serviceCost: { monthly: 462.09 },
                serviceName: "Amazon Simple Email Service (SES)",
                regionName: "US East (Ohio)",
                calculationComponents: {},
                configSummary: "Gigabytes Inserted &amp; Indexed (10 per month)",
              },
            },
            groups: {},
            groupSubtotal: { monthly: 462.09 },
            totalCost: { monthly: 462.09, upfront: 0 },
          },
        },
        groupSubtotal: { monthly: 462.09 },
        totalCost: { monthly: 462.09, upfront: 0 },
      },
    },
    groupSubtotal: { monthly: 1617.61 },
    totalCost: { monthly: 2079.7, upfront: 0 },
    support: {},
    metaData: { locale: "en_US", currency: "USD" },
  } as unknown as Estimate;

  const undone = withLiveEncodingUndone(estimate);
  assert.equal(
    undone.services["one"]?.configSummary,
    "Gigabytes Inserted & Indexed (10 per month)"
  );
  assert.equal(
    undone.groups["prod"]?.groups["nested"]?.services["two"]?.configSummary,
    "Gigabytes Inserted & Indexed (10 per month)"
  );
  // Live leaves other fields as posted; only the summary is decoded.
  assert.equal(undone.name, "SES & more");
  assert.equal(undone.services["one"]?.regionName, "US East (Ohio)");
  // The input is not mutated: the estimate under comparison stays as read.
  assert.equal(
    estimate.services["one"]?.configSummary,
    "Gigabytes Inserted &amp; Indexed (10 per month)"
  );
});
