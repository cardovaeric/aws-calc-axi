/**
 * Prefetch the EC2 instance price index a template's `ec2PriceFetcher`
 * component needs.
 *
 * The engine is synchronous, so - like `prepareColumnForms` - the service
 * evaluator resolves the tenancy, the operating system, and the selected
 * pricing strategy first, fetches exactly the price files those values need,
 * and hands the index to the template evaluation.
 */
import type { CacheOptions } from "../cache.ts";
import { loadEc2PriceData, loadSpotDiscounts, type Ec2PriceData } from "../data/ec2-pricing.ts";
import {
  loadEc2HostPriceData,
  type Ec2HostPriceLoader,
} from "../data/dedicated-host-pricing.ts";
import {
  templateComponents,
  type Component,
  type ServiceDefinition,
  type Template,
} from "../data/definitions.ts";
import { EngineError } from "./errors.ts";
import {
  ec2OperatingSystem,
  ec2Tenancy,
  modelOfOption,
  paymentLabel,
  planOf,
  resolvePricingStrategy,
  spotOsFamily,
  termLabel,
  termsOfRadio,
  type Ec2PricingStrategy,
} from "./ec2.ts";
import { CURRENCY } from "../endpoints.ts";

export interface Ec2Prefetch {
  /** The `pricing` component id the index belongs to. */
  fetcherId: string;
  data: Ec2PriceData;
  strategy: Ec2PricingStrategy;
  /** Historical spot discounts for this region and OS family. */
  spot: Record<string, number>;
}

export interface PrepareEc2Options {
  definition: ServiceDefinition;
  template: Template;
  overrides: Record<string, unknown>;
  regionCode: string;
  regionName: string;
  currency?: string;
  cache?: CacheOptions;
  /** Test seam for the dedicated-host price index (`tenancy=host`). */
  hostPriceLoader?: Ec2HostPriceLoader;
}

function scalarOverride(value: unknown): unknown {
  if (typeof value === "object" && value !== null && "value" in value) {
    return (value as Record<string, unknown>)["value"];
  }
  return value;
}

function dropdownDefault(component: Component, override: unknown): string {
  const direct = scalarOverride(override);
  if (typeof direct === "string" && direct !== "") return direct;
  const declared = component["defaultDropDownItem"];
  if (typeof declared === "string" && declared !== "") return declared;
  const options = Array.isArray(component["options"]) ? component["options"] : [];
  const first = options[0] as Record<string, unknown> | undefined;
  const id = first?.["id"] ?? first?.["value"];
  return typeof id === "string" ? id : "";
}

function findComponent(
  inputs: Component[],
  predicate: (component: Component) => boolean
): Component | undefined {
  return inputs.find(predicate);
}

/**
 * One prefetch per template: the live EC2 templates have a single
 * `ec2PriceFetcher`, and every consumer reads the same instance index.
 */
export async function prepareEc2Price(
  options: PrepareEc2Options
): Promise<Ec2Prefetch | undefined> {
  const currency = options.currency ?? CURRENCY;
  const inputs: Component[] = [];
  for (const { inputs: cardInputs } of templateComponents(options.template).cards) {
    inputs.push(...cardInputs);
  }
  const fetcher = findComponent(inputs, (component) => component.subType === "ec2PriceFetcher");
  if (!fetcher) return undefined;

  const refers = Array.isArray(fetcher["refers"])
    ? (fetcher["refers"] as Array<Record<string, unknown>>)
    : [];
  const tenancyRef = refers.find((entry) => entry["variableId"] === "tenancy");
  const tenancyComponent = tenancyRef
    ? inputs.find((component) => component.id === String(tenancyRef["variableId"]))
    : findComponent(inputs, (component) => component.id === "tenancy");
  const constantTenancy = fetcher["tenancy"];
  const tenancyId =
    typeof constantTenancy === "string" && constantTenancy !== ""
      ? constantTenancy
      : tenancyComponent
        ? dropdownDefault(tenancyComponent, options.overrides[tenancyComponent.id])
        : "shared";

  const tenancy = ec2Tenancy(tenancyId);
  // The dedicated-host tenancy hides the operating-system dropdown and prices
  // the host from dedicatedhost-calc, so it never reads the OS selector.
  if (tenancy === "Host") {
    return prepareHostTenancy({ inputs, fetcher, options, currency });
  }

  const osRef = refers.find((entry) => entry["variableId"] === "selectedOS");
  const osComponent = osRef
    ? inputs.find((component) => component.id === String(osRef["variableId"]))
    : findComponent(inputs, (component) => component.id === "selectedOS");
  if (!osComponent) {
    throw new EngineError(
      `ec2PriceFetcher "${fetcher.id}" has no operating system reference`,
      "BAD_DEFINITION",
      { componentId: fetcher.id }
    );
  }
  const osId = dropdownDefault(osComponent, options.overrides[osComponent.id]);
  const os = ec2OperatingSystem(osId);

  const strategy = await resolveStrategy(inputs, options, tenancy);
  const plan = planOf(strategy);

  const data = await loadEc2PriceData({
    regionName: options.regionName,
    currency,
    tenancy,
    operatingSystem: os.operatingSystem,
    preInstalledSw: os.preInstalledSw,
    license: "No License required",
    plans: plan ? [plan] : [],
    ...(options.cache ? { cache: options.cache } : {}),
  });

  const spot: Record<string, number> =
    strategy.model === "spot"
      ? await loadSpotDiscounts(
          options.regionCode,
          spotOsFamily(os.operatingSystem),
          options.cache
        )
      : {};

  return { fetcherId: fetcher.id, data, strategy, spot };
}

/**
 * The host family the template's `ec2InstanceSearch` selects, or `""`.
 *
 * The search's saved value is the instance-type (here: host family) name, so a
 * spec's override is the family itself or an object carrying it.
 */
function requestedHostFamily(inputs: Component[], overrides: Record<string, unknown>): string {
  const search = inputs.find((component) => component.subType === "ec2InstanceSearch");
  if (!search) return "";
  const raw = scalarOverride(overrides[search.id]);
  if (typeof raw === "string") return raw;
  if (typeof raw === "object" && raw !== null) {
    const record = raw as Record<string, unknown>;
    const direct = record["instanceType"] ?? record["instanceName"];
    if (typeof direct === "string") return direct;
    const attributes = record["attributes"];
    if (typeof attributes === "object" && attributes !== null) {
      const name = (attributes as Record<string, unknown>)["aws:ec2:instanceType"];
      if (typeof name === "string") return name;
    }
  }
  return "";
}

/**
 * `tenancy=host`: live prices the dedicated host from `dedicatedhost-calc` and
 * adds the dedicated-host EBS card, exactly like the shared path adds EBS.
 *
 * The host model is the EC2 form's own strategy, so the host rate has to reach
 * the same `ec2AdvPricingStrategyMath` state shape. `loadEc2HostPriceData`
 * builds that index from the `dedicatedhost-calc` records, which carry On-Demand
 * and Reserved rates only: a savings-plan or convertible selection has no host
 * record and refuses with a named reason rather than borrowing an unrelated
 * rate.
 */
async function prepareHostTenancy(args: {
  inputs: Component[];
  fetcher: Component;
  options: PrepareEc2Options;
  currency: string;
}): Promise<Ec2Prefetch> {
  const { inputs, fetcher, options, currency } = args;
  const strategy = await resolveStrategy(inputs, options, "Host");
  if (strategy.model === "spot") {
    throw new EngineError(
      "dedicatedhost-calc publishes no Spot rate for dedicated hosts; " +
        "choose On-Demand or a Standard Reserved host",
      "UNSUPPORTED_INPUT",
      { componentId: fetcher.id, model: strategy.model }
    );
  }
  if (strategy.model === "costOptimized") {
    throw new EngineError(
      "the cost-optimized strategy is not implemented for dedicated hosts: " +
        "dedicatedhost-calc prices On-Demand and Standard Reserved hosts only",
      "UNSUPPORTED_INPUT",
      { componentId: fetcher.id, model: strategy.model }
    );
  }

  const family = requestedHostFamily(inputs, options.overrides);
  if (family === "") {
    throw new EngineError(
      "the EC2 dedicated-host tenancy needs a host family: set the " +
        "ec2InstanceSearch value (for example \"m5\") so dedicatedhost-calc can " +
        "price the host",
      "UNSUPPORTED_INPUT",
      { componentId: fetcher.id, tenancy: "Host" }
    );
  }

  const plan = planOf(strategy);
  const loader = options.hostPriceLoader ?? loadEc2HostPriceData;
  const data = await loader({
    regionName: options.regionName,
    families: [family],
    ...(plan ? { plan } : {}),
    currency,
    ...(options.cache ? { cache: options.cache } : {}),
  });

  return { fetcherId: fetcher.id, data, strategy, spot: {} };
}

/**
 * Resolve the template's pricing strategy before fetching.
 *
 * Three component shapes exist: `ec2AdvPricingStrategyV2` (radio cards with a
 * plan/term/payment selection), `pricingStrategy` (three radio groups, the
 * newer quick-estimate table) and `ec2AdvPricingStrategy` (the legacy table
 * driven by a separate `pricingStrategySelection` radio group).
 */
async function resolveStrategy(
  inputs: Component[],
  options: PrepareEc2Options,
  tenancy: ReturnType<typeof ec2Tenancy>
): Promise<Ec2PricingStrategy> {
  const v2 = inputs.find((component) => component.subType === "ec2AdvPricingStrategyV2");
  if (v2) {
    return resolvePricingStrategy(v2, options.overrides[v2.id], tenancy);
  }
  const groups = inputs.find((component) => component.subType === "pricingStrategy");
  if (groups) {
    return resolveRadioGroupsStrategy(groups, options.overrides[groups.id]);
  }
  const legacy = inputs.find((component) => component.subType === "ec2AdvPricingStrategy");
  if (legacy) {
    const selection = inputs.find(
      (component) => component.subType === "radioTiles" && component.id === "pricingStrategySelection"
    );
    const value = selection
      ? String(
          scalarOverride(options.overrides[selection.id]) ??
            selection["defaultSelection"] ??
            "instance-savings"
        )
      : "instance-savings";
    return legacyStrategy(value);
  }
  const anyFetcher = inputs.find((component) => component.subType === "ec2PriceFetcher");
  throw new EngineError(
    `ec2PriceFetcher "${anyFetcher?.id ?? "unknown"}" is missing its pricing strategy input`,
    "BAD_DEFINITION",
    { componentId: anyFetcher?.id ?? "" }
  );
}

/** `pricingStrategy`: three radio groups (model, term, payment). */
function resolveRadioGroupsStrategy(
  component: Component,
  override: unknown
): Ec2PricingStrategy {
  const rawRecord =
    typeof override === "object" && override !== null
      ? (override as Record<string, unknown>)
      : {};
  const record =
    typeof rawRecord["value"] === "object" && rawRecord["value"] !== null
      ? (rawRecord["value"] as Record<string, unknown>)
      : rawRecord;
  const groups = Array.isArray(component["radioGroups"])
    ? (component["radioGroups"] as Array<Record<string, unknown>>)
    : [];
  const pick = (index: number, field: string): string => {
    const group = groups[index];
    if (!group) return "";
    const direct = record[field];
    if (typeof direct === "string" && direct !== "") return direct;
    const declared = group["defaultOption"];
    if (typeof declared === "string" && declared !== "") return declared;
    const options = Array.isArray(group["options"])
      ? (group["options"] as Array<Record<string, unknown>>)
      : [];
    return String(options[0]?.["value"] ?? "");
  };
  const model = modelOfOption(pick(0, "model"));
  const term = termsOfRadio(pick(1, "term")) ?? "1yr";
  const paymentText = pick(2, "upfrontPayment");
  const payment =
    paymentText.toLowerCase().includes("all")
      ? "All Upfront"
      : paymentText.toLowerCase().includes("partial")
        ? "Partial Upfront"
        : "No Upfront";
  return {
    selectedOption: pick(0, "model"),
    term: termLabel(term),
    upfrontPayment: paymentLabel(payment),
    model,
    spotDiscount: -1,
    utilization: { value: 100, unit: "percentagePerMonth", hours: 730 },
  };
}

/** `ec2AdvPricingStrategy` (legacy): the radio group's value and 1yr/no upfront. */
function legacyStrategy(value: string): Ec2PricingStrategy {
  return {
    selectedOption: value === "" ? "instance-savings" : value,
    term: "1 Year",
    upfrontPayment: "None",
    model: modelOfOption(value),
    spotDiscount: -1,
    utilization: { value: 100, unit: "percentagePerMonth", hours: 730 },
  };
}
