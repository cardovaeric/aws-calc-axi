import { EngineError } from "./errors.ts";
import { MissingPriceError, type PriceResolver } from "../data/pricing.ts";
import type { Component } from "../data/definitions.ts";
import type { ZeroSubstitution, ZeroSubstitutionReason } from "./zero-substitutions.ts";

export interface TierDefinition {
  startOfTier: number;
  endOfTier: number;
  meteredUnit: string;
}

export interface Tier {
  startOfTier: number;
  endOfTier: number;
  price: number;
}

/** Metered unit labels the live engine resolves without a price file. */
export const MAGIC_PRICES: Record<string, number> = {
  "[ZERO_COST]": 0,
};

export function magicPrice(label: string): number | undefined {
  return Object.hasOwn(MAGIC_PRICES, label) ? MAGIC_PRICES[label] : undefined;
}

export interface PricingContext {
  regionCode: string;
  regionName: string;
  prices: PriceResolver;
  get(componentId: string): unknown;
  serviceCode: string;
  templateId?: string;
  /**
   * Called for every meter the engine priced at 0 through a live-matching
   * fallback. The collector puts them in the evaluated service so the tracker
   * and `cost --full` show `substituted:N`: a known zero, not a silent one.
   */
  onZero?: (substitution: ZeroSubstitution) => void;
}

/**
 * A metered unit the loaded price data does not carry.
 *
 * Keeps the loader's missing-price class and message prefix (the tracker maps
 * `MissingPriceError` to `missing-price`), and adds the component and service
 * that asked for the meter. It is raised only for our own data gaps - a mapping
 * or region bucket that never loaded - because live has a map for the region it
 * renders. An absent key inside a loaded bucket is live's own zero and prices
 * through `zeroSubstitution` instead.
 */
export class MissingMeterPriceError extends MissingPriceError {
  readonly componentId: string;
  readonly serviceCode: string;
  readonly templateId?: string;

  constructor(
    meter: string,
    region: string,
    mapping: string,
    details: { componentId: string; serviceCode: string; templateId?: string | undefined }
  ) {
    super(meter, region, mapping);
    // `scripts/coverage-runtime.ts` classifies by name, so this stays
    // "MissingPriceError" rather than the subclass name.
    this.name = "MissingPriceError";
    this.componentId = details.componentId;
    this.serviceCode = details.serviceCode;
    if (details.templateId !== undefined) this.templateId = details.templateId;
    this.message =
      `no price for metered unit "${meter}" in ${region} (mapping definition "${mapping}"); ` +
      `component "${details.componentId}" in ${details.serviceCode}` +
      `${details.templateId ? `/${details.templateId}` : ""} requires it`;
  }
}

function missingMeter(
  meter: string,
  mapping: string,
  component: Component,
  context: PricingContext
): MissingMeterPriceError {
  return new MissingMeterPriceError(meter, context.regionName, mapping, {
    componentId: component.id,
    serviceCode: context.serviceCode,
    ...(context.templateId === undefined ? {} : { templateId: context.templateId }),
  });
}

/**
 * Price an absent meter at 0 the way live does, and record the substitution.
 *
 * Callers run this only after the regional lookup missed, so a present price
 * always wins. Live has no exemption list: `map[meter] || 0` is the whole rule
 * (bundle offset 497900 for `singlePricePoint`, 2823503 for a tier).
 */
export function zeroSubstitution(
  reason: ZeroSubstitutionReason,
  meter: string,
  mapping: string,
  component: Component,
  context: PricingContext
): number {
  context.onZero?.({
    reason,
    serviceCode: context.serviceCode,
    componentId: component.id,
    region: context.regionName,
    meter,
    mapping,
  });
  return 0;
}

function mappingName(component: Component): string {
  const name = component["mappingDefinitionName"];
  if (typeof name !== "string" || name === "") {
    throw new EngineError(
      `pricing component "${component.id}" has no mappingDefinitionName`,
      "BAD_DEFINITION",
      { componentId: component.id }
    );
  }
  return name;
}

/** Resolve the metered unit label for this region (or another component's value). */
function meteredUnitFor(component: Component, context: PricingContext): string {
  const meteredUnit = component["meteredUnit"];
  if (typeof meteredUnit === "string") return meteredUnit;
  if (typeof meteredUnit === "object" && meteredUnit !== null) {
    const record = meteredUnit as Record<string, unknown>;
    const originalId = record["originalId"];
    if (typeof originalId === "string" && originalId !== "") {
      const referenced = context.get(originalId);
      if (typeof referenced === "string" && referenced !== "") return referenced;
      throw new EngineError(
        `pricing component "${component.id}" needs component "${originalId}" ` +
          `to select a metered unit`,
        "MISSING_INPUT",
        { componentId: component.id, referencedId: originalId }
      );
    }
    const regional = record[context.regionCode];
    if (typeof regional === "string" && regional !== "") return regional;
    const allRegions = record["allRegions"];
    if (typeof allRegions === "string" && allRegions !== "") return allRegions;
  }
  throw new EngineError(
    `pricing component "${component.id}" has no metered unit for ${context.regionCode}`,
    "BAD_DEFINITION",
    { componentId: component.id }
  );
}

/**
 * The record column live reads a `singlePricePoint` price from.
 *
 * Live resolves a column key once and uses it everywhere a price record is
 * read (`analysis/bundle.js` offset 2991348, the maths path, and 498506, the
 * editor recompute):
 *
 *   d = (key, variableKeyId) => {
 *     let field = key || "price";
 *     if (variableKeyId && !isMagicWord(variableKeyId)) {
 *       field = calculationComponents[variableKeyId].value.selectedId
 *             || calculationComponents[variableKeyId].value;
 *     }
 *     return field;
 *   }
 *
 * `key` is a literal column name (`Job Fee`), `variableKeyId` is the id of a
 * component whose selected value names the column, and neither means the
 * ordinary `price` field (so this returns `"price"`). When `variableKeyId` is
 * declared but has no value, live drops the literal `key` too and reads
 * `record[undefined]`: the editor falls back to `price`, while the composed
 * path reads 0. Returning undefined marks that unresolved case; the
 * singlePricePoint resolver turns it into `price`, and pricingComboV2 turns it
 * into 0.
 */
export function priceColumn(
  source: { [field: string]: unknown },
  get: (componentId: string) => unknown
): string | undefined {
  const variableKeyId = source["variableKeyId"];
  if (
    typeof variableKeyId === "string" &&
    variableKeyId !== "" &&
    magicPrice(variableKeyId) === undefined
  ) {
    const selected = get(variableKeyId);
    return typeof selected === "string" && selected !== "" ? selected : undefined;
  }
  const key = source["key"];
  return typeof key === "string" && key !== "" ? key : "price";
}

/**
 * Resolve a `singlePricePoint` price the way live does.
 *
 * Live reads the meter out of the regional map and falls back to 0 when the
 * map does not carry it: `n = a[o] ? a[o] : 0; if (!n) return {value: 0}`
 * (`analysis/bundle.js` offset 497900). `analysis/W22_PRICE_DATA.md` lists nine
 * live-verified lines that keep their card visible through sibling meters, lack
 * the key, and render 0. So the three cases are:
 *
 * 1. the meter is present, including a `0` price - its price is the answer;
 * 2. the meter is absent from a loaded region bucket - live bills 0, and the
 *    zero is recorded as a substitution so the row says `substituted:N`;
 * 3. the component is hidden by `displayIf` - it is never evaluated.
 *
 * A present meter is read through `priceColumn`: a declared `key` (Snowball's
 * `Job Fee`) is the amount, and `price` is only the fallback. Billing the
 * placeholder `1.0000000000` in the `price` field was the W27 defect.
 *
 * A mapping or region bucket that never loaded is our data gap, not live's
 * zero, so that still fails closed.
 */
export function singlePricePoint(component: Component, context: PricingContext): number {
  const meter = meteredUnitFor(component, context);
  const magic = magicPrice(meter);
  if (magic !== undefined) return magic;
  const mapping = mappingName(component);
  if (context.prices.meters(mapping) === undefined) {
    throw missingMeter(meter, mapping, component, context);
  }
  if (!context.prices.has(mapping, meter)) {
    return zeroSubstitution("absent-meter", meter, mapping, component, context);
  }
  return context.prices.requirePrice(
    mapping,
    meter,
    priceColumn(component, context.get)
  );
}

/** Resolve a `tieredPricing` component into concrete tiers with regional prices. */
export function resolveTiers(component: Component, context: PricingContext): Tier[] {
  const tiers = component["tiers"];
  if (typeof tiers !== "object" || tiers === null) {
    throw new EngineError(`tiered pricing "${component.id}" has no tiers`, "BAD_DEFINITION", {
      componentId: component.id,
    });
  }
  const record = tiers as Record<string, unknown>;
  const regional = record[context.regionCode];
  const selected = Array.isArray(regional) ? regional : record["allRegions"];
  if (!Array.isArray(selected)) {
    throw new EngineError(
      `tiered pricing "${component.id}" has no tiers for ${context.regionCode}`,
      "BAD_DEFINITION",
      { componentId: component.id }
    );
  }
  const mapping = mappingName(component);
  // A region the map never loaded is a data gap, not live's zero: live has a
  // price map for the region it is rendering. `singlePricePoint` draws the same
  // line, and `analysis/W20_PRICE_DATA_GAPS.md` keeps it for tiers too.
  const regionLoaded = context.prices.meters(mapping) !== undefined;
  return selected.map((entry) => {
    const tier = entry as TierDefinition;
    if (!tier || typeof tier.meteredUnit !== "string") {
      throw new EngineError(
        `tiered pricing "${component.id}" has a tier without a meteredUnit`,
        "BAD_DEFINITION",
        { componentId: component.id }
      );
    }
    if (!regionLoaded) {
      throw missingMeter(tier.meteredUnit, mapping, component, context);
    }
    // Live never checks whether a tier meter exists: the tier keeps its shape
    // and is priced at 0 (bundle offset 2823503). The tiered cost walk then
    // contributes nothing for that band, which is why the five services in
    // analysis/W20_PRICE_DATA_GAPS.md price at live's figures instead of
    // failing. The substitution is reported, not hidden.
    const price = context.prices.has(mapping, tier.meteredUnit)
      ? context.prices.requirePrice(mapping, tier.meteredUnit)
      : zeroSubstitution("tier-fallback", tier.meteredUnit, mapping, component, context);
    return {
      startOfTier: Number(tier.startOfTier),
      endOfTier: Number(tier.endOfTier),
      price,
    };
  });
}

/**
 * Tiered cost from the live engine: walk tiers in order, bill the slice of the
 * input that falls in each tier, and sum. A tier with `endOfTier: -1` is open
 * ended.
 */
export function tieredCost(tiers: Tier[], input: number): number {
  let total = 0;
  tiers.forEach((tier, index) => {
    const { startOfTier, endOfTier, price } = tier;
    let amount = 0;
    if (index === 0) {
      const tierSize = endOfTier === -1 ? Number.POSITIVE_INFINITY : endOfTier - startOfTier;
      amount = Math.max(Math.min(tierSize, input), 0);
    } else {
      const previous = tiers[index - 1];
      const previousEnd = previous ? previous.endOfTier : 0;
      if (endOfTier !== -1) {
        amount = Math.max(Math.min(endOfTier - previousEnd, input - previousEnd), 0);
      } else {
        amount = Math.max(input - previousEnd, 0);
      }
    }
    total += amount * price;
  });
  return total;
}
