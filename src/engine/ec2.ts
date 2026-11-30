/**
 * EC2 advanced-pricing maths, transcribed from the live bundle.
 *
 * The live components are `ec2AdvPricingStrategyMath` (offset 143000-145700 in
 * `analysis/bundle.js`, `E.generateAdvancePricingValues` plus the free functions
 * `v` on-demand, `b` reserved, `y` break-even savings plans, `g` spot) and the
 * workload splitter in module 171 (`sn.b`, offset 861300). `ec2Variable` and
 * `ec2PriceDisplay` are thin readers of `value[path]` on the strategy result.
 *
 * Only the `consistent` workload pattern is implemented. `daily`, `weekly` and
 * `monthly` are separate interactive editors with their own baselines, peaks and
 * duration tables; they stay fail-closed rather than guess the hours they bill.
 */
import { Decimal } from "decimal.js";
import { EngineError } from "./errors.ts";
import { HOURS_IN_MONTH, UTILIZATION_DURATIONS, utilizationHours } from "./units.ts";
import {
  EC2_TOTAL_MONTHS,
  paymentToken,
  termYears,
  type Ec2Instance,
  type Ec2Payment,
  type Ec2Rate,
  type Ec2Tenancy,
  type Ec2Term,
} from "../data/ec2-pricing.ts";

/** The installed per-region fee for dedicated tenancy (live content default). */
export const EC2_PER_REGION_FEE = 2;

export type Ec2WorkloadType = "consistent" | "daily" | "weekly" | "monthly";

export interface Ec2Workload {
  workloadType: Ec2WorkloadType;
  data: unknown;
}

export type Ec2Model =
  | "computeSavings"
  | "instanceSavings"
  | "standard"
  | "convertible"
  | "onDemand"
  | "spot";

/** The saved/held value of `ec2AdvPricingStrategyV2` in the live engine. */
export interface Ec2PricingStrategy {
  selectedOption: string;
  term: "1 Year" | "3 Year";
  upfrontPayment: "None" | "Partial" | "All";
  model: Ec2Model;
  spotDiscount: number;
  utilization: { value: number; unit: string; hours: number };
}

export interface Ec2WorkloadSplit {
  reservedCount: number;
  ondemandCount: number;
  reservedHours: number;
  onDemandHours: number;
  breakeven?: number;
  workloadType: Ec2WorkloadType;
}

export interface Ec2PricingValues {
  onDemandCost: number;
  upfrontCost: number;
  monthlyCost: number;
  totalInstanceHours: number;
  instanceSavingsCost: number;
  computeSavingsCost: number;
}

const MODEL_BY_OPTION: Record<string, Ec2Model> = {
  "compute-savings": "computeSavings",
  "instance-savings": "instanceSavings",
  standard: "standard",
  convertible: "convertible",
  "on-demand": "onDemand",
  spot: "spot",
};

/** The live OS id -> price selector pair (`Object(w.a)` in the bundle). */
export function ec2OperatingSystem(id: string): {
  operatingSystem: string;
  preInstalledSw: string;
} {
  switch (id) {
    case "rhel":
      return { operatingSystem: "RHEL", preInstalledSw: "NA" };
    case "rhel-web":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Web" };
    case "rhel-std":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Std" };
    case "rhel-enterprise":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Ent" };
    case "rhel-ha":
      return { operatingSystem: "Red Hat Enterprise Linux with HA", preInstalledSw: "NA" };
    case "rhel-ha-std":
      return { operatingSystem: "Red Hat Enterprise Linux with HA", preInstalledSw: "SQL Std" };
    case "rhel-ha-enterprise":
      return { operatingSystem: "Red Hat Enterprise Linux with HA", preInstalledSw: "SQL Ent" };
    case "suse":
      return { operatingSystem: "SUSE", preInstalledSw: "NA" };
    case "linux-std":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Std" };
    case "linux-web":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Web" };
    case "linux-enterprise":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Ent" };
    case "windows":
      return { operatingSystem: "Windows", preInstalledSw: "NA" };
    case "windows-std":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Std" };
    case "windows-web":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Web" };
    case "windows-enterprise":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Ent" };
    case "ubuntu-pro":
      return { operatingSystem: "Ubuntu Pro", preInstalledSw: "NA" };
    default:
      return { operatingSystem: "Linux", preInstalledSw: "NA" };
  }
}

/** The tenancy dropdown id -> the price selector value. */
export function ec2Tenancy(id: unknown): Ec2Tenancy {
  switch (String(id ?? "")) {
    case "dedicated":
    case "Dedicated":
      return "Dedicated";
    case "host":
    case "Host":
      return "Host";
    default:
      return "Shared";
  }
}

/** The spot advisor keys its map on the OS family only. */
export function spotOsFamily(operatingSystem: string): string {
  return operatingSystem === "Windows" ? "Windows" : "Linux";
}


export const OPTION_BY_MODEL: Record<Ec2Model, string> = {
  computeSavings: "compute-savings",
  instanceSavings: "instance-savings",
  standard: "standard",
  convertible: "convertible",
  onDemand: "on-demand",
  spot: "spot",
};

/** Term labels the live component saves, and its `1yr`/`3yr` rate keys. */
export function termOf(value: unknown): Ec2Term | undefined {
  const text = String(value ?? "");
  if (text === "1 Year" || text === "1 year" || text === "1yr") return "1yr";
  if (text === "3 Year" || text === "3 year" || text === "3yr") return "3yr";
  return undefined;
}

export function termLabel(term: Ec2Term): "1 Year" | "3 Year" {
  return term === "3yr" ? "3 Year" : "1 Year";
}

export function paymentOf(value: unknown): Ec2Payment | undefined {
  const text = String(value ?? "");
  switch (text) {
    case "None":
    case "No Upfront":
    case "NoUpfront":
      return "No Upfront";
    case "Partial":
    case "Partial Upfront":
    case "PartialUpfront":
      return "Partial Upfront";
    case "All":
    case "Full":
    case "All Upfront":
    case "AllUpfront":
      return "All Upfront";
    default:
      return undefined;
  }
}

export function paymentLabel(payment: Ec2Payment): "None" | "Partial" | "All" {
  switch (payment) {
    case "No Upfront":
      return "None";
    case "Partial Upfront":
      return "Partial";
    default:
      return "All";
  }
}

interface StrategyOption {
  value?: unknown;
  label?: unknown;
  disabledOnTenancy?: unknown;
  hiddenOnTenancy?: unknown;
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => String(entry)) : [];
}

/**
 * Resolve `ec2AdvPricingStrategyV2`'s value: the user's selection when it is
 * complete, otherwise the live defaults (first enabled option, 3 Year, no
 * upfront, 100% utilization). The saved shape is
 * `{selectedOption, term, upfrontPayment, model}` plus the spot discount or the
 * utilization pair, which is what `In.convertToSaveFormat` writes.
 */
export function resolvePricingStrategy(
  component: Record<string, unknown>,
  override: unknown,
  tenancy: Ec2Tenancy
): Ec2PricingStrategy {
  const options = (Array.isArray(component["options"]) ? component["options"] : []).filter(
    (entry): entry is StrategyOption => typeof entry === "object" && entry !== null
  );
  const offered = options.filter((option) => {
    const value = String(option.value ?? "");
    if (listOf(option.hiddenOnTenancy).includes(tenancy.toLowerCase())) return false;
    if (listOf(option.disabledOnTenancy).includes(tenancy.toLowerCase())) return false;
    return value !== "";
  });
  const defaultOption = offered[0] ? String(offered[0].value) : "compute-savings";
  const rawRecord =
    typeof override === "object" && override !== null
      ? (override as Record<string, unknown>)
      : {};
  // Accept both `{selectedOption: ...}` and the spec's `{value: {...}}` wrapper.
  const record =
    typeof rawRecord["value"] === "object" && rawRecord["value"] !== null
      ? (rawRecord["value"] as Record<string, unknown>)
      : rawRecord;
  const selectedOption = String(record["selectedOption"] ?? defaultOption);
  const model = MODEL_BY_OPTION[selectedOption] ?? "computeSavings";
  const term = termOf(record["term"]) ?? "3yr";
  const payment = paymentOf(record["upfrontPayment"]) ?? "No Upfront";
  const discount = Number(record["spotDiscountPercentage"]);
  const utilization = strategyUtilization(record);
  return {
    selectedOption,
    term: termLabel(term),
    upfrontPayment: paymentLabel(payment),
    model,
    spotDiscount: Number.isFinite(discount) ? discount : -1,
    utilization,
  };
}

/** The strategy's rate plan, or undefined when no plan-specific price is needed. */
export function planOf(
  strategy: Ec2PricingStrategy
):
  | { model: "computeSavings" | "instanceSavings" | "standard" | "convertible"; term: Ec2Term; payment: Ec2Payment }
  | undefined {
  const model = strategy.model;
  if (
    model !== "computeSavings" &&
    model !== "instanceSavings" &&
    model !== "standard" &&
    model !== "convertible"
  ) {
    return undefined;
  }
  const term = termOf(strategy.term);
  const payment = paymentOf(strategy.upfrontPayment);
  if (!term || !payment) return undefined;
  return { model, term, payment };
}


/**
 * The rate key the live table rows read (`buildInstanceKey`):
 * `computeSavings:3yr:NoUpfront`.
 */
export function rateKey(model: Ec2Model, term: Ec2Term, payment: Ec2Payment): string {
  return `${model}:${term}:${paymentToken(payment)}`;
}

export function rateFor(
  instance: Ec2Instance,
  model: Ec2Model,
  term: Ec2Term,
  payment: Ec2Payment
): Ec2Rate | undefined {
  return instance.price[rateKey(model, term, payment)];
}

/**
 * Workload splitter, live `sn.b` (`analysis/bundle.js` offset 861300).
 *
 * Reserved-style strategies only need the instance count. The other strategies
 * use the pattern editor's hourly split; only `consistent` is implemented here.
 */
export function splitWorkload(
  workload: Ec2Workload,
  strategy: Ec2Model,
  breakeven = 0
): Ec2WorkloadSplit {
  const workloadType = workload.workloadType;
  if (strategy === "standard" || strategy === "convertible") {
    let reservedCount = 0;
    if (workloadType === "consistent") reservedCount = Number(workload.data);
    else {
      throw unsupportedPattern(workloadType, strategy);
    }
    return {
      reservedCount: Number.isFinite(reservedCount) ? reservedCount : 0,
      ondemandCount: 0,
      reservedHours: 0,
      onDemandHours: 0,
      workloadType,
    };
  }
  if (workloadType !== "consistent") throw unsupportedPattern(workloadType, strategy);
  const count = Number(workload.data);
  const hours = (Number.isFinite(count) ? count : 0) * HOURS_IN_MONTH;
  return {
    reservedCount: Number.isFinite(count) ? count : 0,
    ondemandCount: 0,
    reservedHours: hours,
    onDemandHours: 0,
    breakeven,
    workloadType,
  };
}

function unsupportedPattern(workloadType: Ec2WorkloadType, strategy: Ec2Model): EngineError {
  return new EngineError(
    `the EC2 "${workloadType}" workload pattern is not implemented; ` +
      `only "consistent" can be priced for the "${strategy}" strategy`,
    "UNSUPPORTED_INPUT",
    { workloadType, strategy }
  );
}

/**
 * Dedicated Instances pay the per-region fee for every hour an instance runs:
 * live bills `PER_REGION_FEE * hours` where the hours are the ones the branch
 * computed. Verified against the live editor: one dedicated t3.nano in
 * us-east-2 at 100% is 3.80 + 1,460.00 = 1,463.80, two instances are 7.59 +
 * 1,460.00 = 1,467.59, and one at 50% is 1.90 + 730.00 = 731.90.
 */
function feeUnits(hours: number, tenancy: Ec2Tenancy): number {
  return tenancy === "Dedicated" ? hours * EC2_PER_REGION_FEE : 0;
}

/**
 * The state the live strategy component holds, and that
 * `ec2AdvPricingStrategyMath` reads (`generateAdvancePricingValues`).
 *
 * `selectedResOption` carries the rates of the chosen plan: the price table row
 * for savings plans and reserved instances, or the break-even split for the
 * on-demand and spot tiles.
 */
export interface Ec2StrategyState {
  [key: string]: unknown;
  radioValue: string;
  model: Ec2Model;
  term: string;
  payment: string;
  instanceType: string;
  onDemandRate: number;
  onDemandHours: number;
  spotDiscount: number;
  workload: Ec2Workload;
  split: Ec2WorkloadSplit;
  selectedResOption: {
    singleUpfrontCost: number;
    singleMonthlyCost: number;
  };
}

function emptyValues(): Ec2PricingValues {
  return {
    onDemandCost: 0,
    upfrontCost: 0,
    monthlyCost: 0,
    totalInstanceHours: 0,
    instanceSavingsCost: 0,
    computeSavingsCost: 0,
  };
}

/**
 * Live `E.generateAdvancePricingValues` (`analysis/bundle.js` offset 145130).
 * The four branches are the same four the live function dispatches on.
 */
export function advancePricingFromState(
  state: Ec2StrategyState,
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  const values = emptyValues();
  if (state.model === "onDemand") return onDemandValues(values, state, tenancy);
  if (state.model === "spot") return spotValues(values, state, tenancy);
  if (state.model === "standard" || state.model === "convertible") {
    return reservedValues(values, state, tenancy);
  }
  return savingsPlanValues(values, state, tenancy);
}

function instanceCount(state: Ec2StrategyState): number {
  const raw = state.workload.data;
  const declared =
    state.workload.workloadType === "consistent" && (typeof raw === "number" || typeof raw === "string")
      ? Number(raw)
      : Number.NaN;
  if (Number.isFinite(declared) && declared > 0) return declared;
  const split = state.split.reservedCount + state.split.ondemandCount;
  return split > 0 ? split : 1;
}

function onDemandValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  const count = instanceCount(state);
  let hours = state.onDemandHours;
  let totalHours = state.onDemandHours;
  if (hours > HOURS_IN_MONTH && count > 1) {
    hours = Math.ceil(hours / count);
  } else if (hours <= HOURS_IN_MONTH && count > 1) {
    totalHours = hours * count;
  }
  const perRegionFee = feeUnits(hours, tenancy);
  values.onDemandCost =
    new Decimal(state.onDemandRate).times(count).times(hours).toNumber() + perRegionFee;
  values.totalInstanceHours = totalHours;
  return values;
}

function spotValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  const discount = Number.isFinite(state.spotDiscount) && state.spotDiscount >= 0 ? state.spotDiscount : 0;
  const onDemand = new Decimal(state.onDemandRate).times(state.onDemandHours);
  const factor = new Decimal(100).minus(discount).dividedBy(100);
  const perRegionFee = feeUnits(state.onDemandHours, tenancy);
  values.totalInstanceHours = state.onDemandHours;
  values.onDemandCost = new Decimal(perRegionFee).add(onDemand.times(factor)).toNumber();
  return values;
}

function reservedValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  // Reserved hours still pay the dedicated per-region fee.
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  const count = state.split.reservedCount + state.split.ondemandCount;
  const totalHours = new Decimal(count).times(HOURS_IN_MONTH).toNumber();
  const hourly = new Decimal(state.selectedResOption.singleMonthlyCost)
    .dividedBy(HOURS_IN_MONTH)
    .toNumber();
  const monthly = new Decimal(totalHours).times(hourly).toNumber();
  const upfront = new Decimal(count)
    .times(state.selectedResOption.singleUpfrontCost)
    .toNumber();
  const perRegionFee = feeUnits(totalHours, tenancy);
  values.totalInstanceHours = totalHours;
  values.upfrontCost = upfront;
  values.monthlyCost = new Decimal(monthly).add(perRegionFee).toNumber();
  return values;
}

function savingsPlanValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  // Live `y` adds the dedicated per-region fee only to the break-even display,
  // not to the plan's monthly cost.
  _tenancy: Ec2Tenancy
): Ec2PricingValues {
  const reservedCount = state.split.reservedCount || 0;
  const onDemandHours = state.split.onDemandHours || 0;
  const monthlyCost = state.selectedResOption.singleMonthlyCost;
  const hourly = monthlyCost / HOURS_IN_MONTH;
  const reservedMonthly = new Decimal(reservedCount)
    .times(HOURS_IN_MONTH)
    .times(hourly)
    .toNumber();
  const onDemandCost = new Decimal(state.onDemandRate).times(onDemandHours).toNumber();
  const upfront = new Decimal(reservedCount)
    .times(state.selectedResOption.singleUpfrontCost)
    .toNumber();
  // Live `y` writes only the field its plan owns (`e[F] = I`): the sibling
  // `ec2PriceDisplay` rows for the other plans read 0.
  if (state.model === "instanceSavings") values.instanceSavingsCost = reservedMonthly;
  else values.computeSavingsCost = reservedMonthly;
  values.upfrontCost = upfront;
  values.onDemandCost = onDemandCost;
  values.totalInstanceHours = new Decimal(reservedCount)
    .times(HOURS_IN_MONTH)
    .add(onDemandHours)
    .toNumber();
  return values;
}

/**
 * Effective hourly rate the live `calculateCosts` uses as the break-even hours
 * (`analysis/bundle.js` offset 861180): `(upfront/months + rate*730) /
 * (onDemand*730) * 730`.
 */
export function breakevenHours(options: {
  upfrontRate: number;
  onDemandRate: number;
  effectiveHourlyRate: number;
  term: Ec2Term;
}): number {
  const months = termYears(options.term) * EC2_TOTAL_MONTHS;
  const onDemandMonthly = options.onDemandRate * HOURS_IN_MONTH;
  const effectiveMonthly = options.effectiveHourlyRate * HOURS_IN_MONTH;
  const monthly = options.upfrontRate / months + effectiveMonthly;
  if (onDemandMonthly === 0) return 0;
  const ratio = monthly / onDemandMonthly;
  return Number((ratio * HOURS_IN_MONTH).toFixed(4));
}

/** `ec2Variable`/`ec2PriceDisplay`: read one path out of the strategy result. */
export function strategyPathValue(refer: unknown, path: unknown): number {
  if (typeof path !== "string" || path === "") return 0;
  if (typeof refer !== "object" || refer === null) return 0;
  const value = (refer as Record<string, unknown>)[path];
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

/** Utilization hours a strategy holds for a `consistent` workload. */
export function strategyUtilization(value: unknown): { value: number; unit: string; hours: number } {
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const unit = typeof record["utilizationUnit"] === "string" ? record["utilizationUnit"] : "percentagePerMonth";
  const entered = Number(record["utilizationValue"]);
  const amount = Number.isFinite(entered) ? entered : 100;
  const durationId = UTILIZATION_DURATIONS[unit] ? unit : "percentagePerMonth";
  return {
    value: amount,
    unit,
    hours: utilizationHours(amount, durationId, false),
  };
}

export { HOURS_IN_MONTH };

/** `1yr`/`3yr` from a radio group value such as "1yr" or "3yr". */
export function termsOfRadio(value: string): Ec2Term | undefined {
  if (value === "1yr" || value === "1" || value === "1 Year") return "1yr";
  if (value === "3yr" || value === "3" || value === "3 Year") return "3yr";
  return undefined;
}
