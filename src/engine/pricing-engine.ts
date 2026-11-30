import { EngineError } from "./errors.ts";
import { MissingPriceError, type PriceResolver } from "../data/pricing.ts";
import type { Component } from "../data/definitions.ts";
import { liveZeroMeter } from "./live-zero-meters.ts";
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
   * Every component in the template, in declaration order. Price lines that
   * live splits across mappings (Bedrock's first-party vs Marketplace model
   * price) are recognised by comparing against this list.
   */
  components?: readonly Component[];
  /**
   * Component ids whose string value is an incomplete composed meter name,
   * because an operand was absent from state by design (a dropdown hidden on
   * the current tier). Live composes the same malformed name and bills 0.
   */
  incompleteValues?: ReadonlySet<string>;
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
 * that asked for the meter so the blocked row says what to fix. A silent zero
 * here used to become a receipt that looked plausible and a row that looked
 * proved. Live falls back to 0 for an absent meter, so the zeros this engine
 * keeps are the ones live's own lookup produces and the report labels them:
 * the receipt-backed entries in `LIVE_ZERO_METERS`, a variant line another map
 * serves, a name composed from an operand hidden on this tier, and a
 * `tieredPricing` tier the region's map does not carry.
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
 * always wins and a receipt-backed exemption goes inert as soon as the meter is
 * loaded (`analysis/W20_PRICE_DATA_GAPS.md`).
 */
export function zeroSubstitution(
  reason: ZeroSubstitutionReason,
  meter: string,
  mapping: string,
  component: Component,
  context: PricingContext,
  receipt?: string
): number {
  context.onZero?.({
    reason,
    serviceCode: context.serviceCode,
    componentId: component.id,
    region: context.regionName,
    meter,
    mapping,
    ...(receipt === undefined ? {} : { receipt }),
  });
  return 0;
}

/** The receipt-backed live zero for an absent meter, or undefined. */
export function exemptZeroSubstitution(
  meter: string,
  mapping: string,
  component: Component,
  context: PricingContext
): number | undefined {
  const entry = liveZeroMeter(mapping, meter);
  if (!entry) return undefined;
  return zeroSubstitution("exempt-live-zero", meter, mapping, component, context, entry.receipt);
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
function meteredUnitFor(
  component: Component,
  context: PricingContext
): { meter: string; composedFrom?: string } {
  const meteredUnit = component["meteredUnit"];
  if (typeof meteredUnit === "string") return { meter: meteredUnit };
  if (typeof meteredUnit === "object" && meteredUnit !== null) {
    const record = meteredUnit as Record<string, unknown>;
    const originalId = record["originalId"];
    if (typeof originalId === "string" && originalId !== "") {
      const referenced = context.get(originalId);
      if (typeof referenced === "string" && referenced !== "") {
        return { meter: referenced, composedFrom: originalId };
      }
      throw new EngineError(
        `pricing component "${component.id}" needs component "${originalId}" ` +
          `to select a metered unit`,
        "MISSING_INPUT",
        { componentId: component.id, referencedId: originalId }
      );
    }
    const regional = record[context.regionCode];
    if (typeof regional === "string" && regional !== "") return { meter: regional };
    const allRegions = record["allRegions"];
    if (typeof allRegions === "string" && allRegions !== "") return { meter: allRegions };
  }
  throw new EngineError(
    `pricing component "${component.id}" has no metered unit for ${context.regionCode}`,
    "BAD_DEFINITION",
    { componentId: component.id }
  );
}

/**
 * Identity of one *price line*. Live declares the same line more than once when
 * the price can come from more than one mapping: Bedrock's model price exists
 * once for first-party models and once for the Marketplace catalog, with the
 * same label and the same selected-model refer, and the model the user picked
 * is carried by exactly one of the two regional maps.
 */
function priceLineKey(component: Component): string | undefined {
  const label = component["label"];
  if (typeof label !== "string" || label === "") return undefined;
  const refers = Array.isArray(component["refers"])
    ? (component["refers"] as Array<Record<string, unknown>>)
    : [];
  const refer = refers
    .map((entry) => (typeof entry["variableId"] === "string" ? entry["variableId"] : ""))
    .join(",");
  return `${component.subType ?? ""}|${label}|${refer}`;
}

/**
 * Whether this component is one mapping variant of a price line that the
 * definition also declares against a different mapping.
 *
 * `true` means the component is not applicable when its own map lacks the
 * meter: live resolves the same line from whichever variant map carries the
 * selected value and bills the other one at 0, because the buyer chose the
 * variant (a Marketplace model, say) and the first-party meter does not exist
 * for it. That is the "not applicable" case, not a missing price.
 */
export function isVariantPriceLine(component: Component, context: PricingContext): boolean {
  const own = component["mappingDefinitionName"];
  const key = priceLineKey(component);
  if (key === undefined || typeof own !== "string") return false;
  return (context.components ?? []).some(
    (other) =>
      other !== component &&
      other["mappingDefinitionName"] !== own &&
      priceLineKey(other) === key
  );
}

/**
 * Resolve a `singlePricePoint` price.
 *
 * Live reads the meter out of the regional map and falls back to 0 when the
 * map does not carry it (`n = a[o] ? a[o] : 0; if (!n) return {value: 0}`,
 * `analysis/bundle.js` offset 497900). That fallback is what makes a dangling
 * meter look priced, so this engine now distinguishes the three cases instead:
 *
 * 1. the meter is present (including a `0` price) - its price is the answer;
 * 2. the meter is absent from the loaded region - this is a missing price, and
 *    the error names the meter, the component, and the region;
 * 3. the component is one variant of a line another mapping serves, or its
 *    name was composed from an operand hidden on this tier - not applicable
 *    here, so 0 with a reported substitution rather than an error.
 *
 * A mapping that never loaded its region is a data gap rather than a live zero,
 * so that still fails closed.
 */
export function singlePricePoint(component: Component, context: PricingContext): number {
  const { meter, composedFrom } = meteredUnitFor(component, context);
  const magic = magicPrice(meter);
  if (magic !== undefined) return magic;
  const mapping = mappingName(component);
  if (context.prices.meters(mapping) === undefined) {
    throw missingMeter(meter, mapping, component, context);
  }
  if (!context.prices.has(mapping, meter)) {
    const liveZero = exemptZeroSubstitution(meter, mapping, component, context);
    if (liveZero !== undefined) return liveZero;
    if (isVariantPriceLine(component, context)) {
      return zeroSubstitution("variant-mapping", meter, mapping, component, context);
    }
    if (composedFrom !== undefined && context.incompleteValues?.has(composedFrom)) {
      return zeroSubstitution("hidden-operand", meter, mapping, component, context);
    }
    throw missingMeter(meter, mapping, component, context);
  }
  return context.prices.requirePrice(mapping, meter);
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
