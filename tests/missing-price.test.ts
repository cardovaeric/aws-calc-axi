/**
 * The no-silent-zero contract for metered prices.
 *
 * Three cases are told apart, and only the last one is an error:
 *
 * 1. the meter is present in the loaded regional map, even at price `0`
 *    (`amazonSimpleEmailService`'s free-tier rows and `standardTopics`'
 *    "Amazon SQS Notifications" are zero-priced meters in the us-east-2 map);
 * 2. the meter is absent from a bucket that loaded - live bills 0
 *    (`map[meter] || 0`, bundle offset 497900), so we bill 0 and record the
 *    substitution; `analysis/W22_PRICE_DATA.md` lists nine live-verified lines
 *    that do exactly that;
 * 3. our own data gap - a mapping, or the region bucket inside it, never
 *    loaded - which fails closed because live always has a map for the region
 *    it renders.
 *
 * A zero is never silent: it is either a real zero price (case 1) or a
 * substitution listed by `cost --full` (case 2). The detector for a wrong zero
 * is the receipt, not a refusal.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { MissingPriceError } from "../src/data/pricing.ts";
import type { Component, ServiceDefinition } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

function input(component: Partial<Component>): Component {
  return { type: "input", id: "field", ...component } as Component;
}

function templateFor(components: {
  inputs?: Component[];
  maths?: Component[];
}): ServiceDefinition {
  return {
    version: "0",
    serviceName: "test",
    serviceCode: "test",
    templates: [
      {
        id: "t",
        cards: [
          {
            inputSection: { components: components.inputs ?? [] },
            mathsSection: [{ components: components.maths ?? [] }],
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
}

function evaluate(
  definition: ServiceDefinition,
  prices = resolverFor({})
): ReturnType<typeof evaluateTemplate> {
  return evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
}

function catchError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  assert.fail("expected the engine to fail closed");
}

const OHIO = "US East (Ohio)";

test("case 1: a meter present with a zero price bills zero, not a missing price", () => {
  // The bundle carries 156 zero-priced meters in the us-east-2 workspaces map
  // and rows like SES's free tier (`sesEssentials__f3p`, price
  // 0.0000000000) and SNS's "Amazon SQS Notifications" meter. A present zero
  // is a real price.
  const prices = resolverFor({
    test: {
      regions: {
        [OHIO]: {
          "Free tier": { price: "0.0000000000" },
          "Amazon SQS Notifications": { price: "0" },
        },
      },
    },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "single",
        mappingDefinitionName: "test",
        meteredUnit: { allRegions: "Free tier" },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "combo",
        mappingDefinitionName: "test",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "Amazon SQS Notifications" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("single"), 0);
  assert.equal(result.values.get("combo"), 0);
});

test("an absent singlePricePoint meter prices 0 and records the substitution", () => {
  const prices = resolverFor({
    test: { regions: { [OHIO]: { "Some Other Meter": { price: "1" } } } },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "backupWarmPrice",
        mappingDefinitionName: "test",
        meteredUnit: { allRegions: "Storage ONTAP" },
      } as unknown as Component,
      // A second, present meter keeps the card visible: live hides a card
      // whose only metered unit is absent (FSx backups), and this test is
      // about the error a visible card raises.
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "presentLine",
        mappingDefinitionName: "test",
        meteredUnit: { allRegions: "Some Other Meter" },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("backupWarmPrice"), 0);
  assert.deepEqual(result.zeroSubstitutions, [
    {
      reason: "absent-meter",
      serviceCode: "test",
      componentId: "backupWarmPrice",
      region: OHIO,
      meter: "Storage ONTAP",
      mapping: "test",
    },
  ]);
});

test("pricingComboV2 prices an absent composed meter at 0 and records it", () => {
  // W22's cases: Q Business, Pinpoint, Personalize, DeviceFarm, MDC and the
  // rest keep their card visible through sibling meters, lack the key, and
  // render the line at 0. Live's lookup is `map[meter] || 0`.
  const prices = resolverFor({
    mediaconnect: { regions: { [OHIO]: {} } },
  });
  const definition = templateFor({
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "DataProcessedReserved" }, { constant: "Mbps1Yr" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "price",
        mappingDefinitionName: "mediaconnect",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("price"), 0);
  assert.equal(result.zeroSubstitutions.length, 1);
  assert.equal(result.zeroSubstitutions[0]?.reason, "absent-meter");
  assert.equal(result.zeroSubstitutions[0]?.meter, "DataProcessedReservedMbps1Yr");
  assert.equal(result.zeroSubstitutions[0]?.componentId, "price");
});

test("case 2 covers a real meter name in a loaded bucket, so FSx backup and CLM price 0", () => {
  // The names below are the ones that used to refuse: FSx backup's
  // "Storage ONTAP" (the fsx map is token-keyed) and Transcribe's CLM rate and
  // Firewall Manager's Shield subscription (W20 live 0.60 / 19,556.85). Live
  // bills each at 0; the receipt is what catches it if we are wrong.
  const prices = resolverFor({
    fsx: { regions: { [OHIO]: { "Some Token": { price: "0.013" } } } },
    transcribe: { regions: { [OHIO]: { lE9QExfQWkbR0y6d3XfUZHCpKW1voj3UKj6FgOmHV0c: { price: "0.006" } } } },
    "shield-calc": { regions: { [OHIO]: { FA_6qS1ypkPvBTbuHBXKbI_EEt9oWKlIJG2kT7h3y2E: { price: "0.05" } } } },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "backupWarmPrice",
        mappingDefinitionName: "fsx",
        meteredUnit: { allRegions: "Storage ONTAP" },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "clmRate",
        mappingDefinitionName: "transcribe",
        meteredUnit: { allRegions: "XC42fGFbdS2iKyuZuxRZ-FtqrCej3FW21HFWnKO5OoA" },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "shieldSubscription",
        mappingDefinitionName: "shield-calc",
        meteredUnit: { allRegions: "1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI" },
      } as unknown as Component,
      // A priced sibling per mapping keeps each card visible: since the
      // uniform rule (D-039) a card whose only metered unit has no price is
      // hidden outright - live hides FSx backup's that way - and a hidden card
      // sets no value at all. Live reaches this fallback on cards that stay
      // visible through other priced meters, which is what this reproduces.
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "fsxSibling",
        mappingDefinitionName: "fsx",
        meteredUnit: { allRegions: "Some Token" },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "clmSibling",
        mappingDefinitionName: "transcribe",
        meteredUnit: { allRegions: "lE9QExfQWkbR0y6d3XfUZHCpKW1voj3UKj6FgOmHV0c" },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "shieldSibling",
        mappingDefinitionName: "shield-calc",
        meteredUnit: { allRegions: "FA_6qS1ypkPvBTbuHBXKbI_EEt9oWKlIJG2kT7h3y2E" },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("backupWarmPrice"), 0);
  assert.equal(result.values.get("clmRate"), 0);
  assert.equal(result.values.get("shieldSubscription"), 0);
  assert.deepEqual(
    result.zeroSubstitutions.map((entry) => entry.componentId),
    ["backupWarmPrice", "clmRate", "shieldSubscription"]
  );
});

test("a mapping with no region bucket still fails closed", () => {
  // Live has a price map for the region it renders, so an unloaded bucket is
  // our data gap, not live's zero. The message names meter, component, region.
  const prices = resolverFor({
    test: { regions: { "US West (Oregon)": { Meter: { price: "1" } } } },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "line",
        mappingDefinitionName: "test",
        meteredUnit: { allRegions: "Meter" },
      } as unknown as Component,
    ],
  });
  const error = catchError(() => evaluate(definition, prices));
  assert.equal(error.name, "MissingPriceError");
  const missing = error as MissingPriceError & { componentId?: string };
  assert.equal(missing.meter, "Meter");
  assert.equal(missing.region, OHIO);
  assert.equal(missing.mappingDefinition, "test");
  assert.equal(missing.componentId, "line");
  assert.match(error.message, /component "line" in test\/t requires it/);
});

test("pricingComboV2 fails closed the same way when the mapping has no region bucket", () => {
  const prices = resolverFor({
    mediaconnect: { regions: { "US West (Oregon)": { Meter: { price: "1" } } } },
  });
  const definition = templateFor({
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "DataProcessedReserved" }, { constant: "Mbps1Yr" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "price",
        mappingDefinitionName: "mediaconnect",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
  });
  assert.throws(
    () => evaluate(definition, prices),
    /no price for metered unit "DataProcessedReservedMbps1Yr" in US East \(Ohio\)/
  );
});

test("tieredPricing follows live's zero fallback and reports the substituted tier", () => {
  // Live never checks whether a tier meter exists: `f.pricingData[meteredUnit]
  // ? .price : 0` (bundle offset 2823503). Throwing here was stricter than live
  // and made ACM, Cognito, Transcribe, MediaTailor and Firewall Manager
  // unpriceable (analysis/W20_PRICE_DATA_GAPS.md).
  const prices = resolverFor({
    test: { regions: { [OHIO]: { "Tier 1": { price: "1" } } } },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "tieredPricing",
        id: "tiers",
        mappingDefinitionName: "test",
        tiers: {
          "us-east-2": [
            { startOfTier: 0, endOfTier: 10, meteredUnit: "Tier 1" },
            { startOfTier: 10, endOfTier: -1, meteredUnit: "Tier 2" },
          ],
        },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  const tiers = result.values.get("tiers") as Array<{ price: number }>;
  assert.deepEqual(
    tiers.map((tier) => tier.price),
    [1, 0]
  );
  assert.equal(result.zeroSubstitutions.length, 1);
  assert.equal(result.zeroSubstitutions[0]?.reason, "tier-fallback");
  assert.equal(result.zeroSubstitutions[0]?.meter, "Tier 2");
  assert.equal(result.zeroSubstitutions[0]?.componentId, "tiers");
  assert.equal(result.zeroSubstitutions[0]?.region, OHIO);
});

test("tieredPricing still fails closed when the mapping never loaded its region", () => {
  // A map that is absent for the region is a data gap, not live's live zero.
  const prices = resolverFor({
    test: { regions: { "US West (Oregon)": { "Tier 1": { price: "1" } } } },
  });
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "tieredPricing",
        id: "tiers",
        mappingDefinitionName: "test",
        tiers: {
          "us-east-2": [{ startOfTier: 0, endOfTier: -1, meteredUnit: "Tier 1" }],
        },
      } as unknown as Component,
    ],
  });
  const error = catchError(() => evaluate(definition, prices));
  assert.equal(error.name, "MissingPriceError");
  assert.match(error.message, /no price for metered unit "Tier 1" in US East \(Ohio\)/);
  assert.match(error.message, /component "tiers"/);
});

test("case 3: a component hidden by displayIf is not a missing price", () => {
  const prices = resolverFor({
    test: { regions: { [OHIO]: { "Some Other Meter": { price: "1" } } } },
  });
  const definition = templateFor({
    inputs: [
      input({
        id: "tier",
        subType: "dropdown",
        defaultDropDownItem: "Basic",
        options: [
          { label: "Basic", id: "Basic" },
          { label: "Professional", id: "Professional" },
        ],
      }),
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "addOnPrice",
        mappingDefinitionName: "test",
        meteredUnit: { allRegions: "Absent Add On Meter" },
        displayIf: { "==": [{ type: "component", id: "tier" }, "Professional"] },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.has("addOnPrice"), false);
});

test("case 3: a price line another mapping serves bills zero, not a missing price", () => {
  // Bedrock declares the same model line twice, once against the first-party
  // map and once against the Marketplace catalog (`ai21`'s
  // inputPriceLiteBedrock / inputPriceLiteBedrockMarketplace share their label
  // and their selected-model refer). The model the user picked is carried by
  // exactly one of the two maps, and the other one bills 0.
  const prices = resolverFor({
    bedrock: { regions: { [OHIO]: { "Unrelated Meter": { price: "1" } } } },
    marketplace: { regions: { [OHIO]: { "Marketplace Model Token": { price: "2" } } } },
  });
  const line = (id: string, mapping: string): Component =>
    ({
      type: "pricing",
      subType: "singlePricePoint",
      id,
      label: "Price for 1K token per input for Lite",
      mappingDefinitionName: mapping,
      meteredUnit: { originalId: "modelSelection" },
    }) as unknown as Component;
  const definition = templateFor({
    inputs: [
      input({
        id: "modelSelection",
        subType: "dropdown",
        defaultDropDownItem: "Marketplace Model Token",
        options: [{ label: "Marketplace model", id: "Marketplace Model Token" }],
      }),
      line("firstPartyPrice", "bedrock"),
      line("marketplacePrice", "marketplace"),
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("firstPartyPrice"), 0);
  assert.equal(result.values.get("marketplacePrice"), 2);
});

test("case 3: a composed name that dropped an operand hidden on this tier bills zero", () => {
  // MediaConvert's Dolby Vision add-on chain on the Basic tier:
  // concatenate -> replace -> pricingComboV2. The add-on dropdown is hidden,
  // so the concatenate drops it and the replace pattern ("0 4K Transcode
  // minute") never matches, leaving " 4K Transcode minute". That is not a real
  // meter and live bills 0, so this stays silent.
  const prices = resolverFor({
    mediaconvert: { regions: { [OHIO]: { "0 4K Transcode minute": { price: "0" } } } },
  });
  const definition = templateFor({
    inputs: [
      input({
        id: "tier",
        subType: "dropdown",
        defaultDropDownItem: "Basic",
        options: [
          { label: "Basic", id: "Basic" },
          { label: "Professional", id: "Professional" },
        ],
      }),
      input({
        id: "dolbyVisionAddOn",
        subType: "dropdown",
        defaultDropDownItem: "Dolby Vision",
        options: [{ label: "Enabled", id: "Dolby Vision" }],
        displayIf: { "==": [{ type: "component", id: "tier" }, "Professional"] },
      }),
      input({
        id: "res",
        subType: "dropdown",
        defaultDropDownItem: "4K",
        options: [{ label: "4K", id: "4K" }],
      }),
      {
        type: "pricing",
        subType: "concatenate",
        id: "meteredUnitName",
        operands: [
          { variableId: "dolbyVisionAddOn" },
          { constant: " " },
          { variableId: "res" },
          { constant: " Transcode minute" },
        ],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "replace",
        id: "finalMeteredUnitName",
        originalId: "meteredUnitName",
        replacements: [{ originalString: "0 4K Transcode minute", replaceString: "[ZERO_COST]" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "addOnPrice",
        mappingDefinitionName: "mediaconvert",
        refers: [{ variableId: "finalMeteredUnitName" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("meteredUnitName"), " 4K Transcode minute");
  assert.equal(result.values.get("finalMeteredUnitName"), " 4K Transcode minute");
  assert.equal(result.values.get("addOnPrice"), 0);
});

test("a complete composed name that the map lacks also prices 0, with no operand signal", () => {
  // The old rule used the hidden-operand signal to separate "not applicable"
  // from "missing". Live does not: both compose a name, both miss, both bill 0.
  // MediaConvert Basic's " 4K Transcode minute" and a fully composed name are
  // the same case, so the engine needs no operand tracking to decide.
  const prices = resolverFor({
    mediaconvert: { regions: { [OHIO]: { "0 4K Transcode minute": { price: "0" } } } },
  });
  const definition = templateFor({
    inputs: [
      input({
        id: "dolbyVisionAddOn",
        subType: "dropdown",
        defaultDropDownItem: "Dolby Vision",
        options: [{ label: "Enabled", id: "Dolby Vision" }],
      }),
      {
        type: "pricing",
        subType: "concatenate",
        id: "meteredUnitName",
        operands: [
          { variableId: "dolbyVisionAddOn" },
          { constant: " 4K Transcode minute" },
        ],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "addOnPrice",
        mappingDefinitionName: "mediaconvert",
        refers: [{ variableId: "meteredUnitName" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("addOnPrice"), 0);
  assert.equal(result.zeroSubstitutions.length, 1);
  assert.equal(result.zeroSubstitutions[0]?.meter, "Dolby Vision 4K Transcode minute");
});
