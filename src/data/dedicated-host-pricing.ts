/**
 * `dedicatedhost-calc` and `ec2-winsql-calc` PLC_2.0 price loading for the
 * `windowsWorkloads` dedicated-host cost table.
 *
 * The live cost table (`Ua`, bundle 764473) prices a host with a column-form
 * style lookup:
 *
 * - host rate: `dedicatedhost-calc` index at
 *   `.../{region}/Reserved|OnDemand/{family}/{vCPU}/{physicalCores}/index.json`,
 *   filtered by the selected term and payment option
 *   (`pricingUnitModel.riPricingTypes`: hourly from `Hrs`, upfront from
 *   `Quantity`; All Upfront hourly is 0 in the file)
 * - instance fee: `ec2-winsql-calc` at
 *   `.../{region}/OnDemand/Host/Windows/NA/No License required/Yes/index.json`,
 *   keyed by the matched `Instance Type`
 *
 * Evidence: `receipts/w18-dedicated-hosts-probe.json` `dataSources` and
 * `analysis/W18_DEDICATED_HOSTS_PROBE.md` section 7.
 */
import { fetchCachedJson, type CacheOptions } from "../cache.ts";
import { CURRENCY, pricingUrl } from "../endpoints.ts";
import { EngineError } from "../engine/errors.ts";
import type {
  DedicatedHostPlan,
  DedicatedHostPriceSet,
  DedicatedHostRate,
} from "../engine/dedicated-hosts.ts";

interface PriceRecord {
  price?: string;
  TermType?: string;
  LeaseContractLength?: string;
  PurchaseOption?: string;
  Unit?: string;
  "Instance Type"?: string;
}

interface PriceIndex {
  regions?: Record<string, Record<string, PriceRecord>>;
}

interface AggregationFile {
  aggregations?: Array<{ selectors?: Record<string, string> }>;
}

function encodePathPart(part: string): string {
  return encodeURIComponent(part);
}

function hostBase(currency: string, regionName: string): string {
  return (
    `/pricing/2.0/meteredUnitMaps/ec2/${currency}/current/dedicatedhost-calc/` +
    encodePathPart(regionName)
  );
}

function instanceBase(currency: string, regionName: string): string {
  return (
    `/pricing/2.0/meteredUnitMaps/ec2/${currency}/current/ec2-winsql-calc/` +
    encodePathPart(regionName)
  );
}

function recordPrice(record: PriceRecord, url: string, what: string): number {
  const price = Number(record.price);
  if (!Number.isFinite(price)) {
    throw new EngineError(
      `${what} has no numeric price (${url})`,
      "MISSING_PRICE",
      { url, price: record.price }
    );
  }
  return price;
}

/**
 * The `dedicatedhost-calc` aggregation row for a family supplies the vCPU and
 * physical-core path segments the index is keyed by.
 */
async function familyShape(
  currency: string,
  regionName: string,
  family: string,
  cache: CacheOptions
): Promise<{ vCPU: string; physicalCores: string }> {
  const url = pricingUrl(`${hostBase(currency, regionName)}/primary-selector-aggregations.json`);
  const file = await fetchCachedJson<AggregationFile>(url, cache);
  const row = (file.aggregations ?? []).find(
    (entry) => entry.selectors?.["Instance Type"] === family
  );
  const vCPU = row?.selectors?.["vCPU"];
  const physicalCores = row?.selectors?.["Physical Cores"];
  if (!row || !vCPU || !physicalCores) {
    throw new EngineError(
      `dedicatedhost-calc has no host shape for family "${family}" in ${regionName}`,
      "MISSING_PRICE",
      { mappingDefinitionName: "dedicatedhost-calc", family, regionName, url }
    );
  }
  return { vCPU, physicalCores };
}

function findRecord(
  records: Record<string, PriceRecord>,
  match: (record: PriceRecord) => boolean
): PriceRecord | undefined {
  return Object.values(records).find(match);
}

async function hostRate(
  currency: string,
  regionName: string,
  family: string,
  plan: DedicatedHostPlan,
  cache: CacheOptions
): Promise<DedicatedHostRate> {
  const { vCPU, physicalCores } = await familyShape(currency, regionName, family, cache);
  const termPath = plan.model === "ondemand" ? "OnDemand" : "Reserved";
  const url = pricingUrl(
    `${hostBase(currency, regionName)}/${termPath}/${encodePathPart(family)}/` +
      `${encodePathPart(vCPU)}/${encodePathPart(physicalCores)}/index.json`
  );
  const file = await fetchCachedJson<PriceIndex>(url, cache);
  const records =
    file.regions?.[regionName] ?? Object.values(file.regions ?? {})[0] ?? {};
  if (Object.keys(records).length === 0) {
    throw new EngineError(
      `no dedicatedhost-calc price records for family "${family}" in ${regionName}`,
      "MISSING_PRICE",
      { mappingDefinitionName: "dedicatedhost-calc", family, regionName, url }
    );
  }

  if (plan.model === "ondemand") {
    const record = findRecord(
      records,
      (entry) => entry.TermType === "OnDemand" && entry.Unit === "Hrs"
    );
    if (!record) {
      throw new EngineError(
        `no On-Demand dedicated host hourly rate for "${family}" in ${regionName}`,
        "MISSING_PRICE",
        { mappingDefinitionName: "dedicatedhost-calc", family, regionName, url }
      );
    }
    return { hourly: recordPrice(record, url, `On-Demand ${family}`), upfront: 0 };
  }

  // The live pricing unit model lists the hourly records as OnDemand,
  // Reserved/No Upfront and Reserved/Partial Upfront (`Hrs`); All Upfront
  // contributes only a Quantity price, so its hourly rate is 0.
  let hourly = 0;
  if (plan.payment !== "AllUpfront") {
    const hourlyRecord = findRecord(
      records,
      (entry) =>
        entry.TermType === "Reserved" &&
        entry.LeaseContractLength === plan.term &&
        entry.PurchaseOption === plan.payment &&
        entry.Unit === "Hrs"
    );
    if (!hourlyRecord) {
      throw new EngineError(
        `no dedicatedhost-calc hourly rate for "${family}" ` +
          `(${plan.term} ${plan.payment}) in ${regionName}`,
        "MISSING_PRICE",
        { mappingDefinitionName: "dedicatedhost-calc", family, regionName, plan, url }
      );
    }
    hourly = recordPrice(hourlyRecord, url, `${family} ${plan.term} ${plan.payment}`);
  }
  let upfront = 0;
  if (plan.payment !== "NoUpfront") {
    const upfrontRecord = findRecord(
      records,
      (entry) =>
        entry.TermType === "Reserved" &&
        entry.LeaseContractLength === plan.term &&
        entry.PurchaseOption === plan.payment &&
        entry.Unit === "Quantity"
    );
    if (!upfrontRecord) {
      throw new EngineError(
        `no dedicatedhost-calc upfront price for "${family}" ` +
          `(${plan.term} ${plan.payment}) in ${regionName}`,
        "MISSING_PRICE",
        { mappingDefinitionName: "dedicatedhost-calc", family, regionName, plan, url }
      );
    }
    upfront = recordPrice(upfrontRecord, url, `${family} ${plan.term} ${plan.payment}`);
  }
  return { hourly, upfront };
}

async function instanceRates(
  currency: string,
  regionName: string,
  instanceTypes: string[],
  cache: CacheOptions
): Promise<Map<string, number>> {
  const rates = new Map<string, number>();
  if (instanceTypes.length === 0) return rates;
  const url = pricingUrl(
    `${instanceBase(currency, regionName)}/OnDemand/Host/Windows/NA/` +
      `${encodePathPart("No License required")}/Yes/index.json`
  );
  const file = await fetchCachedJson<PriceIndex>(url, cache);
  const records =
    file.regions?.[regionName] ?? Object.values(file.regions ?? {})[0] ?? {};
  if (Object.keys(records).length === 0) {
    throw new EngineError(
      `ec2-winsql-calc has no instance licence index for ${regionName}`,
      "MISSING_PRICE",
      { mappingDefinitionName: "ec2-winsql-calc", regionName, url }
    );
  }
  const wanted = new Set(instanceTypes);
  for (const record of Object.values(records)) {
    const type = record["Instance Type"];
    if (typeof type !== "string" || !wanted.has(type)) continue;
    const price = Number(record.price);
    if (Number.isFinite(price)) rates.set(type, price);
  }
  // A matched type absent from the index contributes 0, which is live's own
  // behaviour (m5d.16xlarge and r5d.16xlarge are missing). Do not invent one.
  return rates;
}

export interface LoadDedicatedHostPricesOptions {
  regionName: string;
  families: string[];
  instanceTypes: string[];
  plan: DedicatedHostPlan;
  currency?: string;
  cache?: CacheOptions;
}

/** Both price sets the dedicated-host cost table needs, for one plan. */
export async function loadDedicatedHostPrices(
  options: LoadDedicatedHostPricesOptions
): Promise<DedicatedHostPriceSet> {
  const currency = options.currency ?? CURRENCY;
  const cache = options.cache ?? {};
  const hostRates = new Map<string, DedicatedHostRate>();
  for (const family of options.families) {
    hostRates.set(
      family,
      await hostRate(currency, options.regionName, family, options.plan, cache)
    );
  }
  return {
    hostRates,
    instanceRates: await instanceRates(
      currency,
      options.regionName,
      options.instanceTypes,
      cache
    ),
  };
}

export type DedicatedHostPriceLoader = (
  options: LoadDedicatedHostPricesOptions
) => Promise<DedicatedHostPriceSet>;
