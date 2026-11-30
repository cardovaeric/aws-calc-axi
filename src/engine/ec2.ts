/**
 * EC2 advanced-pricing maths, transcribed from the live bundle.
 *
 * The live components are `ec2AdvPricingStrategyMath` (offset 143000-145700 in
 * `analysis/bundle.js`, `E.generateAdvancePricingValues` plus the free functions
 * `v` on-demand, `b` reserved, `y` break-even savings plans, `g` spot) and the
 * workload splitter in module 171 (`sn.b`, offset 861600). `ec2Variable` and
 * `ec2PriceDisplay` are thin readers of `value[path]` on the strategy result.
 *
 * All four workload graphs are implemented. The editors that produce the value
 * live between offsets 566000-603000: the daily attribute editor
 * (`calculateWorkload("daily", {items, formattedItems, selectedDays})`), the
 * weekly and monthly baseline/peak/duration forms, and the consistent count.
 * The splitter at 856500-862400 turns that value into reserved and on-demand
 * instance hours; the maths at 861100 are the breakeven hours the cost-optimized
 * mix compares each bucket against.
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

/** The order the live workload radio tiles and weekday checkbox grid use. */
export const EC2_WORKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** The live units module (`analysis/bundle.js` offset 114400). */
export const HOURS_IN_DAY = 24;
export const MINUTES_IN_HOUR = 60;
export const HOURS_PER_WEEK = 168;
export const AVG_WEEKS_IN_MONTH = 4.345238095238095;

/** One daily spike pattern, in the live editor's raw (redux) shape. */
export interface Ec2DailyItem {
  id?: string;
  baseline: string;
  peak: string;
  hours: string;
  minutes: string;
  days: Record<string, { value?: boolean; disabled?: boolean }>;
}

/** One weekly/monthly baseline/peak/duration entry, live `this.state.item`. */
export interface Ec2SpikeEntry {
  value: string;
  isInError?: boolean;
}

export interface Ec2SpikeWorkloadData {
  baseline: Ec2SpikeEntry;
  peak: Ec2SpikeEntry;
  days: Ec2SpikeEntry;
  hours: Ec2SpikeEntry;
  minutes: Ec2SpikeEntry;
  [key: string]: unknown;
}

export interface Ec2Workload {
  [key: string]: unknown;
  workloadType: Ec2WorkloadType;
  data: unknown;
  selectedDays?: string[];
}

/**
 * The two shapes live keeps for a workload.
 *
 * The redux `value` (what the strategy maths reads in a live session) is the raw
 * editor state: daily `data[].days` is a `{Sunday: {value, disabled}, ...}` map.
 * The saved `calculationComponents[id].value` is the display shape, because
 * `convertToSaveFormat` is called with `initialState`: daily `data[].days` is an
 * array of selected day names. `We` (offset 3010731) converts the saved shape
 * back to the raw one on rehydration.
 */
export interface Ec2WorkloadShapes {
  raw: Ec2Workload;
  display: Ec2Workload;
}

export type Ec2Model =
  | "computeSavings"
  | "instanceSavings"
  | "standard"
  | "convertible"
  | "costOptimized"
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

/** The live radio value -> model map (`legacyStrategy` and the V2 resolver). */
export function modelOfOption(value: string): Ec2Model {
  switch (value) {
    case "compute-savings":
    case "computeSavings":
      return "computeSavings";
    case "instance-savings":
    case "instanceSavings":
      return "instanceSavings";
    case "reserved":
    case "standard":
      return "standard";
    case "convertible":
      return "convertible";
    case "cost-optimized":
    case "costOptimized":
      return "costOptimized";
    case "on-demand":
    case "ondemand":
    case "onDemand":
      return "onDemand";
    case "spot":
      return "spot";
    default:
      return "computeSavings";
  }
}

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
  costOptimized: "cost-optimized",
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
  const model = modelOfOption(selectedOption);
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
  if (model === "costOptimized") {
    // The legacy cost-optimized table is the reserved plan. Its default row is
    // the first row whose term is 1 Year, payment is None and model is "No":
    // live `getSelectedItem` (offset 143454) seeds the selection with
    // `{term:"1 Year", payment:"None", model:"No"}` when the previous
    // selection is nil/empty, then keeps a row only when
    // `!!isNil(row.model) || equals(row.model, "No")`. Standard rows carry
    // "No" and convertible rows "Yes", so the default is standard 1yr.
    return { model: "standard", term: "1yr", payment: "No Upfront" };
  }
  if (model !== "computeSavings" && model !== "instanceSavings" && model !== "standard" && model !== "convertible") {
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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

/** A weekly/monthly field's numeric text, live `x.value`. */
function entryValue(value: unknown): unknown {
  return asRecord(value)?.["value"] ?? value;
}

/** True when a daily item's `days` map (raw) or day-name list (saved) selects a day. */
function daySelected(days: unknown, day: string): boolean {
  if (Array.isArray(days)) return days.map(String).includes(day);
  const record = asRecord(days);
  if (!record) return false;
  const entry = record[day];
  if (typeof entry === "object" && entry !== null) return Boolean((entry as Record<string, unknown>)["value"]);
  return Boolean(entry);
}

function dayNames(days: unknown): string[] {
  return EC2_WORKDAYS.filter((day) => daySelected(days, day));
}

function textField(
  record: Record<string, unknown>,
  key: string,
  componentId: string
): string {
  const raw = record[key];
  // The live editors are `type: "number"` inputs, so a pattern always carries a
  // numeric string. Anything else is a malformed spec: fail closed instead of
  // letting Number() turn it into NaN hours.
  if ((typeof raw === "number" && Number.isFinite(raw)) || (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw)))) {
    return String(raw);
  }
  throw new EngineError(
    `the EC2 workload pattern "${String(record["workloadType"] ?? "daily")}" needs a ` +
      `numeric "${key}" value for every pattern in its data`,
    "UNSUPPORTED_INPUT",
    { componentId, field: key }
  );
}

function spikeField(
  data: Record<string, unknown>,
  key: string,
  workloadType: string,
  componentId: string
): Ec2SpikeEntry {
  const entry = asRecord(data[key]);
  const raw = entry ? entry["value"] : data[key];
  const numeric =
    (typeof raw === "number" && Number.isFinite(raw)) ||
    (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw)));
  if (!numeric) {
    throw new EngineError(
      `the EC2 "${workloadType}" workload pattern needs a numeric "${key}" value`,
      "UNSUPPORTED_INPUT",
      { componentId, field: key }
    );
  }
  return { value: String(raw), isInError: entry?.["isInError"] === true };
}

/**
 * Read a workload override (or the saved value) into the two live shapes.
 *
 * A bare scalar is the `consistent` instance count, matching what the consistent
 * editor saves. Unknown pattern ids fail closed instead of guessing hours.
 */
export function normalizeWorkload(value: unknown, componentId = ""): Ec2WorkloadShapes {
  if (value === undefined || value === null || value === "") {
    const consistent: Ec2Workload = { workloadType: "consistent", data: "1" };
    return { raw: consistent, display: consistent };
  }
  if (typeof value === "string" || typeof value === "number") {
    const consistent: Ec2Workload = { workloadType: "consistent", data: String(value) };
    return { raw: consistent, display: consistent };
  }
  const record = asRecord(value);
  if (!record) {
    throw new EngineError("the EC2 workload value must be an object or a scalar", "UNSUPPORTED_INPUT", {
      componentId,
    });
  }
  const wrapped = asRecord(record["value"]);
  const fields = record["workloadType"] === undefined && wrapped ? wrapped : record;
  const workloadType = String(fields["workloadType"] ?? "consistent");
  if (
    workloadType !== "consistent" &&
    workloadType !== "daily" &&
    workloadType !== "weekly" &&
    workloadType !== "monthly"
  ) {
    throw unsupportedPattern(workloadType, "computeSavings");
  }
  if (workloadType === "consistent") {
    const data = fields["data"] ?? "1";
    if (typeof data === "object" && data !== null) {
      throw new EngineError(
        `the EC2 "consistent" workload pattern needs a scalar instance count`,
        "UNSUPPORTED_INPUT",
        { componentId }
      );
    }
    const consistent: Ec2Workload = { workloadType, data: String(data) };
    return { raw: consistent, display: consistent };
  }
  if (workloadType === "daily") {
    const items = fields["data"];
    if (!Array.isArray(items)) {
      throw new EngineError(
        'the EC2 "daily" workload pattern needs a data array of spike patterns',
        "UNSUPPORTED_INPUT",
        { componentId }
      );
    }
    const rawItems: Ec2DailyItem[] = [];
    const displayItems: Array<Record<string, unknown>> = [];
    for (const entry of items) {
      const item = asRecord(entry);
      if (!item) {
        throw new EngineError(
          'the EC2 "daily" workload pattern has a non-object data entry',
          "UNSUPPORTED_INPUT",
          { componentId }
        );
      }
      const baseline = textField(item, "baseline", componentId);
      const peak = textField(item, "peak", componentId);
      const hours = textField(item, "hours", componentId);
      const minutes = textField(item, "minutes", componentId);
      const daysRaw = item["days"];
      if (daysRaw === undefined || daysRaw === null) {
        throw new EngineError(
          'the EC2 "daily" workload pattern needs a "days" map for every pattern',
          "UNSUPPORTED_INPUT",
          { componentId }
        );
      }
      const selected = dayNames(daysRaw);
      const rawDays: Record<string, { value: boolean; disabled: boolean }> = {};
      for (const day of EC2_WORKDAYS) {
        const dayEntry = asRecord(asRecord(daysRaw)?.[day]);
        rawDays[day] = {
          value: selected.includes(day),
          disabled: dayEntry?.["disabled"] === true,
        };
      }
      const id = typeof item["id"] === "string" ? item["id"] : undefined;
      rawItems.push({
        ...(id === undefined ? {} : { id }),
        baseline,
        peak,
        hours,
        minutes,
        days: rawDays,
      });
      displayItems.push({
        ...(id === undefined ? {} : { id }),
        baseline,
        peak,
        hours,
        minutes,
        days: selected,
      });
    }
    const explicitDays = Array.isArray(fields["selectedDays"])
      ? (fields["selectedDays"] as unknown[]).map(String).filter(isWorkday)
      : undefined;
    const union = new Set<string>();
    for (const item of rawItems) {
      for (const day of dayNames(item.days)) union.add(day);
    }
    const selectedDays = explicitDays ?? EC2_WORKDAYS.filter((day) => union.has(day));
    const raw: Ec2Workload = { workloadType, data: rawItems };
    const display: Ec2Workload = { workloadType, data: displayItems };
    if (selectedDays.length > 0) {
      raw.selectedDays = selectedDays;
      display.selectedDays = selectedDays;
    }
    return { raw, display };
  }
  // weekly and monthly share the baseline/peak/duration item shape.
  const data = asRecord(fields["data"]);
  if (!data) {
    throw new EngineError(
      `the EC2 "${workloadType}" workload pattern needs a baseline/peak/duration object`,
      "UNSUPPORTED_INPUT",
      { componentId }
    );
  }
  const item: Ec2SpikeWorkloadData = {
    baseline: spikeField(data, "baseline", workloadType, componentId),
    peak: spikeField(data, "peak", workloadType, componentId),
    days: spikeField(data, "days", workloadType, componentId),
    hours: spikeField(data, "hours", workloadType, componentId),
    minutes: spikeField(data, "minutes", workloadType, componentId),
  };
  const workload: Ec2Workload = { workloadType, data: item };
  return { raw: workload, display: workload };
}

function isWorkday(value: string): boolean {
  return (EC2_WORKDAYS as readonly string[]).includes(value);
}

/**
 * The live `getConfigSummaryString` (`analysis/bundle.js` offset 598567).
 *
 * It runs on the display shape (daily `days` is a day-name array), which is why
 * daily prints `Workload days: Monday, ...` and weekly/monthly read `.value`.
 */
export function workloadSummary(workload: Ec2Workload): string {
  const workloadType = workload.workloadType;
  const capitalized = workloadType.charAt(0).toUpperCase() + workloadType.slice(1);
  let detail: string;
  // Live branches on `isNaN(Number(data))`, not on the pattern id. That is why
  // an empty daily array (Number([]) === 0) prints "Number of instances: ".
  if (!Number.isNaN(Number(workload.data))) {
    detail = `Number of instances: ${String(workload.data)}`;
  } else if (workloadType === "daily") {
    const items = Array.isArray(workload.data) ? workload.data : [];
    detail = items
      .map((entry) => {
        const item = asRecord(entry) ?? {};
        return (
          `(Workload days: ${dayNames(item["days"]).join(", ")}, ` +
          `Baseline: ${String(item["baseline"] ?? "")}, ` +
          `Peak: ${String(item["peak"] ?? "")}, ` +
          `Duration of peak: ${String(item["hours"] ?? "")} Hr ` +
          `${String(item["minutes"] ?? "")} Min)`
        );
      })
      .join("");
  } else {
    const data = asRecord(workload.data) ?? {};
    const value = (key: string): string => String(entryValue(data[key]) ?? "");
    detail =
      `Baseline: ${value("baseline")}, Peak: ${value("peak")}, ` +
      `Duration of peak: ${value("days")} Day ${value("hours")} Hr ${value("minutes")} Min`;
  }
  return `Workload (${capitalized}, ${detail})`;
}

/**
 /**
 * Workload splitter, live `sn.b` (`analysis/bundle.js` offset 861600).
 *
 * Reserved-style strategies only need the instance count (`reservedCount`);
 * every other strategy uses the pattern editor's hourly split. The graph
 * functions are live `a` (daily, 856620), `c` (weekly, 860500), `s` (monthly,
 * 859100) and `l` (consistent, 861330); each bucket is compared against the
 * breakeven hours the caller passes (live `h`, 861100).
 */
export function splitWorkload(
  workload: Ec2Workload,
  strategy: Ec2Model,
  breakeven = 0
): Ec2WorkloadSplit {
  const workloadType = workload.workloadType;
  if (strategy === "standard" || strategy === "convertible") {
    const reservedCount = reservedInstanceCount(workload);
    return {
      reservedCount: Number.isFinite(reservedCount) ? reservedCount : 0,
      ondemandCount: 0,
      reservedHours: 0,
      onDemandHours: 0,
      workloadType,
    };
  }
  switch (workloadType) {
    case "consistent": {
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
    case "daily":
      return { ...dailySplit(workload, breakeven), breakeven, workloadType };
    case "weekly":
      return { ...spikeSplit(workload, "weekly", breakeven), breakeven, workloadType };
    case "monthly":
      return { ...spikeSplit(workload, "monthly", breakeven), breakeven, workloadType };
    default:
      throw unsupportedPattern(workloadType, strategy);
  }
}

/** Live `reservedCount` for a reserved-style strategy (offset 861630). */
function reservedInstanceCount(workload: Ec2Workload): number {
  switch (workload.workloadType) {
    case "consistent":
      return Number(workload.data);
    case "daily": {
      const items = Array.isArray(workload.data) ? workload.data : [];
      return items.reduce<number>((max, entry) => {
        const item = asRecord(entry) ?? {};
        const count = Number(item["baseline"]) + Number(item["peak"]);
        return count > max ? count : max;
      }, 0);
    }
    case "weekly":
    case "monthly": {
      const data = asRecord(workload.data) ?? {};
      return Number(entryValue(data["peak"])) + Number(entryValue(data["baseline"]));
    }
    default:
      return 0;
  }
}

function round4(value: number): number {
  return Number(value.toFixed(4));
}

/** One instance slot's weekday hours, live `p` inside `a` (offset 857700). */
function slotHours(
  slot: number,
  day: { baseline: number; totalInstance: number; totalHours: number }
): number {
  if (slot <= day.baseline) return HOURS_IN_DAY;
  if (slot <= day.totalInstance) return day.totalHours;
  return 0;
}

/**
 * Live `a` (daily spike traffic, offset 856620).
 *
 * The editor's items become one "instance slot" per baseline/peak count: slots
 * up to the baseline run all day, slots up to the peak run the entered peak
 * duration, and each slot's weekly hours are normalized by
 * `AVG_WEEKS_IN_MONTH` and capped at 730. A slot is reserved when its monthly
 * hours exceed the breakeven.
 */
function dailySplit(
  workload: Ec2Workload,
  breakeven: number
): Pick<Ec2WorkloadSplit, "reservedCount" | "ondemandCount" | "reservedHours" | "onDemandHours"> {
  const items = Array.isArray(workload.data) ? workload.data : [];
  const days: Record<string, { baseline: number; totalInstance: number; totalHours: number }> = {};
  for (const day of EC2_WORKDAYS) {
    days[day] = { baseline: 0, totalInstance: 0, totalHours: 0 };
  }
  let maxCount = 0;
  for (const entry of items) {
    const item = asRecord(entry) ?? {};
    const totalMinutes = Number(item["hours"]) + Number(item["minutes"]) / MINUTES_IN_HOUR;
    const totalHours = Number.isFinite(totalMinutes) ? round4(totalMinutes) : 0;
    const totalInstance = Math.max(Number(item["peak"]), Number(item["baseline"]));
    const baseline = Number(item["baseline"]);
    if (totalInstance > maxCount) maxCount = totalInstance;
    const selected = item["days"];
    for (const day of EC2_WORKDAYS) {
      if (!daySelected(selected, day)) continue;
      days[day] = { baseline, totalInstance, totalHours };
    }
  }

  let reservedCount = 0;
  let ondemandCount = 0;
  let reservedHours = 0;
  let onDemandHours = 0;
  for (let slot = 1; slot <= maxCount; slot++) {
    let week = 0;
    for (const day of EC2_WORKDAYS) {
      week += slotHours(slot, days[day]!);
    }
    const perWeek = round4(week);
    const perMonth = Math.min(round4(perWeek * AVG_WEEKS_IN_MONTH), HOURS_IN_MONTH);
    if (perMonth <= 0) continue;
    if (perMonth > breakeven) {
      reservedHours += perMonth;
      reservedCount += 1;
    } else {
      onDemandHours += perMonth;
      ondemandCount += 1;
    }
  }
  return { reservedCount, ondemandCount, reservedHours, onDemandHours };
}

/**
 * Live `s` (monthly, offset 859100) and `c` (weekly, offset 860500).
 *
 * Both forms bill the baseline count for a whole month and the peak count for
 * the entered duration. The monthly form caps the duration at 730 hours and the
 * weekly form at 168 hours, then normalizes by `AVG_WEEKS_IN_MONTH`. The two
 * live reducers differ in one detail that is reproduced here: weekly adds each
 * row's count, monthly overwrites the count with the last row's count.
 */
function spikeSplit(
  workload: Ec2Workload,
  pattern: "weekly" | "monthly",
  breakeven: number
): Pick<Ec2WorkloadSplit, "reservedCount" | "ondemandCount" | "reservedHours" | "onDemandHours"> {
  const data = asRecord(workload.data) ?? {};
  const baseline = Number(entryValue(data["baseline"]));
  const peak = Number(entryValue(data["peak"]));
  const rawDuration =
    Number(entryValue(data["days"])) * HOURS_IN_DAY +
    Number(entryValue(data["hours"])) +
    Number(entryValue(data["minutes"])) / MINUTES_IN_HOUR;
  // Live: `... || 0` then `Math.min(isNaN(u) ? 0 : u, cap)`.
  const durationHours = Math.min(
    Number.isNaN(rawDuration) ? 0 : rawDuration || 0,
    pattern === "weekly" ? HOURS_PER_WEEK : HOURS_IN_MONTH
  );
  const delta = peak - baseline;
  const peakMonthlyHours =
    pattern === "weekly" ? durationHours * AVG_WEEKS_IN_MONTH : durationHours;
  const peakInstanceHours = delta * peakMonthlyHours;
  const peakType =
    peakMonthlyHours > breakeven ? "Reserved" : "On-Demand";
  const rows =
    pattern === "weekly"
      ? [
          {
            count: baseline,
            instanceHours: baseline * HOURS_IN_MONTH,
            type: HOURS_IN_MONTH > breakeven ? "Reserved" : "On-Demand",
            accumulate: true,
          },
          {
            count: delta,
            instanceHours: round4(peakInstanceHours),
            type: peakMonthlyHours > 0 ? peakType : "",
            accumulate: true,
          },
        ]
      : [
          {
            count: baseline,
            instanceHours: baseline * HOURS_IN_MONTH,
            type: "Reserved",
            accumulate: false,
          },
          {
            count: delta,
            instanceHours: round4(peakInstanceHours),
            type: peakType,
            accumulate: false,
          },
        ];

  let reservedCount = 0;
  let ondemandCount = 0;
  let reservedHours = 0;
  let onDemandHours = 0;
  for (const row of rows) {
    const count = Math.trunc(row.count) || 0;
    if (row.type === "Reserved") {
      reservedHours += row.instanceHours;
      reservedCount = row.accumulate ? reservedCount + count : count;
    } else {
      // Live routes a `""` type (weekly zero-peak row) into the on-demand bucket.
      onDemandHours += row.instanceHours;
      ondemandCount = row.accumulate ? ondemandCount + count : count;
    }
  }
  return { reservedCount, ondemandCount, reservedHours, onDemandHours };
}

function unsupportedPattern(workloadType: string, strategy: Ec2Model): EngineError {
  return new EngineError(
    `the EC2 "${workloadType}" workload pattern is not implemented; ` +
      `choose consistent, daily, weekly or monthly for the "${strategy}" strategy`,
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
  if (state.model === "costOptimized") return costOptimizedValues(values, state, tenancy);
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
  // Live `b` writes `new Decimal(v).mul(730).toFixed(0)`: whole instance hours.
  const totalHours = Number(new Decimal(count).times(HOURS_IN_MONTH).toFixed(0));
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
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  return breakEvenValues(
    values,
    state,
    tenancy,
    state.model === "instanceSavings" ? "instanceSavingsCost" : "computeSavingsCost"
  );
}

/**
 * The cost-optimized plan is the live break-even mix (`y`, offset 129468) with
 * `pricingModel["cost-optimized"].cost = "monthlyCost"` (offset 137020): the
 * reserved share lands in the `monthlyCost` field the "Reserved instances cost"
 * row reads, the on-demand share in `onDemandCost`, and the sibling savings-plan
 * fields stay 0.
 */
function costOptimizedValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  tenancy: Ec2Tenancy
): Ec2PricingValues {
  return breakEvenValues(values, state, tenancy, "monthlyCost");
}

/**
 * Live `y` (offset 129468): the reserved count times the row's monthly rate is
 * the plan's monthly cost, and the split's on-demand hours times the on-demand
 * rate is the rest. `costField` is the `pricingModel[plan].cost` field the plan
 * owns; the sibling displays read 0.
 */
function breakEvenValues(
  values: Ec2PricingValues,
  state: Ec2StrategyState,
  // Live `y` adds the dedicated per-region fee only to the break-even display,
  // not to the plan's monthly cost.
  _tenancy: Ec2Tenancy,
  costField: "monthlyCost" | "instanceSavingsCost" | "computeSavingsCost"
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
  values[costField] = reservedMonthly;
  values.upfrontCost = upfront;
  values.onDemandCost = onDemandCost;
  // Live `y` writes `new Decimal(reserved*730 + onDemandHours).toFixed(0)`.
  values.totalInstanceHours = Number(
    new Decimal(reservedCount).times(HOURS_IN_MONTH).add(onDemandHours).toFixed(0)
  );
  return values;
}

/**
 * Effective hourly rate the live `calculateCosts` uses as the break-even hours
 * (`analysis/bundle.js` offset 861365): `(upfront/months + rate*730) /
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

/**
 * The duration labels the calculator saves in `utilizationUnit`, mapped to the
 * internal duration ids. Live stores the label the dropdown shows, so its own
 * saved payloads read `"Hours/Week"` and `"% Utilization/Month"`; the internal
 * ids (`hoursPerWeek`) are what `UTILIZATION_DURATIONS` is keyed by.
 *
 * Evidence: the Bulk import EC2 Dedicated Hosts payload in
 * `receipts/probes/w46-amazon-ec2-dedicated-hosts-live-writes.json` saves
 * `"utilizationUnit": "Hours/Week"`, and the live editor recomputes that row at
 * 100 hours a week (`100 / 168 * 730 = 434.52` hours a month).
 */
const UTILIZATION_UNIT_LABELS: Record<string, string> = {
  "% Utilization/Month": "percentagePerMonth",
  "%Utilized/Month": "percentagePerMonth",
  "Hours/Day": "hoursPerDay",
  "Hours/Week": "hoursPerWeek",
  "Hours/Month": "hoursPerMonth",
  "Minutes/Day": "minutesPerDay",
  "Minutes/Month": "minutesPerMonth",
};

/** The internal duration id for a saved utilization unit (id or live label). */
export function utilizationDurationId(unit: string): string {
  if (UTILIZATION_DURATIONS[unit]) return unit;
  const labelled = UTILIZATION_UNIT_LABELS[unit];
  return labelled && UTILIZATION_DURATIONS[labelled] ? labelled : "percentagePerMonth";
}

/** Utilization hours a strategy holds for a `consistent` workload. */
export function strategyUtilization(value: unknown): { value: number; unit: string; hours: number } {
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const unit = typeof record["utilizationUnit"] === "string" ? record["utilizationUnit"] : "percentagePerMonth";
  const entered = Number(record["utilizationValue"]);
  const amount = Number.isFinite(entered) ? entered : 100;
  return {
    value: amount,
    unit,
    hours: utilizationHours(amount, utilizationDurationId(unit), false),
  };
}

export { HOURS_IN_MONTH };

/** `1yr`/`3yr` from a radio group value such as "1yr" or "3yr". */
export function termsOfRadio(value: string): Ec2Term | undefined {
  if (value === "1yr" || value === "1" || value === "1 Year") return "1yr";
  if (value === "3yr" || value === "3" || value === "3 Year") return "3yr";
  return undefined;
}
