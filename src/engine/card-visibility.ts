import type { Card, Component } from "../data/definitions.ts";
import type { PriceResolver } from "../data/pricing.ts";
import { liveZeroMeter } from "./live-zero-meters.ts";
import { magicPrice } from "./pricing-engine.ts";

/**
 * Live's card visibility rule, which is a *strategy chain*, not a simple
 * "hide when any meter is missing" test.
 *
 * `analysis/bundle.js` offset 2942150 declares the strategies and applies the
 * first whose criteria match (`S.find(...)`), then
 * `displayIf && strategy.shouldDisplay(...)` decides whether the card renders:
 *
 * 1. ColumnFormIPM Strategy - a card with a `columnFormIPM` input displays iff
 *    its PLC_2.0 map lists the region in `availableLocation`. `src/data/
 *    column-form.ts` already applies that gate by failing closed, so the card
 *    is never hidden for price reasons here.
 * 2. Single Metered Unit Strategy - exactly one metered unit on the card
 *    displays iff that unit has a price.
 * 3. Multiple Metered Unit Strategy - more than one unit displays iff at least
 *    one of them has a price.
 * 4. Default Strategy - no metered units, always displays.
 *
 * The metered units a card contributes are its `singlePricePoint` meters
 * (`meteredUnit[regionCode] || meteredUnit.allRegions`) and every
 * `tieredPricing` tier meter (`tiers[regionCode] || tiers.allRegions`). The
 * policy applies to cards only; the `backwardCompatibility.hideCardWhenMissing`
 * flag belongs to the legacy `hideCard` helper and the strategy chain ignores
 * it.
 *
 * The distinction matters:
 *
 * - FSx backup cards carry exactly one meter (`Storage ONTAP`,
 *   `Storage OpenZFS`, `Backup storage Windows`,
 *   `Per GB-Mo Persistent Lustre Storage with Throughput Capacity`) that the
 *   `fsx` map does not carry anywhere, so live hides the card and renders the
 *   service with no inputs and 0.00.
 * - IoT LoRaWAN's Messaging card carries the three `LoRaWAN Messages *` tiers,
 *   none of which the `iot` map still carries, so it is hidden; its Device
 *   Location card is hidden in us-east-2 the same way.
 * - A Workspaces configuration card carries thirteen units and only one of
 *   them (`Application Bundle Performance Plus License BYOL Windows Office
 *   2019 AlwaysOn`) is absent in us-east-2, so the Multiple strategy keeps the
 *   card visible. Treating "any missing meter" as "hide the card" hid a card
 *   live prices.
 *
 * One exception to the strategy chain: `src/engine/live-zero-meters.ts` records
 * meters live was *observed* billing at 0 with a passing receipt. That is
 * stronger evidence than this rule's inference, so an exempted meter counts as
 * present for the visibility decision and its card stays open.
 *
 * Known remaining difference: live also folds in metered units from a
 * `pricingComboV2` dependency trace when that trace resolves statically. A card
 * whose only pricing is a `pricingComboV2` therefore has an empty unit set for
 * us and falls to the Default strategy (always show). No card in the 441
 * catalog definitions reaches a statically-resolvable single meter this way, so
 * the difference is latent rather than observed.
 */
export function cardHiddenForMissingPrices(
  card: Card,
  regionCode: string,
  prices: PriceResolver
): boolean {
  const components = card.inputSection?.components ?? [];
  // Strategy 1: the column form owns the region gate (and fails closed rather
  // than hiding), so its card never hides for price reasons.
  if (components.some((component) => component["subType"] === "columnFormIPM")) return false;

  const units = meteredUnits(components, regionCode);
  const mappings = new Set([...units.values()].map((meter) => meter.mapping));
  // A mapping that never loaded this region is a data gap, not a live absence:
  // keep the card so the pricing path fails closed with a named meter instead
  // of the card silently vanishing from a service live would render.
  for (const mapping of mappings) {
    if (prices.meters(mapping) === undefined) return false;
  }
  if (units.size === 1) {
    const [only] = [...units.values()];
    return !hasPrice(only as GatedMeter, mappings, prices);
  }
  if (units.size > 1) {
    return ![...units.values()].some((meter) => hasPrice(meter, mappings, prices));
  }
  return false;
}

interface GatedMeter {
  mapping: string;
  unit: string;
}

/** Every metered unit the card's single-price-point and tiered components name. */
function meteredUnits(components: Component[], regionCode: string): Map<string, GatedMeter> {
  const units = new Map<string, GatedMeter>();
  for (const component of components) {
    if (component["type"] !== "pricing") continue;
    const mapping = component["mappingDefinitionName"];
    if (typeof mapping !== "string" || mapping === "") continue;
    const subType = component["subType"];
    if (subType === "singlePricePoint") {
      const meter = singlePointMeter(component["meteredUnit"], regionCode);
      if (meter !== undefined) units.set(meter, { mapping, unit: meter });
    } else if (subType === "tieredPricing") {
      const tiers = component["tiers"];
      if (typeof tiers !== "object" || tiers === null) continue;
      const record = tiers as Record<string, unknown>;
      const regional = record[regionCode];
      const selected = Array.isArray(regional) ? regional : record["allRegions"];
      if (!Array.isArray(selected)) continue;
      for (const tier of selected) {
        const meter = meterOf(tier);
        if (meter !== undefined) units.set(meter, { mapping, unit: meter });
      }
    }
  }
  return units;
}

/**
 * Live reads the price out of `allMeteredUnits`, the union of the service's
 * mapping files for the region. This engine keeps per-component mappings, so
 * the check unions the mappings of the card's gated components - measured
 * across the catalog, no card's meter is carried by a different mapping only,
 * which makes the two sets identical here. A meter no mapping declares is
 * treated as present when it is a magic label the engine prices without a
 * file, because hiding that card would contradict `singlePricePoint`'s own
 * result.
 */
function hasPrice(meter: GatedMeter, mappings: Set<string>, prices: PriceResolver): boolean {
  if (magicPrice(meter.unit) !== undefined) return true;
  // A receipt-backed live zero means live rendered this card and billed the
  // meter at 0, so the card is not hidden for it.
  if (liveZeroMeter(meter.mapping, meter.unit) !== undefined) return true;
  for (const mapping of mappings) {
    if (prices.has(mapping, meter.unit)) return true;
  }
  return false;
}

/** `meteredUnit[regionCode] || meteredUnit.allRegions`, the live lookup. */
function singlePointMeter(meteredUnit: unknown, regionCode: string): string | undefined {
  if (typeof meteredUnit === "string") return meteredUnit;
  if (typeof meteredUnit !== "object" || meteredUnit === null) return undefined;
  const record = meteredUnit as Record<string, unknown>;
  const regional = record[regionCode];
  if (typeof regional === "string" && regional !== "") return regional;
  const allRegions = record["allRegions"];
  return typeof allRegions === "string" && allRegions !== "" ? allRegions : undefined;
}

function meterOf(tier: unknown): string | undefined {
  if (typeof tier !== "object" || tier === null) return undefined;
  const unit = (tier as Record<string, unknown>)["meteredUnit"];
  return typeof unit === "string" ? unit : undefined;
}
