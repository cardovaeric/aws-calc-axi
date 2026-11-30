/**
 * W27: a price row can carry its amount in a named column.
 *
 * Live resolves the column before the `price` field (`analysis/bundle.js`
 * offset 498506, the editor recompute) and Snowball is the published case:
 * both job-fee rows hold `price: "1.0000000000"` but bill `Job Fee` 3200 and
 * 1800. Billing the placeholder was short by three orders of magnitude.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { PriceRecord } from "../src/data/pricing.ts";
import type { Component, ServiceDefinition } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

const OHIO = "US East (Ohio)";
const MORE_THAN_100TB = "ASV1FTY4NdrGlTw49fKaLIUdsMHXZBMVd2cD969Z4_M";
const UP_TO_100TB = "tA56PiTm7QInuuskx7y_Ej61buG69UUmsSYOd5OR74Y";

function jobFeeRow(jobFee: string): PriceRecord {
  return {
    "1-Year Price": "",
    "3-Year Price": "",
    "Extra Day Fee": "250",
    "Job Fee": jobFee,
    "Free Days": "15",
    price: "1.0000000000",
  };
}

function snowballFile(): {
  regions: Record<string, Record<string, PriceRecord>>;
} {
  return {
    regions: {
      [OHIO]: {
        [MORE_THAN_100TB]: jobFeeRow("3200"),
        [UP_TO_100TB]: jobFeeRow("1800"),
      },
    },
  };
}

function pricingComponent(
  meteredUnit: string,
  extra: Record<string, unknown> = {}
): Component {
  return {
    type: "pricing",
    subType: "singlePricePoint",
    id: "jobFee",
    mappingDefinitionName: "snowball",
    meteredUnit: { allRegions: meteredUnit },
    key: "Job Fee",
    ...extra,
  } as Component;
}

function definitionWith(components: Component[]): ServiceDefinition {
  return {
    version: "0",
    serviceName: "Snowball test",
    serviceCode: "snowballTest",
    templates: [
      {
        id: "t",
        cards: [
          {
            inputSection: { components },
            mathsSection: [
              {
                components: [
                  {
                    type: "maths",
                    subType: "basicMaths",
                    id: "total",
                    operation: "addition",
                    operands: [
                      { variableId: "jobFee", required: true },
                      { constant: 3072 },
                    ],
                  },
                  {
                    type: "display",
                    subType: "priceDisplay",
                    id: "display",
                    costType: "Upfront",
                    subTotalRefer: "total",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
}

function evaluate(definition: ServiceDefinition, prices = resolverFor({ snowball: snowballFile() })) {
  return evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-1",
    regionName: OHIO,
    prices,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
}

test("the resolver reads the declared column instead of the placeholder price", () => {
  const prices = resolverFor({ snowball: snowballFile() });
  // The raw price field is the placeholder live ships for these rows.
  assert.equal(prices.price("snowball", MORE_THAN_100TB), 1);
  // The named column is the amount live bills.
  assert.equal(prices.price("snowball", MORE_THAN_100TB, "Job Fee"), 3200);
  assert.equal(prices.price("snowball", UP_TO_100TB, "Job Fee"), 1800);
});

test("the more-than-100TB job fee is 3200 and the total matches live's 6272", () => {
  const result = evaluate(definitionWith([pricingComponent(MORE_THAN_100TB)]));
  assert.equal(result.values.get("jobFee"), 3200);
  // Before W27 the job fee was the placeholder 1, so this total was 3073 and
  // live's editor recompute was 6272. 3200 + 3072 is the receipt's row.
  assert.equal(result.serviceCost.upfront, 6272);
});

test("the up-to-100TB job fee is 1800", () => {
  const result = evaluate(definitionWith([pricingComponent(UP_TO_100TB)]));
  assert.equal(result.values.get("jobFee"), 1800);
  assert.equal(result.serviceCost.upfront, 4872);
});

test("an absent column falls back to a real numeric price", () => {
  const prices = resolverFor({
    snowball: {
      regions: {
        [OHIO]: {
          Real: { price: "500.0000000000", "Extra Day Fee": "250" },
          Empty: { price: "500.0000000000", "Job Fee": "" },
        },
      },
    },
  });
  assert.equal(prices.price("snowball", "Real", "Job Fee"), 500);
  assert.equal(prices.price("snowball", "Empty", "Job Fee"), 500);
});

test("a zero in the declared column is a real zero, not the price fallback", () => {
  // Live's `column || price` is a string truthiness check, and "0" is truthy.
  const prices = resolverFor({
    snowball: {
      regions: { [OHIO]: { Zero: { price: "1", "Job Fee": "0" } } },
    },
  });
  assert.equal(prices.price("snowball", "Zero", "Job Fee"), 0);
});

test("the placeholder is never silently preferred when the column is populated", () => {
  for (const [meteredUnit, jobFee] of [
    [MORE_THAN_100TB, 3200],
    [UP_TO_100TB, 1800],
  ] as const) {
    const result = evaluate(definitionWith([pricingComponent(meteredUnit)]));
    assert.equal(result.values.get("jobFee"), jobFee);
    assert.notEqual(result.values.get("jobFee"), 1);
  }
});

test("variableKeyId selects the column from another component's value", () => {
  // Live's `d(key, variableKeyId)` replaces the literal key with the selected
  // value (`analysis/bundle.js` offset 2991352). Four Snowball `1YrJobFee`/
  // `3YrJobFee` components use it for `termSelect`.
  const definition = definitionWith([
    {
      type: "pricing",
      subType: "concatenate",
      id: "termSelect",
      operands: [{ constant: "3-Year Price" }],
    } as unknown as Component,
    pricingComponent(MORE_THAN_100TB, {
      key: undefined,
      variableKeyId: "termSelect",
    }),
  ]);
  const prices = resolverFor({
    snowball: {
      regions: {
        [OHIO]: {
          [MORE_THAN_100TB]: { ...jobFeeRow("3200"), "3-Year Price": "60225" },
        },
      },
    },
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("jobFee"), 60225);
});

test("a declared variableKeyId with no value falls back to price like live", () => {
  const prices = resolverFor({ snowball: snowballFile() });
  const definition = definitionWith([
    pricingComponent(MORE_THAN_100TB, { key: undefined, variableKeyId: "termSelect" }),
  ]);
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("jobFee"), 1);
});

test("variableKeyId wins over a literal key when both are declared", () => {
  // Live's `d` starts from `key` and then overwrites it with the selected
  // variableKeyId value, so the dynamic column wins.
  const definition = definitionWith([
    {
      type: "pricing",
      subType: "concatenate",
      id: "termSelect",
      operands: [{ constant: "3-Year Price" }],
    } as unknown as Component,
    pricingComponent(MORE_THAN_100TB, { variableKeyId: "termSelect" }),
  ]);
  const prices = resolverFor({
    snowball: {
      regions: {
        [OHIO]: {
          [MORE_THAN_100TB]: { ...jobFeeRow("3200"), "3-Year Price": "60225" },
        },
      },
    },
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("jobFee"), 60225);
});
