/**
 * Live's price map for a region is `regions[regionName]` **or, when the file
 * keys no bucket for that region, the region-less bucket**.
 *
 * `analysis/bundle.js` offset 895664:
 *
 *   pricingData: t.regions[d] || (o ? Object(c.b)(t.nonRegions) : null) || …
 *
 * `Object(c.b)` (offset 1492123) returns the *first non-empty* bucket among
 * `["Any","any","","all","All","All regions"]`, not the union of them. The
 * loader behind it splits `regions` into `regionalPrices` (each existing region
 * with the union of the region-less keys it lacks) and `nonRegionalPrices` (the
 * region-less buckets untouched); a service that keys no bucket for a region
 * therefore still has a price map there.
 *
 * This was the blocker for eight mappings in us-east-2, which key no
 * "US East (Ohio)" bucket: `amazonIVS` (only `""`, 200 meters, its prices are
 * keyed by IVS billing region), `awsBudgets`, `awsCodeCommit`, `amazonBraket`,
 * `amazonElasticTranscoder`, `amazonLookoutForEquipment`, `amazonWorkdocs` and
 * `awsIoTThingsGraph`. Live prices them there - AWS Budgets bills 30.00 + 0.05
 * and Amazon IVS bills 2.00 for the inputs in
 * `analysis/W25_HASHED_METERS.md` - while this repo reported every meter
 * `missing` because `meters()` returned `undefined` and the engine failed
 * closed on a "region the map never loaded".
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mergeNonRegionPrices, regionPriceMap, type PricingFile } from "../src/data/pricing.ts";
import { resolverFor } from "./helpers.ts";

const OHIO = "US East (Ohio)";

function pricing(regions: PricingFile["regions"]): PricingFile {
  return { regions };
}

test("a region the file does not key falls back to the region-less bucket", () => {
  // awsBudgets: `budgets.json` keys `Any` only, and live bills it in Ohio.
  const file = pricing({
    Any: { "Budget Actions Inf per day": { price: "0.1" } },
  });
  assert.deepEqual(regionPriceMap(file, OHIO), {
    "Budget Actions Inf per day": { price: "0.1" },
  });
  const prices = resolverFor({ budgets: file });
  assert.equal(prices.price("budgets", "Budget Actions Inf per day"), 0.1);
  assert.equal(prices.has("budgets", "Budget Actions Inf per day"), true);
  assert.deepEqual(prices.meters("budgets"), {
    "Budget Actions Inf per day": { price: "0.1" },
  });
});

test("live picks the first present region-less bucket, even an empty one", () => {
  // `Object(c.b)` returns `e[t]` for the first key of NON_REGION_KEYS that is
  // truthy, and an empty object is truthy: an empty `"Any"` shadows a later
  // `""` bucket. The engine then has a map with no meters for the region and
  // fails closed per meter, exactly as live prices 0 per meter there.
  const file = pricing({ Any: {}, "": { Meter: { price: "1" } } });
  assert.deepEqual(regionPriceMap(file, OHIO), {});
  assert.equal(regionPriceMap(pricing({}), OHIO), undefined);
  assert.equal(regionPriceMap(pricing({ "US West (Oregon)": {} }), OHIO), undefined);
});

test("the first non-empty region-less bucket wins, in live's key order", () => {
  // Live's `Object(c.b)` returns the first non-empty bucket, it does not merge
  // them: "Any" beats "any" beats "" beats "all" beats "All" beats "All regions".
  const file = pricing({
    "All regions": { OnlyElsewhere: { price: "9" } },
    all: { Later: { price: "8" } },
    "": { EmptyRegionBucket: { price: "7" } },
    any: { Lower: { price: "6" } },
    Any: { First: { price: "1" } },
    "US West (Oregon)": { Unrelated: { price: "5" } },
  });
  assert.deepEqual(regionPriceMap(file, OHIO), { First: { price: "1" } });
  assert.equal(regionPriceMap(file, OHIO)?.["Lower"], undefined);
});

test("the region's own bucket still wins over every region-less bucket", () => {
  const file = mergeNonRegionPrices(
    pricing({
      Any: { Meter: { price: "1" }, GlobalOnly: { price: "2" } },
      [OHIO]: { Meter: { price: "3" } },
    })
  );
  // The loader folds the region-less keys a region lacks into its bucket, and
  // never lets them override the region's own record.
  const prices = resolverFor({ test: file });
  assert.equal(prices.price("test", "Meter"), 3);
  assert.equal(prices.price("test", "GlobalOnly"), 2);
});

test("a file keyed for other regions only still fails closed", () => {
  // awsDeviceFarm keys just "US West (Oregon)" and has no region-less bucket,
  // so live has no map for Ohio either (`if (!a) return {value: 0}`) and this
  // repo keeps failing closed: a region key we do not have is a data gap, not
  // live's zero.
  const file = pricing({ "US West (Oregon)": { Meter: { price: "1" } } });
  assert.equal(regionPriceMap(file, OHIO), undefined);
  assert.equal(resolverFor({ devicefarm: file }).meters("devicefarm"), undefined);
});
