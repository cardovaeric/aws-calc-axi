/**
 * EC2 instance pricing, read from the calculator's own PLC_2.0 data plane.
 *
 * The EC2 definitions declare a `pricing` component with subType
 * `ec2PriceFetcher`. The live bundle still carries an older GraphQL query for
 * it, but the deployed page does not use it: a network capture of
 * `#/addService/ec2Enhancement` (2026-11-30) shows the calculator asking the
 * `ec2-calc` and `computesavingsplan` trees instead, and the GraphQL host
 * (`7bena91p37.execute-api.us-west-2.amazonaws.com`) no longer resolves. The
 * live `GET /prices` class in `analysis/bundle.js` (offset 176500) builds these
 * paths from the aggregation files, and this module does the same:
 *
 *   /ec2/{currency}/current/ec2-calc/{region}/OnDemand/{tenancy}/{os}/{preSw}/{license}/{currentGen}/index.json
 *   /ec2/{currency}/current/ec2-calc/{region}/Reserved/{tenancy}/{os}/{preSw}/{license}/{term}/{payment}/{class}/{currentGen}/index.json
 *   /computesavingsplan/{currency}/current/{compute|instance}-ec2-calc/{region}/{tenancy}/{os}/{preSw}/{termYears}/{payment}/index.json
 *
 * A `Reserved` file holds both the hourly rate (`Unit: "Hrs"`) and the upfront
 * quantity (`Unit: "Quantity"`) for every instance, which is exactly what the
 * live `rate` map exposes as `standard:3yr:AllUpfront:hrs` /
 * `:quantity`. Savings plan files hold one rate per instance, keyed
 * `computeSavings:3yr:NoUpfront`.
 */
import { HttpError } from "../http.ts";
import { fetchCachedJson, type CacheOptions } from "../cache.ts";
import { pricingUrl } from "../endpoints.ts";

export const EC2_HOURS_IN_MONTH = 730;
export const EC2_TOTAL_MONTHS = 12;
const HOURS_IN_YEAR = 365 * 24;

export type Ec2Tenancy = "Shared" | "Dedicated" | "Host";
export type Ec2Payment = "No Upfront" | "Partial Upfront" | "All Upfront";
export type Ec2Term = "1yr" | "3yr";
export type Ec2OfferingClass = "standard" | "convertible";

/** The rate shape the live `ec2PriceFetcher` hands to every consumer. */
export interface Ec2Rate {
  adjustedMonthlyRate: number;
  effectiveHourlyRate: number;
  monthlyRate: number;
  upfrontRate: number;
  savingsPlanRate?: number;
}

export interface Ec2Instance {
  instanceType: string;
  attributes: Record<string, string>;
  onDemandRate: number;
  /** Keyed `computeSavings:3yr:NoUpfront`, `standard:1yr:AllUpfront`, ... */
  price: Record<string, Ec2Rate>;
  spotAvgDiscount: number;
}

export interface Ec2PriceData {
  /** Instance type -> price, ordered by on-demand rate ascending (live `orderBy`). */
  instances: Map<string, Ec2Instance>;
  order: string[];
  /** Values the fetch resolved, for diagnostics. */
  requested: {
    regionName: string;
    tenancy: Ec2Tenancy;
    operatingSystem: string;
    preInstalledSw: string;
    plans: string[];
  };
}

export interface Ec2PlanRequest {
  /** `computeSavings`/`instanceSavings`/`standard`/`convertible`. */
  model: "computeSavings" | "instanceSavings" | "standard" | "convertible";
  term: Ec2Term;
  payment: Ec2Payment;
}

export interface Ec2PriceQuery {
  regionName: string;
  currency: string;
  tenancy: Ec2Tenancy;
  operatingSystem: string;
  preInstalledSw: string;
  license: string;
  plans: Ec2PlanRequest[];
  cache?: CacheOptions;
}

interface Ec2PriceRecord {
  price?: string;
  Unit?: string;
  "Instance Type"?: string;
  "Instance Family"?: string;
  vCPU?: string;
  ECU?: string;
  Memory?: string;
  Storage?: string;
  "Network Performance"?: string;
  "Physical Processor"?: string;
  "Current Generation"?: string;
  "Operating System"?: string;
  "Pre Installed S/W"?: string;
  "License Model"?: string;
  Tenancy?: string;
  TermType?: string;
  LeaseContractLength?: string;
  PurchaseOption?: string;
  OfferingClass?: string;
  rateCode?: string;
  [key: string]: unknown;
}

interface Ec2PriceFile {
  manifest?: { source?: string; [key: string]: unknown };
  regions?: Record<string, Record<string, Ec2PriceRecord>>;
}

/** Payment option fraction the live `calculateUpfrontCost` applies. */
export function paymentFraction(payment: Ec2Payment): number {
  switch (payment) {
    case "No Upfront":
      return 0;
    case "Partial Upfront":
      return 0.5;
    case "All Upfront":
      return 1;
    default:
      return 0;
  }
}

export function termYears(term: Ec2Term): number {
  return term === "3yr" ? 3 : 1;
}

/** Hours in a reservation term: `365 days * 24 hours * years` (live `c`). */
export function termHours(term: Ec2Term): number {
  return termYears(term) * HOURS_IN_YEAR;
}

const PAYMENT_TOKEN: Record<Ec2Payment, string> = {
  "No Upfront": "NoUpfront",
  "Partial Upfront": "PartialUpfront",
  "All Upfront": "AllUpfront",
};

export function paymentToken(payment: Ec2Payment): string {
  return PAYMENT_TOKEN[payment];
}

/**
 * Build the rate the live `T()` derives from a savings plan rate.
 *
 * Live (`analysis/bundle.js` offset 1358425, `T` with a savings plan rate):
 * upfront = fraction * rate * hours, effective hourly = (rate*hours - upfront)
 * / hours, monthly = effective hourly * 730. `adjustedMonthlyRate` equals the
 * monthly rate because the upfront amount is already part of the effective
 * rate.
 */
export function savingsPlanRate(
  rate: number,
  term: Ec2Term,
  payment: Ec2Payment
): Ec2Rate {
  const hours = termHours(term);
  const upfrontRate = paymentFraction(payment) * rate * hours;
  const effectiveHourlyRate = (rate * hours - upfrontRate) / hours;
  const monthlyRate = effectiveHourlyRate * EC2_HOURS_IN_MONTH;
  return {
    adjustedMonthlyRate: monthlyRate,
    effectiveHourlyRate,
    monthlyRate,
    upfrontRate,
    savingsPlanRate: rate,
  };
}

/**
 * Build the rate the live `T()` derives from a reserved-instance file: the
 * hourly record is the effective hourly rate, the quantity record is the
 * upfront cost, and the upfront is amortized over the term for the adjusted
 * monthly rate.
 */
export function reservedRate(
  hourly: number | undefined,
  upfrontQuantity: number | undefined,
  term: Ec2Term
): Ec2Rate | undefined {
  if (hourly === undefined) return undefined;
  const upfrontRate = upfrontQuantity ?? 0;
  const monthlyRate = hourly * EC2_HOURS_IN_MONTH;
  const adjustedMonthlyRate =
    upfrontRate / (EC2_TOTAL_MONTHS * termYears(term)) + monthlyRate;
  return { adjustedMonthlyRate, effectiveHourlyRate: hourly, monthlyRate, upfrontRate };
}

function encodePathPart(part: string): string {
  // S3 keys are requested with spaces percent-encoded; parentheses and the
  // characters the selectors use are safe as literals (the live page sends
  // `US%20East%20(Ohio)`).
  return part.replace(/ /g, "%20");
}

/** The calculator serves these files under its metered-unit-map root. */
function EC2_ROOT(query: Ec2PriceQuery): string {
  return `/pricing/2.0/meteredUnitMaps/ec2/${query.currency}/current`;
}

function savingsRoot(query: Ec2PriceQuery, kind: string): string {
  return `/pricing/2.0/meteredUnitMaps/computesavingsplan/${query.currency}/current/${kind}`;
}

function segments(base: string, parts: string[]): string {
  return [base.replace(/\/+$/, ""), ...parts.filter((part) => part !== "")]
    .map(encodePathPart)
    .join("/");
}

function onDemandPath(
  query: Ec2PriceQuery,
  currentGeneration: "Yes" | "No"
): string {
  return segments(`${EC2_ROOT(query)}/ec2-calc/${query.regionName}`, [
    "OnDemand",
    query.tenancy,
    query.operatingSystem,
    query.preInstalledSw,
    query.license,
    currentGeneration,
    "index.json",
  ]);
}

function reservedPath(
  query: Ec2PriceQuery,
  plan: Ec2PlanRequest,
  currentGeneration: "Yes" | "No"
): string {
  return segments(`${EC2_ROOT(query)}/ec2-calc/${query.regionName}`, [
    "Reserved",
    query.tenancy,
    query.operatingSystem,
    query.preInstalledSw,
    query.license,
    plan.term,
    plan.payment,
    plan.model,
    currentGeneration,
    "index.json",
  ]);
}

function savingsPath(query: Ec2PriceQuery, plan: Ec2PlanRequest): string {
  const kind = plan.model === "computeSavings" ? "compute-ec2-calc" : "instance-ec2-calc";
  return segments(`${savingsRoot(query, kind)}/${query.regionName}`, [
    query.tenancy,
    query.operatingSystem,
    query.preInstalledSw,
    String(termYears(plan.term)),
    plan.payment,
    "index.json",
  ]);
}

async function fetchRecords(
  path: string,
  regionName: string,
  cache?: CacheOptions
): Promise<Ec2PriceRecord[]> {
  let file: Ec2PriceFile;
  try {
    file = await fetchCachedJson<Ec2PriceFile>(pricingUrl(path), cache ?? {});
  } catch (error) {
    // The live query ignores a path that answers with nothing
    // (`Promise.allSettled`), so a plan the region does not offer simply has no
    // rate. Any other failure still surfaces.
    if (error instanceof HttpError && (error.status === 404 || error.status === 403)) return [];
    throw error;
  }
  const regions = file.regions ?? {};
  const bucket = regions[regionName] ?? Object.values(regions)[0] ?? {};
  return Object.values(bucket);
}

function instanceAttributes(record: Ec2PriceRecord): Record<string, string> {
  const attributes: Record<string, string> = {};
  const copy = (key: string, value: unknown): void => {
    if (typeof value === "string" && value !== "") attributes[key] = value;
  };
  copy("aws:ec2:instanceType", record["Instance Type"]);
  copy("aws:ec2:instanceFamily", record["Instance Family"]);
  copy("aws:ec2:vcpu", record["vCPU"]);
  copy("aws:ec2:ecu", record["ECU"]);
  copy("aws:ec2:memory", record["Memory"]);
  copy("aws:ec2:storage", record["Storage"]);
  copy("aws:ec2:networkPerformance", record["Network Performance"]);
  copy("aws:ec2:physicalProcessor", record["Physical Processor"]);
  copy("aws:ec2:currentGeneration", record["Current Generation"]);
  copy("aws:ec2:operatingSystem", record["Operating System"]);
  copy("aws:ec2:preInstalledSw", record["Pre Installed S/W"]);
  copy("aws:ec2:tenancy", record["Tenancy"]);
  return attributes;
}

function ensureInstance(
  instances: Map<string, Ec2Instance>,
  record: Ec2PriceRecord
): Ec2Instance | undefined {
  const instanceType = record["Instance Type"];
  if (typeof instanceType !== "string" || instanceType === "") return undefined;
  let instance = instances.get(instanceType);
  if (!instance) {
    instance = {
      instanceType,
      attributes: instanceAttributes(record),
      onDemandRate: Number.NaN,
      price: {},
      spotAvgDiscount: 0,
    };
    instances.set(instanceType, instance);
  }
  return instance;
}

/** Spot advisor's historical discount for one instance, `s` in its region/os map. */
export function spotDiscount(
  advisor: unknown,
  regionCode: string,
  operatingSystem: string,
  instanceType: string
): number {
  const discounts = spotDiscountsFrom(advisor, regionCode, operatingSystem);
  return discounts[instanceType] ?? 0;
}

function spotDiscountsFrom(
  advisor: unknown,
  regionCode: string,
  operatingSystem: string
): Record<string, number> {
  const root = advisor as Record<string, unknown> | undefined;
  const byRegion = root?.["spot_advisor"] as Record<string, unknown> | undefined;
  const region = byRegion?.[regionCode] as Record<string, unknown> | undefined;
  const byOs = region?.[operatingSystem] as Record<string, unknown> | undefined;
  const discounts: Record<string, number> = {};
  for (const [instanceType, entry] of Object.entries(byOs ?? {})) {
    const value = Number((entry as Record<string, unknown> | undefined)?.["s"]);
    if (Number.isFinite(value)) discounts[instanceType] = value;
  }
  return discounts;
}

/**
 * Load the instance index for one OS and tenancy.
 *
 * On-demand prices are always fetched: they order the instance list and pick
 * the default instance. Each requested plan adds the rate file(s) it needs.
 */
export async function loadEc2PriceData(query: Ec2PriceQuery): Promise<Ec2PriceData> {
  const instances = new Map<string, Ec2Instance>();

  const onDemand = await Promise.all(
    (["Yes", "No"] as const).map((generation) =>
      fetchRecords(onDemandPath(query, generation), query.regionName, query.cache)
    )
  );
  for (const records of onDemand) {
    for (const record of records) {
      if (record["Unit"] !== "Hrs") continue;
      const instance = ensureInstance(instances, record);
      if (!instance) continue;
      const rate = Number(record["price"]);
      if (Number.isFinite(rate)) instance.onDemandRate = rate;
    }
  }

  const planKeys: string[] = [];
  for (const plan of query.plans) {
    if (plan.model === "computeSavings" || plan.model === "instanceSavings") {
      const key = `${plan.model}:${plan.term}:${paymentToken(plan.payment)}`;
      planKeys.push(key);
      const records = await fetchRecords(
        savingsPath(query, plan),
        query.regionName,
        query.cache
      );
      for (const record of records) {
        const instanceType = record["ec2:InstanceType"];
        if (typeof instanceType !== "string") continue;
        const instance = instances.get(instanceType);
        if (!instance) continue;
        const rate = Number(record["price"]);
        if (!Number.isFinite(rate)) continue;
        instance.price[key] = savingsPlanRate(rate, plan.term, plan.payment);
      }
      continue;
    }
    // Reserved instances: the same file holds the hourly and quantity records.
    const key = `${plan.model}:${plan.term}:${paymentToken(plan.payment)}`;
    planKeys.push(key);
    const pages = await Promise.all(
      (["Yes", "No"] as const).map((generation) =>
        fetchRecords(reservedPath(query, plan, generation), query.regionName, query.cache)
      )
    );
    const hourly = new Map<string, number>();
    const quantity = new Map<string, number>();
    for (const record of pages.flat()) {
      const instanceType = record["Instance Type"];
      if (typeof instanceType !== "string" || !instances.has(instanceType)) continue;
      const price = Number(record["price"]);
      if (!Number.isFinite(price)) continue;
      if (record["Unit"] === "Hrs") hourly.set(instanceType, price);
      if (record["Unit"] === "Quantity") quantity.set(instanceType, price);
    }
    for (const [instanceType, instance] of instances) {
      const rate = reservedRate(hourly.get(instanceType), quantity.get(instanceType), plan.term);
      if (rate) instance.price[key] = rate;
    }
  }

  const order = [...instances.values()]
    .filter((instance) => Number.isFinite(instance.onDemandRate))
    .sort((left, right) => left.onDemandRate - right.onDemandRate)
    .map((instance) => instance.instanceType);

  return {
    instances,
    order,
    requested: {
      regionName: query.regionName,
      tenancy: query.tenancy,
      operatingSystem: query.operatingSystem,
      preInstalledSw: query.preInstalledSw,
      plans: planKeys,
    },
  };
}

/** Historical spot discounts for one region/OS, read from the advisor file once. */
const spotAdvisorMemo = new Map<string, Promise<unknown>>();

export async function loadSpotDiscounts(
  regionCode: string,
  operatingSystem: string,
  cache?: CacheOptions
): Promise<Record<string, number>> {
  const url = "https://spot-bid-advisor.s3.amazonaws.com/spot-advisor-data.json";
  let pending = spotAdvisorMemo.get(url);
  if (!pending) {
    pending = fetchCachedJson<unknown>(url, cache ?? {});
    spotAdvisorMemo.set(url, pending);
  }
  return spotDiscountsFrom(await pending, regionCode, operatingSystem);
}
