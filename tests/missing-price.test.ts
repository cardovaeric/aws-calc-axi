/**
 * The no-silent-zero contract for metered prices.
 *
 * Three cases have to be told apart, and only the middle one is an error:
 *
 * 1. the meter is present in the loaded regional map, even at price `0`
 *    (`amazonSimpleEmailService`'s free-tier rows and `standardTopics`'
 *    "Amazon SQS Notifications" are zero-priced meters in the us-east-2 map);
 * 2. the meter is absent from a map that loaded - a missing price, raised with
 *    the meter, the component, and the region;
 * 3. the component is not applicable: hidden by `displayIf`, a composed name
 *    that dropped an operand hidden on the current tier (MediaConvert Basic's
 *    Professional add-ons), or one mapping variant of a line another map serves
 *    (Bedrock's Marketplace model price against the first-party map).
 *
 * A silent zero used to become a receipt that looked plausible and a coverage
 * row that looked proved; live either charges a figure or refuses to price.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTemplate } from "../src/engine/template.ts";
import { MissingPriceError } from "../src/data/pricing.ts";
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

test("case 2: singlePricePoint names the meter, component, and region when the map lacks the meter", () => {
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
  const error = catchError(() => evaluate(definition, prices));
  assert.equal(error.name, "MissingPriceError");
  assert.ok(error instanceof MissingPriceError);
  const missing = error as MissingPriceError & {
    componentId?: string;
    serviceCode?: string;
    templateId?: string;
  };
  assert.equal(missing.meter, "Storage ONTAP");
  assert.equal(missing.region, OHIO);
  assert.equal(missing.mappingDefinition, "test");
  assert.equal(missing.componentId, "backupWarmPrice");
  assert.equal(missing.serviceCode, "test");
  assert.equal(missing.templateId, "t");
  assert.match(error.message, /component "backupWarmPrice" in test\/t requires it/);
});

test("case 2: pricingComboV2 refuses a composed meter the region does not carry", () => {
  // This is the silent zero the old engine billed: the composed name is a real
  // meter name, the map loaded, and the map simply does not carry it.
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
  const error = catchError(() => evaluate(definition, prices));
  assert.equal(error.name, "MissingPriceError");
  assert.match(error.message, /no price for metered unit "DataProcessedReservedMbps1Yr"/);
  assert.match(error.message, /component "price" in test\/t requires it/);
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

test("case 3 stays narrow: the same shape fails closed when the operand is present", () => {
  // With the add-on dropdown visible the composed name is complete, so an
  // absent meter is a real missing price again.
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
  const error = catchError(() => evaluate(definition, prices));
  assert.equal(error.name, "MissingPriceError");
  assert.match(error.message, /no price for metered unit "Dolby Vision 4K Transcode minute"/);
});
