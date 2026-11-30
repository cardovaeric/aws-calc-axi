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
import { rateKey } from "../engine/ec2.ts";
import type {
  DedicatedHostPlan,
  DedicatedHostPriceSet,
  DedicatedHostRate,
} from "../engine/dedicated-hosts.ts";
import {
  paymentToken,
  reservedRate,
  type Ec2Instance,
  type Ec2PlanRequest,
  type Ec2PriceData,
} from "./ec2-pricing.ts";

interface PriceRecord {
  price?: string;
  TermType?: string;
  LeaseContractLength?: string;
  PurchaseOption?: string;
  Unit?: string;
  "Instance Type"?: string;
  "Instance Family"?: string;
  Tenancy?: string;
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

/** One host family as `dedicatedhost-calc` keys its rates. */
export interface DedicatedHostFamilyShape {
  family: string;
  vCPU: string;
  physicalCores: string;
  /** `General purpose`, `Compute optimized`, ... */
  instanceFamily: string;
}

/**
 * Every host family the region's `dedicatedhost-calc` aggregation file lists,
 * with the vCPU and physical-core path segments its rate index is keyed by.
 */
async function hostFamilyShapes(
  currency: string,
  regionName: string,
  cache: CacheOptions
): Promise<Map<string, DedicatedHostFamilyShape>> {
  const url = pricingUrl(`${hostBase(currency, regionName)}/primary-selector-aggregations.json`);
  const file = await fetchCachedJson<AggregationFile>(url, cache);
  const shapes = new Map<string, DedicatedHostFamilyShape>();
  for (const entry of file.aggregations ?? []) {
    const selectors = entry.selectors ?? {};
    const family = selectors["Instance Type"];
    const vCPU = selectors["vCPU"];
    const physicalCores = selectors["Physical Cores"];
    if (!family || !vCPU || !physicalCores || shapes.has(family)) continue;
    shapes.set(family, {
      family,
      vCPU,
      physicalCores,
      instanceFamily: selectors["Instance Family"] ?? "",
    });
  }
  return shapes;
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
  const shapes = await hostFamilyShapes(currency, regionName, cache);
  const shape = shapes.get(family);
  if (!shape) {
    throw new EngineError(
      `dedicatedhost-calc has no host shape for family "${family}" in ${regionName}`,
      "MISSING_PRICE",
      {
        mappingDefinitionName: "dedicatedhost-calc",
        family,
        regionName,
        url: pricingUrl(`${hostBase(currency, regionName)}/primary-selector-aggregations.json`),
      }
    );
  }
  return { vCPU: shape.vCPU, physicalCores: shape.physicalCores };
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

/* ------------------------------------------------------------------ *
 * The EC2 form's dedicated-host index (`ec2Enhancement`, tenancy host)
 * ------------------------------------------------------------------ */

/**
 * The EC2 form hides its operating-system dropdown on `tenancy=host` and prices
 * the host from `dedicatedhost-calc` alone: one OnDemand record per family and,
 * for reservations, one `Reserved` record set per family (hourly `Hrs` records
 * and `Quantity` upfront records, keyed by term and payment option).
 *
 * `dedicatedhost-calc` publishes no offering-class selector, so a convertible
 * host reservation has no record of its own; and there is no host savings-plan
 * tree anywhere in the calculator's data plane (`computesavingsplan` carries
 * instance types, and a host family such as `a1` appears in none of them). Both
 * refuse instead of borrowing an unrelated rate.
 */
export interface LoadEc2HostPricesOptions {
  regionName: string;
  /** Host families to index. `dedicatedhost-calc` prices each one separately. */
  families: string[];
  /** The reservation to price besides On-Demand; omit for On-Demand only. */
  plan?: Ec2PlanRequest;
  currency?: string;
  cache?: CacheOptions;
}

export type Ec2HostPriceLoader = (
  options: LoadEc2HostPricesOptions
) => Promise<Ec2PriceData>;

function hostRecordAttributes(
  shape: DedicatedHostFamilyShape,
  record: PriceRecord
): Record<string, string> {
  const attributes: Record<string, string> = {
    "aws:ec2:instanceType": shape.family,
    "aws:ec2:vcpu": shape.vCPU,
    "aws:ec2:physicalCores": shape.physicalCores,
    // The EC2 instance search defaults to the first current-generation entry;
    // host families carry no generation flag, and every served family is
    // current.
    "aws:ec2:currentGeneration": "Yes",
  };
  const copy = (key: string, value: unknown): void => {
    if (typeof value === "string" && value !== "") attributes[key] = value;
  };
  copy("aws:ec2:instanceFamily", record["Instance Family"] ?? shape.instanceFamily);
  copy("aws:ec2:tenancy", record["Tenancy"]);
  return attributes;
}

async function hostRecords(
  currency: string,
  regionName: string,
  shape: DedicatedHostFamilyShape,
  termPath: "OnDemand" | "Reserved",
  cache: CacheOptions
): Promise<{ url: string; records: Record<string, PriceRecord> }> {
  const url = pricingUrl(
    `${hostBase(currency, regionName)}/${termPath}/${encodePathPart(shape.family)}/` +
      `${encodePathPart(shape.vCPU)}/${encodePathPart(shape.physicalCores)}/index.json`
  );
  const file = await fetchCachedJson<PriceIndex>(url, cache);
  return {
    url,
    records: file.regions?.[regionName] ?? Object.values(file.regions ?? {})[0] ?? {},
  };
}

/** A `dedicatedhost-calc` record's price, or a named refusal. */
function hostPrice(record: PriceRecord, url: string, what: string): number {
  const price = Number(record.price);
  if (!Number.isFinite(price)) {
    throw new EngineError(
      `the dedicatedhost-calc record for ${what} has no numeric price (${url})`,
      "MISSING_PRICE",
      { mappingDefinitionName: "dedicatedhost-calc", url, price: record.price }
    );
  }
  return price;
}

/**
 * The EC2 form's instance index for `tenancy=host`.
 *
 * Every rate comes from `dedicatedhost-calc`; a family without an On-Demand
 * record, or a requested reservation the family has no record for, raises
 * `MISSING_PRICE` with the URL instead of pricing the host line at zero.
 */
export async function loadEc2HostPriceData(
  options: LoadEc2HostPricesOptions
): Promise<Ec2PriceData> {
  const currency = options.currency ?? CURRENCY;
  const cache = options.cache ?? {};
  const plan = options.plan;
  if (plan && (plan.model === "computeSavings" || plan.model === "instanceSavings")) {
    throw new EngineError(
      "dedicatedhost-calc publishes no savings plan rate for dedicated hosts " +
        `(there is no host entry in the computesavingsplan tree), so the ` +
        `${plan.model} ${plan.term} ${plan.payment} plan cannot be priced. ` +
        "Select On-Demand or a Standard Reserved host.",
      "UNSUPPORTED_COMPONENT",
      { mappingDefinitionName: "dedicatedhost-calc", plan, families: options.families }
    );
  }
  if (plan && plan.model === "convertible") {
    throw new EngineError(
      "dedicatedhost-calc publishes one Reserved record set per host family and " +
        "no convertible offering class, so a Convertible Reserved host cannot be " +
        "priced. Select On-Demand or a Standard Reserved host.",
      "UNSUPPORTED_COMPONENT",
      { mappingDefinitionName: "dedicatedhost-calc", plan, families: options.families }
    );
  }

  const shapes = await hostFamilyShapes(currency, options.regionName, cache);
  const instances = new Map<string, Ec2Instance>();
  const planKeys: string[] = [];

  for (const family of options.families) {
    const shape = shapes.get(family);
    if (!shape) {
      throw new EngineError(
        `dedicatedhost-calc has no host shape for family "${family}" in ${options.regionName}`,
        "MISSING_PRICE",
        { mappingDefinitionName: "dedicatedhost-calc", family, regionName: options.regionName }
      );
    }
    const onDemandFile = await hostRecords(currency, options.regionName, shape, "OnDemand", cache);
    const onDemand = findRecord(
      onDemandFile.records,
      (entry) => entry.TermType === "OnDemand" && entry.Unit === "Hrs"
    );
    if (!onDemand) {
      throw new EngineError(
        `no On-Demand dedicatedhost-calc rate for family "${family}" in ${options.regionName}`,
        "MISSING_PRICE",
        {
          mappingDefinitionName: "dedicatedhost-calc",
          family,
          regionName: options.regionName,
          url: onDemandFile.url,
        }
      );
    }
    const instance: Ec2Instance = {
      instanceType: family,
      attributes: hostRecordAttributes(shape, onDemand),
      onDemandRate: hostPrice(onDemand, onDemandFile.url, `On-Demand ${family}`),
      price: {},
      spotAvgDiscount: 0,
    };

    if (plan) {
      const reserved = await hostRecords(currency, options.regionName, shape, "Reserved", cache);
      const key = rateKey(plan.model, plan.term, plan.payment);
      planKeys.push(key);
      const option = paymentToken(plan.payment);
      const hourlyRecord =
        plan.payment === "All Upfront"
          ? undefined
          : findRecord(
              reserved.records,
              (entry) =>
                entry.TermType === "Reserved" &&
                entry.LeaseContractLength === plan.term &&
                entry.PurchaseOption === option &&
                entry.Unit === "Hrs"
            );
      const upfrontRecord =
        plan.payment === "No Upfront"
          ? undefined
          : findRecord(
              reserved.records,
              (entry) =>
                entry.TermType === "Reserved" &&
                entry.LeaseContractLength === plan.term &&
                entry.PurchaseOption === option &&
                entry.Unit === "Quantity"
            );
      if (
        (plan.payment !== "All Upfront" && !hourlyRecord) ||
        (plan.payment !== "No Upfront" && !upfrontRecord)
      ) {
        throw new EngineError(
          `no dedicatedhost-calc ${plan.term} ${plan.payment} record for family "${family}" ` +
            `in ${options.regionName}`,
          "MISSING_PRICE",
          {
            mappingDefinitionName: "dedicatedhost-calc",
            family,
            regionName: options.regionName,
            plan,
            url: reserved.url,
          }
        );
      }
      const rate = reservedRate(
        hourlyRecord
          ? hostPrice(hourlyRecord, reserved.url, `${family} ${plan.term} ${plan.payment}`)
          : 0,
        upfrontRecord
          ? hostPrice(
              upfrontRecord,
              reserved.url,
              `${family} ${plan.term} ${plan.payment} upfront`
            )
          : 0,
        plan.term
      );
      if (!rate) {
        throw new EngineError(
          `no dedicatedhost-calc ${plan.term} ${plan.payment} rate for family "${family}" ` +
            `in ${options.regionName}`,
          "MISSING_PRICE",
          {
            mappingDefinitionName: "dedicatedhost-calc",
            family,
            regionName: options.regionName,
            plan,
            url: reserved.url,
          }
        );
      }
      instance.price[key] = rate;
    }

    instances.set(family, instance);
  }

  return {
    instances,
    order: [...instances.values()]
      .sort((left, right) => left.onDemandRate - right.onDemandRate)
      .map((instance) => instance.instanceType),
    requested: {
      regionName: options.regionName,
      tenancy: "Host",
      // The form hides the OS on host tenancy; the dedicated host price does
      // not depend on it, and this only labels diagnostics.
      operatingSystem: "Linux",
      preInstalledSw: "NA",
      plans: planKeys,
    },
  };
}
