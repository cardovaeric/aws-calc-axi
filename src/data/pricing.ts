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
  /**
   * A row can carry its real amount in a named column instead of `price`.
   * Snowball's job-fee rows hold `price: "1.0000000000"` as a placeholder and
   * put the amount in `Job Fee` (`analysis/W27_COLUMN_PRICES.md`).
   */
  [column: string]: string | undefined;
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
 * The price map live prices a region from.
 *
 * Live's per-service loader sets
 *
 *   pricingData: t.regions[d] || (o ? globalBucket(t.nonRegions) : null) || …
 *
 * (`analysis/bundle.js` offset 895664, cited in `analysis/W25_HASHED_METERS.md`),
 * where `d` is the region display name and `globalBucket` is `Object(c.b)` at
 * offset 1492123 - the **first present** bucket among `NON_REGION_KEYS` (a JS
 * object is truthy even when empty, which is why this mirrors presence rather
 * than size), not their union. So a file that keys no bucket for the region
 * still has a price map there: the region-less one. Amazon IVS keys only `""`
 * (its meters are keyed by IVS billing region, not by AWS region) and AWS
 * Budgets keys only `"Any"`, yet both price in US East (Ohio) - see the
 * report's live runs.
 *
 * `mergeNonRegionPrices()` cannot cover this case because it only folds the
 * region-less keys into regions the file already keys. A file with neither the
 * region nor a region-less bucket returns `undefined`, which the engine treats
 * as a data gap and refuses to price (live has no map either, so it bills 0).
 */
export function regionPriceMap(
  file: PricingFile,
  regionName: string
): Record<string, PriceRecord> | undefined {
  const regional = file.regions[regionName];
  if (regional !== undefined) return regional;
  for (const key of NON_REGION_KEYS) {
    const bucket = file.regions[key];
    if (bucket !== undefined) return bucket;
  }
  return undefined;
}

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

/**
 * Read the amount live bills from a price record.
 *
 * Live resolves a column key and then reads it before the `price` field:
 *
 *   const {key: h, variableKeyId: m} = inputData;
 *   let v = n[resolvedKey(h, m)] || n.price;
 *
 * (`analysis/bundle.js` offset 498506, the editor recompute; the maths path at
 * offset 2991348 defaults the key to `price` and reads `map[label][key]`).
 * `resolvedKey` returns the declared `key`, or the selected value of
 * `variableKeyId`, and defaults to `price` when neither is declared. The `||`
 * is truthiness, so a present-but-empty column falls back to `price`, while the
 * string `"0"` is a real zero. Snowball's job-fee rows are the reason this
 * matters: `price` is the placeholder `1.0000000000` and `Job Fee` carries the
 * real 3200/1800.
 */
export function priceFromRecord(
  record: PriceRecord,
  column: string | undefined
): number | undefined {
  const raw =
    column === undefined || column === "price"
      ? record.price
      : record[column] || record.price;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** The bucket live prices `regionName` from: its own meters, else the global ones. */
function regionBucket(
  file: PricingFile,
  regionName: string
): Record<string, PriceRecord> | undefined {
  // `globalPrices` is set by `mergeNonRegionPrices` on a loaded file. A file
  // built or handed in without that pre-merge (a fixture, a test, an older
  // memo entry) still has to fall back the way live does, so resolve the
  // region-less bucket directly rather than returning undefined.
  return file.regions[regionName] ?? file.globalPrices ?? regionPriceMap(file, regionName);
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
  /**
   * Resolve a metered unit price, or undefined when the unit is absent.
   *
   * `column` is the record field live reads: a component's declared `key` (for
   * example Snowball's `Job Fee`), or the selected value of its
   * `variableKeyId`. Omitted means the ordinary `price` field.
   */
  price(mappingDefinitionName: string, meteredUnit: string, column?: string): number | undefined;
  /** Resolve or throw. Use when a visible component genuinely needs the price. */
  requirePrice(mappingDefinitionName: string, meteredUnit: string, column?: string): number;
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
    price(mappingDefinitionName, meteredUnit, column) {
      const record = lookup(mappingDefinitionName, meteredUnit);
      if (!record) return undefined;
      return priceFromRecord(record, column);
    },
    requirePrice(mappingDefinitionName, meteredUnit, column) {
      const value = this.price(mappingDefinitionName, meteredUnit, column);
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
