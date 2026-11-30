import { fetchCachedJson, type CacheOptions } from "../cache.ts";
import { pricingUrl } from "../endpoints.ts";
import type { MappingDefinition } from "./definitions.ts";

export interface PriceRecord {
  price: string;
  rateCode?: string;
  RegionlessRateCode?: string;
  /** Tiered data transfer meters carry an explicit range in GB. */
  StartingRange?: string;
  EndingRange?: string;
  /** Data transfer meters name their source or destination location. */
  "To Location"?: string;
  "From Location"?: string;
}

export interface PricingFile {
  manifest?: {
    serviceId?: string;
    currencyCode?: string;
    hawkFilePublicationDate?: string;
    source?: string;
    [key: string]: unknown;
  };
  sets?: Record<string, unknown>;
  regions: Record<string, Record<string, PriceRecord>>;
  /**
   * Meters the file carries outside any region (`Any`, ``, `all`, ...). Live
   * keeps these as `globalPrices` and falls back to them whenever the selected
   * region has no bucket *or* no such meter, so a region-less price file still
   * prices in every region. `analysis/bundle.js` offset 1492106 splits the
   * file into `{globalPrices, regionalPrices, nonRegionalPrices}` and the
   * lookup is `pricingData = regions[region] || mergedNonRegion` (offset
   * 895352). Filled by `mergeNonRegionPrices`.
   */
  globalPrices?: Record<string, PriceRecord>;
}

export class MissingPriceError extends Error {
  readonly meter: string;
  readonly region: string;
  readonly mappingDefinition: string;

  constructor(meter: string, region: string, mappingDefinition: string) {
    super(
      `no price for metered unit "${meter}" in ${region} ` +
        `(mapping definition "${mappingDefinition}")`
    );
    this.name = "MissingPriceError";
    this.meter = meter;
    this.region = region;
    this.mappingDefinition = mappingDefinition;
  }
}

const memo = new Map<string, PricingFile>();

/** Pricing files can carry region-less meters under one of these keys. */
const NON_REGION_KEYS = ["Any", "any", "", "all", "All", "All regions"];

/**
 * Merge region-less meters into every regional price map, exactly as the live
 * data loader does. Without this, meters like CloudWatch's tiered request price
 * look missing in a region that actually inherits them.
 *
 * The merged bucket is also kept as `globalPrices`, because a file may carry
 * *only* region-less meters (`ivs`, `codecommit`, `budgets`, ...). Live keeps
 * `globalPrices` separate and falls back to it when `regions[region]` is
 * absent, which is what prices those services in a region. Merging into the
 * existing regional keys alone would leave every region empty for such a file.
 */
export function mergeNonRegionPrices(file: PricingFile): PricingFile {
  const regions = file.regions ?? {};
  let shared: Record<string, PriceRecord> = {};
  for (const key of NON_REGION_KEYS) {
    const bucket = regions[key];
    if (bucket) shared = { ...shared, ...bucket };
  }
  // An empty bucket is live's `null` fallback (`c.b` in the bundle returns
  // null when no region-less key carries anything), so leave it unset and let
  // a file with no prices at all (the retired elasticip map) stay unpriced.
  if (Object.keys(shared).length === 0) return file;

  const merged: Record<string, Record<string, PriceRecord>> = {};
  for (const [region, prices] of Object.entries(regions)) {
    merged[region] = NON_REGION_KEYS.includes(region) ? prices : { ...shared, ...prices };
  }
  return { ...file, regions: merged, globalPrices: shared };
}

/** The bucket live prices `regionName` from: its own meters, else the global ones. */
function regionBucket(
  file: PricingFile,
  regionName: string
): Record<string, PriceRecord> | undefined {
  return file.regions[regionName] ?? file.globalPrices;
}

export async function loadMapping(
  mapping: MappingDefinition,
  currency: string,
  options: CacheOptions = {}
): Promise<PricingFile> {
  const url = pricingUrl(mapping.mappingDefinitionURL, currency);
  const cached = memo.get(url);
  if (cached) return cached;
  const file = await fetchCachedJson<PricingFile>(url, options);
  if (!file || typeof file.regions !== "object" || file.regions === null) {
    throw new Error(`pricing file ${url} has no regions`);
  }
  const merged = mergeNonRegionPrices(file);
  memo.set(url, merged);
  return merged;
}

export function clearPricingMemo(): void {
  memo.clear();
}

export interface PriceContext {
  currency: string;
  regionName: string;
  mappings: Map<string, PricingFile>;
  mappingByName: Map<string, MappingDefinition>;
}

export interface PriceResolver {
  /** Resolve a metered unit price, or undefined when the unit is absent. */
  price(mappingDefinitionName: string, meteredUnit: string): number | undefined;
  /** Resolve or throw. Use when a visible component genuinely needs the price. */
  requirePrice(mappingDefinitionName: string, meteredUnit: string): number;
  /** Whether a metered unit exists in this region (drives displayIf `exists`). */
  has(mappingDefinitionName: string, meteredUnit: string): boolean;
  /** Raw price record, for definitions that read a non-price field. */
  record(mappingDefinitionName: string, meteredUnit: string): PriceRecord | undefined;
  /** Every meter in this region, for definition-driven pricing pipelines. */
  meters(mappingDefinitionName: string): Record<string, PriceRecord> | undefined;
  regionName: string;
  currency: string;
}

export function createPriceResolver(context: PriceContext): PriceResolver {
  const lookup = (mappingDefinitionName: string, meteredUnit: string): PriceRecord | undefined => {
    const file = context.mappings.get(mappingDefinitionName);
    if (!file) {
      throw new Error(
        `pricing mapping "${mappingDefinitionName}" was not loaded; ` +
          `add it to the definition's mappingDefinitions`
      );
    }
    // Live falls back to the region-less bucket: `pricingData = regions[d] ||
    // mergedNonRegion` (`analysis/bundle.js` offset 895352). Files whose only
    // bucket is `Any` or `""` (ivs, codecommit, budgets) price through it.
    return regionBucket(file, context.regionName)?.[meteredUnit];
  };

  return {
    regionName: context.regionName,
    currency: context.currency,
    price(mappingDefinitionName, meteredUnit) {
      const record = lookup(mappingDefinitionName, meteredUnit);
      if (!record) return undefined;
      const value = Number(record.price);
      return Number.isFinite(value) ? value : undefined;
    },
    requirePrice(mappingDefinitionName, meteredUnit) {
      const value = this.price(mappingDefinitionName, meteredUnit);
      if (value === undefined) {
        throw new MissingPriceError(meteredUnit, context.regionName, mappingDefinitionName);
      }
      return value;
    },
    has(mappingDefinitionName, meteredUnit) {
      return lookup(mappingDefinitionName, meteredUnit) !== undefined;
    },
    record(mappingDefinitionName, meteredUnit) {
      return lookup(mappingDefinitionName, meteredUnit);
    },
    meters(mappingDefinitionName) {
      const file = context.mappings.get(mappingDefinitionName);
      if (!file) {
        throw new Error(
          `pricing mapping "${mappingDefinitionName}" was not loaded; ` +
            `add it to the definition's mappingDefinitions`
        );
      }
      // Undefined only when the file carries neither this region nor a
      // region-less bucket, which is the "mapping never had this region" data
      // gap the pricing paths fail closed on.
      return regionBucket(file, context.regionName);
    },
  };
}

/** Load every mapping definition a service declares. */
export async function loadServiceMappings(
  mappings: MappingDefinition[],
  currency: string,
  options: CacheOptions = {}
): Promise<{ mappings: Map<string, PricingFile>; mappingByName: Map<string, MappingDefinition> }> {
  const loaded = await Promise.all(
    mappings.map(async (mapping) => ({
      mapping,
      file: await loadMapping(mapping, currency, options),
    }))
  );
  return {
    mappings: new Map(loaded.map(({ mapping, file }) => [mapping.mappingDefinitionName, file])),
    mappingByName: new Map(loaded.map(({ mapping }) => [mapping.mappingDefinitionName, mapping])),
  };
}
