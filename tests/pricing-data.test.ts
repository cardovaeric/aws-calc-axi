import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeNonRegionPrices,
  type PriceRecord,
  type PricingFile,
} from "../src/data/pricing.ts";
import { cardHiddenForMissingPrices } from "../src/engine/card-visibility.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { Component, ServiceDefinition } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

const REGION_CODE = "us-east-1";
const REGION_NAME = "US East (N. Virginia)";

function record(price: string): PriceRecord {
  return { price };
}

/** A file that carries prices only outside any region, like ivs/codecommit. */
const REGIONLESS: PricingFile = {
  regions: {
    "": {
      "Basic input hours": record("0.2"),
      "Tier 0 to 10": record("0.5"),
    },
  },
};

/** A regional file with one meter inherited from the region-less bucket. */
const REGIONAL_AND_GLOBAL: PricingFile = {
  regions: {
    Any: { Shared: record("3") },
    [REGION_NAME]: { Regional: record("7") },
  },
};

/** The retired elasticip map: a manifest and no prices at all. */
const EMPTY: PricingFile = { regions: {} };

function loaded(file: PricingFile): PricingFile {
  return mergeNonRegionPrices(file);
}

test("a region-less-only price file prices in a region", () => {
  const prices = resolverFor({ ivs: loaded(REGIONLESS) }, REGION_NAME);
  // Live's lookup falls back to `mergedNonRegion` when the region has no
  // bucket; before that, `ivs` failed closed with a MissingPriceError.
  assert.equal(prices.price("ivs", "Basic input hours"), 0.2);
  assert.equal(prices.has("ivs", "Tier 0 to 10"), true);
  assert.notEqual(prices.meters("ivs"), undefined);
});

test("a region-less bucket is merged into every regional bucket, regional wins", () => {
  const prices = resolverFor({ m: loaded(REGIONAL_AND_GLOBAL) }, REGION_NAME);
  assert.equal(prices.price("m", "Regional"), 7);
  assert.equal(prices.price("m", "Shared"), 3);
  // Another region still inherits the shared meter.
  const other = resolverFor({ m: loaded(REGIONAL_AND_GLOBAL) }, "US East (Ohio)");
  assert.equal(other.price("m", "Shared"), 3);
  assert.equal(other.price("m", "Regional"), undefined);
});

test("a file with no prices stays unpriced instead of inventing a zero", () => {
  const prices = resolverFor({ elasticip: loaded(EMPTY) }, REGION_NAME);
  assert.equal(prices.meters("elasticip"), undefined);
  assert.equal(prices.price("elasticip", "Elastic IP address remap"), undefined);
});

function definitionWithCard(components: Component[], cardExtra: Record<string, unknown> = {}): ServiceDefinition {
  return {
    version: "0",
    serviceName: "test",
    serviceCode: "test",
    templates: [
      {
        id: "t",
        cards: [
          {
            title: "Gated card",
            inputSection: {
              components: [
                { type: "input", subType: "numericInput", id: "hours", defaultValue: 10 },
                ...components,
              ],
            },
            mathsSection: [
              {
                components: [
                  {
                    type: "maths",
                    subType: "basicMaths",
                    operation: "multiplication",
                    id: "cost",
                    operands: [{ variableId: "hours" }, { variableId: "price" }],
                  },
                  {
                    type: "display",
                    subType: "priceDisplay",
                    id: "display",
                    refer: ["cost"],
                    subTotalRefer: "cost",
                  },
                ],
              },
            ],
            ...cardExtra,
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
}

function evaluate(definition: ServiceDefinition, prices = resolverFor({})) {
  return evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: REGION_CODE,
    regionName: REGION_NAME,
    prices,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
}

function singlePrice(meteredUnit: string, extra: Record<string, unknown> = {}): Component {
  return {
    type: "pricing",
    subType: "singlePricePoint",
    id: "price",
    mappingDefinitionName: "m",
    meteredUnit: { allRegions: meteredUnit },
    ...extra,
  } as Component;
}

function tiered(...meteredUnits: string[]): Component {
  return {
    type: "pricing",
    subType: "tieredPricing",
    id: "price",
    mappingDefinitionName: "m",
    tiers: {
      allRegions: meteredUnits.map((meteredUnit, index) => ({
        startOfTier: index === 0 ? 0 : index * 1000 + 1,
        endOfTier: (index + 1) * 1000,
        meteredUnit,
      })),
    },
  } as unknown as Component;
}

const ONE_PRESENT = { regions: { [REGION_NAME]: { Present: record("1") } } };

test("a card with one missing meter is hidden, not priced", () => {
  // FSx backups carry exactly one meter that the fsx map does not have; live
  // renders the service with no cards and a 0.00 total.
  const prices = resolverFor({ m: loaded(ONE_PRESENT) }, REGION_NAME);
  const definition = definitionWithCard([singlePrice("Storage OpenZFS")]);
  assert.equal(
    cardHiddenForMissingPrices(definition.templates![0]!.cards![0]!, REGION_CODE, prices),
    true
  );
  const result = evaluate(definition, prices);
  assert.deepEqual(result.cards, []);
  assert.deepEqual(result.subtotals, []);
  assert.equal(result.serviceCost.monthly, 0);
});

test("a hidden card drops its inputs from the saved state, like live", () => {
  const prices = resolverFor({ m: loaded(ONE_PRESENT) }, REGION_NAME);
  const result = evaluate(definitionWithCard([singlePrice("Storage OpenZFS")]), prices);
  assert.equal(result.values.get("hours"), undefined);
});

test("a card with several meters stays visible when one of them is missing", () => {
  // WorkSpaces configuration cards carry thirteen meters and several are absent
  // in us-east-2. Live keeps the card and prices it; hiding it was a regression.
  // The absent meter's own price path still fails closed (main's contract), so
  // this test asserts the visibility decision, not a completed evaluation.
  const prices = resolverFor(
    { m: loaded({ regions: { [REGION_NAME]: { Present: record("1") } } }) },
    REGION_NAME
  );
  const card = definitionWithCard([
    singlePrice("Present"),
    singlePrice("Application Bundle Standard Plus License Included Windows Office 2016 AlwaysOn", {
      id: "price2",
    }),
  ]).templates![0]!.cards![0]!;
  assert.equal(cardHiddenForMissingPrices(card, REGION_CODE, prices), false);
});

test("a card whose meters are all missing is hidden", () => {
  // IoT LoRaWAN's Messaging card carries the three LoRaWAN Messages tiers, none
  // of which the iot map still has.
  const prices = resolverFor({ m: loaded(ONE_PRESENT) }, REGION_NAME);
  const definition = definitionWithCard([
    tiered("LoRaWAN Messages Up to 1B", "LoRaWAN Messages Next 4B", "LoRaWAN Messages Over 5B"),
  ]);
  assert.equal(evaluate(definition, prices).cards.length, 0);
});

test("a tiered cache with one present tier keeps the card", () => {
  // IoT HTTP/MQTT in us-east-1 inherit the Position tiers from the global
  // bucket, and the region-less merge is what keeps the card visible.
  const prices = resolverFor(
    { m: loaded({ regions: { "": { "Position 0 to 1000000": record("0.001") } } }) },
    REGION_NAME
  );
  const definition = definitionWithCard([tiered("Position 0 to 1000000")]);
  const result = evaluate(definition, prices);
  assert.deepEqual(result.cards, ["Gated card"]);
  assert.equal(result.values.get("price") instanceof Array, true);
});

test("a column-form card is never hidden for price reasons", () => {
  // Live's ColumnFormIPM strategy asks the PLC_2.0 map whether the region is
  // available; this engine's column-form loader enforces that gate itself.
  const prices = resolverFor({ m: loaded(ONE_PRESENT) }, REGION_NAME);
  const card = definitionWithCard([
    { type: "input", subType: "columnFormIPM", id: "form", mappingDefinitionName: "m" } as Component,
    singlePrice("Not In The Map"),
  ]).templates![0]!.cards![0]!;
  assert.equal(cardHiddenForMissingPrices(card, REGION_CODE, prices), false);
});

test("a meter inherited from the region-less bucket keeps a single-meter card", () => {
  const prices = resolverFor({ m: loaded(REGIONLESS) }, REGION_NAME);
  const definition = definitionWithCard([singlePrice("Basic input hours")]);
  const result = evaluate(definition, prices);
  assert.deepEqual(result.cards, ["Gated card"]);
  assert.equal(result.values.get("price"), 0.2);
  assert.equal(result.serviceCost.monthly, 2);
});
