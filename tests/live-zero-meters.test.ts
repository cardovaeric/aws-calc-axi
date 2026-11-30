/**
 * The receipt-backed live-zero exemptions.
 *
 * `src/engine/live-zero-meters.ts` records meters that live really does bill at
 * 0 even though the loaded regional map lacks them. Those entries are observations
 * with a receipt behind each one, not inferences, and they only ever apply once
 * the lookup missed - a present price always wins. Every firing is reported as
 * an `exempt-live-zero` zero substitution, so a priced row says
 * `substituted:N` instead of reading as clean.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateTemplate } from "../src/engine/template.ts";
import { LIVE_ZERO_METERS, liveZeroMeter } from "../src/engine/live-zero-meters.ts";
import type { Component, ServiceDefinition } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const OHIO = "US East (Ohio)";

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

function evaluate(definition: ServiceDefinition, prices = resolverFor({})) {
  return evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: OHIO,
    prices,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
}

function singlePricePoint(
  mapping: string,
  meter: string
): ServiceDefinition {
  return templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "linePrice",
        mappingDefinitionName: mapping,
        meteredUnit: { allRegions: meter },
      } as unknown as Component,
    ],
  });
}

/**
 * A card live would render. The card strategies hide a card whose only metered
 * unit is absent, so a second present meter keeps the card visible and the
 * missing-price path (the subject of these tests) reachable.
 */
function visibleCard(mapping: string, meter: string): ServiceDefinition {
  const definition = singlePricePoint(mapping, meter);
  const card = definition.templates?.[0]?.cards?.[0];
  card?.inputSection?.components?.push({
    type: "pricing",
    subType: "singlePricePoint",
    id: "presentLine",
    mappingDefinitionName: mapping,
    meteredUnit: { allRegions: "Some Other Meter" },
  } as unknown as Component);
  return definition;
}

/** A loaded region whose map is present but lacks `meter`. */
function mapWithout(mapping: string, meter: string, price?: string) {
  return resolverFor({
    [mapping]: {
      regions: {
        [OHIO]:
          price === undefined
            ? { "Some Other Meter": { price: "1" } }
            : { [meter]: { price } },
      },
    },
  });
}

test("every exemption cites a receipt that passes", () => {
  assert.ok(LIVE_ZERO_METERS.length > 0);
  for (const entry of LIVE_ZERO_METERS) {
    const receipt = JSON.parse(readFileSync(join(ROOT, entry.receipt), "utf8")) as {
      verdict?: string;
      oracle?: { verdict?: string };
    };
    // No receipt, no exemption: a zero is only kept when live was observed
    // rendering the same total without the meter.
    assert.equal(receipt.verdict, "pass", `${entry.receipt} for ${entry.meter}`);
    if (receipt.oracle) {
      assert.equal(receipt.oracle.verdict, "pass", `${entry.receipt} oracle for ${entry.meter}`);
    }
  }
});

for (const entry of LIVE_ZERO_METERS) {
  test(`exemption bills 0 for ${entry.mapping}: ${entry.meter.slice(0, 60)}`, () => {
    const result = evaluate(singlePricePoint(entry.mapping, entry.meter), mapWithout(entry.mapping, entry.meter));
    assert.equal(result.values.get("linePrice"), 0);
    const fired = result.zeroSubstitutions;
    assert.equal(fired.length, 1);
    assert.equal(fired[0]?.reason, "exempt-live-zero");
    assert.equal(fired[0]?.meter, entry.meter);
    assert.equal(fired[0]?.mapping, entry.mapping);
    assert.equal(fired[0]?.componentId, "linePrice");
    assert.equal(fired[0]?.serviceCode, "test");
    assert.equal(fired[0]?.region, OHIO);
    assert.equal(fired[0]?.receipt, entry.receipt);
  });
}

test("an exemption never outranks a present price", () => {
  for (const entry of LIVE_ZERO_METERS) {
    const result = evaluate(
      singlePricePoint(entry.mapping, entry.meter),
      mapWithout(entry.mapping, entry.meter, "7.5")
    );
    assert.equal(result.values.get("linePrice"), 7.5, entry.meter);
    assert.deepEqual(result.zeroSubstitutions, [], entry.meter);
  }
});

test("the exemption matches the exact meter, so a neighbour licence string still fails closed", () => {
  const licence =
    "Application Bundle Standard Plus License Included Windows Server 2019 Basic utilities plus 64bit Office 2021 Pro Plus AlwaysOn";
  assert.equal(liveZeroMeter("workspaces", licence), undefined);
  const result = () => evaluate(visibleCard("workspaces", licence), mapWithout("workspaces", licence));
  assert.throws(result, /no price for metered unit "Application Bundle Standard Plus/);
});

test("the exemption is scoped to its mapping", () => {
  const entry = LIVE_ZERO_METERS[0];
  assert.ok(entry);
  assert.equal(liveZeroMeter("other-mapping", entry.meter), undefined);
  assert.throws(
    () => evaluate(visibleCard("other-mapping", entry.meter), mapWithout("other-mapping", entry.meter)),
    /no price for metered unit/
  );
});

test("an unlisted absent meter still fails closed, so the list cannot hide new zeros", () => {
  const result = () =>
    evaluate(visibleCard("mediaconnect", "DataProcessedReserved50Mbps1Yr"), mapWithout("mediaconnect", "DataProcessedReserved50Mbps1Yr"));
  assert.throws(result, /no price for metered unit "DataProcessedReserved50Mbps1Yr"/);
});

test("pricingComboV2 fires the same exemptions on composed meters", () => {
  const entry = LIVE_ZERO_METERS.find((candidate) => candidate.mapping === "mediaconnect");
  assert.ok(entry);
  const definition = templateFor({
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "DataProcessedReserved0Mbps1Yr" }],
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
  const result = evaluate(definition, mapWithout("mediaconnect", entry.meter));
  assert.equal(result.values.get("price"), 0);
  assert.equal(result.zeroSubstitutions.length, 1);
  assert.equal(result.zeroSubstitutions[0]?.reason, "exempt-live-zero");
  assert.equal(result.zeroSubstitutions[0]?.receipt, entry.receipt);
});

test("the exemption fires only once per priced component, and the collector counts each firing", () => {
  const entry = LIVE_ZERO_METERS[0];
  assert.ok(entry);
  const definition = templateFor({
    inputs: [
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "first",
        mappingDefinitionName: entry.mapping,
        meteredUnit: { allRegions: entry.meter },
      } as unknown as Component,
      {
        type: "pricing",
        subType: "singlePricePoint",
        id: "second",
        mappingDefinitionName: entry.mapping,
        meteredUnit: { allRegions: entry.meter },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, mapWithout(entry.mapping, entry.meter));
  assert.deepEqual(
    result.zeroSubstitutions.map((fired) => fired.componentId),
    ["first", "second"]
  );
  assert.deepEqual(
    result.zeroSubstitutions.map((fired) => fired.reason),
    ["exempt-live-zero", "exempt-live-zero"]
  );
});

test("a hidden component consumes no exemption", () => {
  const entry = LIVE_ZERO_METERS[0];
  assert.ok(entry);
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
        id: "linePrice",
        mappingDefinitionName: entry.mapping,
        meteredUnit: { allRegions: entry.meter },
        displayIf: { "==": [{ type: "component", id: "tier" }, "Professional"] },
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, mapWithout(entry.mapping, entry.meter));
  assert.deepEqual(result.zeroSubstitutions, []);
});
