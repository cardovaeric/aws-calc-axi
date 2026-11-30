import test from "node:test";
import assert from "node:assert/strict";
import type { ServiceDefinition } from "../src/data/definitions.ts";
import type { PricingFile } from "../src/data/pricing.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import { fixture, regionMaps, resolverFor } from "./helpers.ts";

/**
 * AWS Application Migration Service, taken verbatim from the live definition
 * (`.../data/awsApplicationMigrationSvc/en_US.json`). The shape is:
 *
 *   serviceUsage   = numberOfServers x numberOfHours                          (ungated)
 *   freeHours      = numberOfServers x 2,160   gated on numberOfHours > 2,160
 *   remainingHours = serviceUsage - freeHours  gated on serviceUsage > freeHours
 *   upFrontCost    = remainingHours x 0.042
 *
 * Live's `displayIfWrapper` deletes `freeHours` from state when the per-server
 * hours do not exceed 2,160 (`analysis/bundle.js` 2011241), and the basicMaths
 * container only passes operands whose component has a value and
 * `displayState !== false` (2017750). The subtraction's required operand is
 * therefore missing, so it returns 0 (2440852) and the multiplication returns 0
 * too. Billing `serviceUsage x rate` instead charged 16.80 inside the free
 * period; the live editor recomputes 0.00.
 *
 * The read-only estimate page cannot catch this: it echoes the saved payload,
 * so a wrong number renders as if it were right. These assertions encode the
 * live editor's recompute, which is the only observable that exposes the bug.
 */
const definition = fixture<ServiceDefinition>("mgn-free-tier.definition.json");

function evaluate(servers: number, hours: number) {
  const template = definition.templates?.[0];
  assert.ok(template, "fixture has a template");
  return evaluateTemplate({
    definition,
    template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({
      applicationmigrationsvc: fixture<PricingFile>("mgn-free-tier.pricing.json"),
    }),
    overrides: { numberOfServers: servers, numberOfHours: hours },
    ...regionMaps(),
    columnForms: new Map(),
  });
}

test("MGN charges nothing at 20 servers x 20 hours inside the free period", () => {
  // 20 x 20 = 400 usage hours, freeHours = 20 x 2,160 = 43,200.
  // Live editor: upfront 0.00. The old engine billed 400 x 0.042 = 16.80.
  const result = evaluate(20, 20);
  assert.equal(result.serviceCost.upfront, 0);
  assert.equal(result.values.get("serviceUsage"), 400);
  // Hidden maths is absent from live state, not zero.
  assert.equal(result.values.get("freeHours"), undefined);
  assert.equal(result.values.get("upFrontCost"), 0);
  assert.deepEqual(result.subtotals, [
    {
      componentId: "totalPriceDisplay",
      label: "AWS Application Migration Service pricing",
      costType: "Upfront",
      value: 0,
    },
  ]);
});

test("MGN charges nothing at exactly 2,160 hours per server", () => {
  // The free tier is the first 2,160 hours per server, so the boundary is free
  // (live gates `freeHours` on `numberOfHours > 2,160`). The old engine billed
  // 20 x 2,160 x 0.042 = 1,814.40 here.
  const result = evaluate(20, 2160);
  assert.equal(result.serviceCost.upfront, 0);
  assert.equal(result.values.get("freeHours"), undefined);
});

test("MGN starts charging one hour past the per-server free period", () => {
  // (20 x 2,161) - (20 x 2,160) = 20 billable hours x 0.042 = 0.84.
  const result = evaluate(20, 2161);
  assert.equal(result.serviceCost.upfront, 0.84);
  assert.equal(result.values.get("freeHours"), 43200);
  assert.equal(result.values.get("remainingHours"), 20);
});
