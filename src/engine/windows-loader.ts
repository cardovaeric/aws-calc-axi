/**
 * Prefetch everything `windowsWorkloads` needs before the synchronous template
 * evaluation: the tenancy, the expanded machine cards, each machine's EC2
 * price set, the navigator instance-type data, and the recommended instance.
 *
 * Live fetches all of this reactively. The engine resolves it up front from the
 * same inputs, which is why the machine card must be expanded before any
 * component runs: live's dynamic card ids (`machineSpecificationStorage_<id>`)
 * and the maths components that iterate `dynamicCards` both depend on them.
 *
 * Live evidence:
 * - the price payload: `workloadPriceSetFetcher` `qo` (bundle 706130),
 *   `createGetPricePayload` 707166 (`license: "No License required"`, tenancy
 *   `Shared`), OS mapping module 330 (bundle 207000), module 307 (692283).
 * - the navigator API: `RESOURCES.NAVIGATOR_API_URL` ->
 *   `https://dzzn6wbl7e9ou.cloudfront.net/instance-types-{region}.json`,
 *   consumed at bundle 695340 (`arch`/`cores`/`threads`).
 * - the recommendation filter and reduce: `Io` (bundle 701330).
 * - the dropdown default picker `_getDefaultOption` (bundle 718720).
 */
import type { CacheOptions } from "../cache.ts";
import { fetchCachedJson } from "../cache.ts";
import { loadEc2PriceData, type Ec2PriceData, type Ec2PlanRequest } from "../data/ec2-pricing.ts";
import {
  templateComponents,
  type Component,
  type ServiceDefinition,
  type Template,
} from "../data/definitions.ts";
import { CURRENCY } from "../endpoints.ts";
import type { DedicatedHostPriceLoader } from "../data/dedicated-host-pricing.ts";
import {
  prepareDedicatedHosts,
  type DedicatedHostJobRunner,
  type DedicatedHostPrefetch,
} from "./dedicated-host-loader.ts";
import { dedicatedHostPlan } from "./dedicated-hosts.ts";
import { evaluateDisplayIf } from "./expression.ts";
import { EngineError } from "./errors.ts";
import {
  asNumber,
  associatedOperatingSystem,
  expandWindowsTemplate,
  instanceOptimizeOptions,
  priceSelectors,
  recommendInstance,
  resolveLicenseState,
  licenseValues,
  resolveWorkflow,
  type WindowsLicenseState,
  type WindowsMachine,
  type WindowsNavigatorEntry,
  type WindowsStrategy,
  type WindowsVolume,
  type WindowsWorkflow,
} from "./windows-workloads.ts";

const NAVIGATOR_URL = "https://dzzn6wbl7e9ou.cloudfront.net/instance-types-{region}.json";

/** Live `workloadsInstanceSearch`/`instanceRecommendation` price index. */
export interface WindowsPrefetch {
  workflow: WindowsWorkflow;
  /** Machine card ids, in order, used to expand the template. */
  machineIds: string[];
  machines: Map<string, WindowsMachine>;
  /** associatedOperatingSystem -> price set (live `pricingData[os].shared`). */
  priceByOs: Map<string, Ec2PriceData>;
  navigator: Map<string, WindowsNavigatorEntry>;
  strategy: WindowsStrategy;
  /**
   * Both pricing strategy components, resolved whichever tenancy is in force.
   * Live saves both (`pricingStrategy` and `pricingStrategyDedicatedHosts`) on
   * both paths, and its rehydration fails the hidden one when it is absent
   * ("Could not parse saved value for a saved component").
   */
  strategies?: {
    pricingStrategy: WindowsStrategy;
    pricingStrategyDedicatedHosts: WindowsStrategy;
  } | undefined;
  license: WindowsLicenseState;
  /** Live `filteredInstances` on the `instanceRecommendation` definition. */
  filteredInstances: string[];
  /** The expanded template (machine card repeated, hidden cards dropped). */
  template: Template;
  /** Overrides rewritten to the expanded component ids (`cpuInput_m1`, ...). */
  overrides: Record<string, unknown>;
  /** Prefetched dedicated-host layout and cost rows (dedicated workflow only). */
  dedicated?: DedicatedHostPrefetch | undefined;
}

export interface PrepareWindowsOptions {
  definition: ServiceDefinition;
  template: Template;
  overrides: Record<string, unknown>;
  regionCode: string;
  regionName: string;
  currency?: string;
  cache?: CacheOptions;
  /**
   * Test seams for the dedicated-host path: the live job and its price files.
   * Production leaves both unset.
   */
  dedicatedHostJob?: DedicatedHostJobRunner;
  dedicatedHostPriceLoader?: DedicatedHostPriceLoader;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function scalar(value: unknown): unknown {
  const record = asRecord(value);
  if (record && "value" in record) return record["value"];
  return value;
}

function stringOverride(overrides: Record<string, unknown>, id: string): string | undefined {
  const value = scalar(overrides[id]);
  return typeof value === "string" && value !== "" ? value : undefined;
}

function numberOverride(overrides: Record<string, unknown>, id: string): number | undefined {
  const value = scalar(overrides[id]);
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed)) {
    throw new EngineError(`"${id}" must be a number, got "${String(value)}"`, "VALIDATION_ERROR", {
      componentId: id,
      value,
    });
  }
  return parsed;
}

function allInputs(template: Template): Component[] {
  const inputs: Component[] = [];
  for (const { inputs: cardInputs } of templateComponents(template).cards) {
    inputs.push(...cardInputs);
  }
  return inputs;
}

function findInput(inputs: Component[], id: string): Component | undefined {
  return inputs.find((component) => component.id === id);
}

function optionId(option: Record<string, unknown>): string {
  const id = option["id"] ?? option["value"];
  return typeof id === "string" ? id : "";
}

/** Live `Xo` (bundle 722000) flattens one level of nested options. */
function flattenOptions(
  component: Component,
  license: WindowsLicenseState
): Array<{ id: string; label: string }> {
  const options = Array.isArray(component["options"])
    ? (component["options"] as Array<Record<string, unknown>>)
    : [];
  const values = licenseValues(license);
  const context = {
    get: (id: string) => values[id] as never,
    hasMeteredUnit: () => false,
  };
  const visible = (option: Record<string, unknown>): boolean =>
    evaluateDisplayIf(option["displayIf"], context);
  const flattened: Array<{ id: string; label: string }> = [];
  for (const option of options) {
    if (!visible(option)) continue;
    if (Array.isArray(option["options"])) {
      for (const nested of option["options"] as Array<Record<string, unknown>>) {
        if (!visible(nested)) continue;
        const id = optionId(nested);
        if (id) flattened.push({ id, label: String(nested["label"] ?? id) });
      }
      continue;
    }
    const id = optionId(option);
    if (id) flattened.push({ id, label: String(option["label"] ?? id) });
  }
  return flattened;
}

/**
 * The dropdown default. Live `_getDefaultOption` (bundle 718720): with no saved
 * value the requested licence answer picks `defaultDropDownItem` (license
 * included) or `defaultDropDownItem2` (BYOL); otherwise the first flattened
 * option.
 */
function dropdownDefault(
  component: Component,
  overrides: Record<string, unknown>,
  byol: boolean,
  license: WindowsLicenseState
): string {
  const direct = stringOverride(overrides, component.id);
  if (direct) {
    const offered = flattenOptions(component, license);
    if (!offered.some((option) => option.id === direct)) {
      throw new EngineError(
        `"${direct}" is not an option of "${component.id}"`,
        "VALIDATION_ERROR",
        { componentId: component.id, value: direct },
      );
    }
    return direct;
  }
  const options = flattenOptions(component, license);
  if (options.length === 0) {
    throw new EngineError(
      `dropdown "${component.id}" has no options`,
      "BAD_DEFINITION",
      { componentId: component.id }
    );
  }
  const wanted = byol ? component["defaultDropDownItem2"] : component["defaultDropDownItem"];
  if (typeof wanted === "string") {
    const found = options.find((option) => option.id === wanted);
    if (found) return found.id;
  }
  return options[0]?.id ?? "";
}

/** Live `windowsServerLicense` (bundle 723700). */
function windowsLicenseVariant(state: WindowsLicenseState): "LI" | "BYOL" {
  if (!state.bringWindowsLicense) return "LI";
  if (state.windowsLicensePurchaseDate !== "before") return "LI";
  if (
    state.sqlLicensePurchaseDate === "after" ||
    state.sqlLicensePurchaseDate === "unsure"
  ) {
    return "LI";
  }
  return "BYOL";
}

/** Live `sqlServerLicenseOption` (bundle 723960). */
function sqlLicenseVariant(state: WindowsLicenseState): "BYOL" | "LI" {
  if (!state.bringSQLLicense) return "LI";
  if (state.haveSoftwareAssurance) return "BYOL";
  return "LI";
}

function machineOverrides(
  overrides: Record<string, unknown>,
  index: number
): Record<string, unknown> {
  const machines = overrides["machines"];
  if (!Array.isArray(machines)) return {};
  return asRecord(machines[index]) ?? {};
}

function machineIds(overrides: Record<string, unknown>): string[] {
  const machines = overrides["machines"];
  if (!Array.isArray(machines) || machines.length === 0) return ["m1"];
  return machines.map((_entry, index) => `m${index + 1}`);
}

/** Suffix the machine's own overrides onto the base component ids. */
function overrideMapFor(
  overrides: Record<string, unknown>,
  id: string,
  machine: Record<string, unknown>
): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    map[key] = value;
    if (key === "machines") continue;
    map[`${key}_${id}`] = value;
  }
  for (const [key, value] of Object.entries(machine)) {
    map[`${key}_${id}`] = value;
  }
  return map;
}

/**
 * Rewrite the machine overrides onto the expanded component ids so the ordinary
 * input handlers (numericInput, dropdowns) read the same values the loader
 * resolved. Only the suffixed ids are added; the bare ids stay for the
 * non-dynamic components.
 */
function expandedOverrideMap(
  overrides: Record<string, unknown>,
  ids: string[]
): Record<string, unknown> {
  const map: Record<string, unknown> = { ...overrides };
  for (const [index, id] of ids.entries()) {
    const machine = machineOverrides(overrides, index);
    const perMachine = overrideMapFor(overrides, id, machine);
    for (const [key, value] of Object.entries(perMachine)) {
      if (key === "machines") continue;
      map[key] = value;
    }
  }
  return map;
}

/** The live volume type list, by id and by label. */
function volumeTypeIds(component: Component | undefined): Map<string, string> {
  const types = Array.isArray(component?.["volumeTypes"])
    ? (component["volumeTypes"] as Array<Record<string, unknown>>)
    : [];
  const map = new Map<string, string>();
  for (const type of types) {
    const id = type["id"];
    if (typeof id !== "string") continue;
    map.set(id, id);
    const label = type["label"];
    if (typeof label === "string") map.set(label, id);
  }
  return map;
}

/**
 * The live storage editor's validations (`Li`, bundle 668900): size 1..65536,
 * IOPS required for io1/io2 and 1..256000, throughput 1..4000. A saved or
 * supplied configuration outside them is one live refuses to evaluate.
 */
export function validateVolume(volume: WindowsVolume): WindowsVolume {
  const fail = (problem: string): never => {
    throw new EngineError(
      `storage volume "${volume.id}" (${volume.volumeType}): ${problem}`,
      "VALIDATION_ERROR",
      { componentId: "machineSpecificationStorage", value: volume }
    );
  };
  if (!(volume.volumeSize >= 1 && volume.volumeSize <= 65536)) {
    fail("storage amount must be between 1 and 65536 GB");
  }
  const iopsRequired =
    volume.volumeType === "Provisioned IOPS" ||
    volume.volumeType === "Provisioned IOPS (io2)";
  if (iopsRequired) {
    if (!(volume.provisionedIops >= 1 && volume.provisionedIops <= 256000)) {
      fail("IOPS must be between 1 and 256000 for a provisioned IOPS volume");
    }
  } else if (volume.provisionedIops < 0 || volume.provisionedIops > 256000) {
    fail("IOPS must be between 0 and 256000");
  }
  if (volume.volumeThroughput < 0 || volume.volumeThroughput > 4000) {
    fail("throughput must be between 0 and 4000 MiB/s");
  }
  return volume;
}

function storageVolumes(
  override: unknown,
  volumeTypes: Map<string, string>
): WindowsVolume[] {
  const record = asRecord(override);
  if (record) {
    const volumes: WindowsVolume[] = [];
    for (const [id, entry] of Object.entries(record)) {
      const volume = asRecord(entry);
      if (!volume) continue;
      const requested = String(scalar(volume["volumeType"]) ?? "");
      const volumeType = volumeTypes.get(requested) ?? requested;
      if (volumeTypes.size > 0 && !volumeTypes.has(requested)) {
        throw new EngineError(
          `volume type "${requested}" is not offered (offered: ` +
            `${[...new Set(volumeTypes.values())].join(", ")})`,
          "VALIDATION_ERROR",
          { componentId: "machineSpecificationStorage", value: requested }
        );
      }
      volumes.push(
        validateVolume({
          id,
          volumeType,
          volumeSize: asNumber(scalar(volume["volumeSize"])),
          provisionedIops: asNumber(scalar(volume["provisionedIops"])),
          volumeThroughput: asNumber(scalar(volume["volumeThroughput"])),
        })
      );
    }
    if (volumes.length > 0) return volumes;
  }
  if (Array.isArray(override)) {
    return override.map((entry, index) => {
      const volume = asRecord(entry) ?? {};
      const requested = String(volume["volumeType"] ?? "General Purpose (gp3)");
      return validateVolume({
        id: `v${index + 1}`,
        volumeType: volumeTypes.get(requested) ?? requested,
        volumeSize: asNumber(volume["volumeSize"] ?? 1000),
        provisionedIops: asNumber(volume["provisionedIops"]),
        volumeThroughput: asNumber(volume["volumeThroughput"]),
      });
    });
  }
  return [
    {
      id: "v1",
      volumeType: "General Purpose (gp3)",
      volumeSize: 1000,
      provisionedIops: 0,
      volumeThroughput: 0,
    },
  ];
}

interface NavigatorFile {
  [instanceType: string]: { arch?: string[]; cores?: number[]; threads?: number[] };
}

async function loadNavigator(
  regionCode: string,
  cache?: CacheOptions
): Promise<Map<string, WindowsNavigatorEntry>> {
  const url = NAVIGATOR_URL.replace("{region}", regionCode);
  const file = await fetchCachedJson<NavigatorFile>(url, cache ?? {});
  const map = new Map<string, WindowsNavigatorEntry>();
  for (const [instanceType, entry] of Object.entries(file ?? {})) {
    map.set(instanceType, {
      arch: Array.isArray(entry?.arch) ? entry.arch : [],
      cores: Array.isArray(entry?.cores) ? entry.cores : [],
      threads: Array.isArray(entry?.threads) ? entry.threads : [],
    });
  }
  return map;
}

function strategyFromInput(
  component: Component,
  overrides: Record<string, unknown>
): WindowsStrategy {
  const groups = Array.isArray(component["radioGroups"])
    ? (component["radioGroups"] as Array<Record<string, unknown>>)
    : [];
  const raw = asRecord(scalar(overrides[component.id]));
  const chosen = groups.map((group) => {
    const options = Array.isArray(group["options"])
      ? (group["options"] as Array<Record<string, unknown>>)
      : [];
    const field = String(group["value"] ?? "");
    const requested =
      field === "model"
        ? raw?.["model"]
        : field === "term"
          ? raw?.["term"]
          : (raw?.["upfrontPayment"] ?? raw?.["payment"]);
    const selected = String(requested ?? group["defaultOption"] ?? options[0]?.["value"] ?? "");
    if (requested !== undefined && requested !== null && requested !== "") {
      const offered = options.map((option) => String(option["value"] ?? ""));
      if (!offered.includes(selected)) {
        throw new EngineError(
          `pricingStrategy ${field} "${selected}" is not offered ` +
            `(offered: ${offered.join(", ")})`,
          "VALIDATION_ERROR",
          { componentId: component.id, field, value: selected }
        );
      }
    }
    return selected;
  });
  const model = chosen[0] ?? "reserved";
  const term = chosen[1] ?? "1yr";
  const payment = chosen[2] ?? "NoUpfront";
  return {
    attributeId: `${model === "reserved" ? "standard" : model}:${term}:${payment}`,
    model,
    term,
    payment,
  };
}

function planRequest(
  strategy: WindowsStrategy,
  componentId: string
): Ec2PlanRequest | undefined {
  if (strategy.model === "ondemand") return undefined;
  if (strategy.model === "computeSavings" || strategy.model === "instanceSavings") {
    // Live `workloadPriceSetFetcher` asks the price API for
    // `pricingModel: ["OnDemand","Reserved"]` only (bundle 707166). Its
    // savings-plan top-up fetches
    // `.../compute-instance-savings-plan-ec2-calc/<instance>/<region>/...`
    // (bundle 709900), which answers 404 for every Windows workload, so the
    // savings-plan rate never lands in `instance.price` and the instance maths
    // contributes nothing. Reproducing that with a fetched savings-plan rate
    // would price a row live leaves unpriced.
    throw new EngineError(
      `the live windowsWorkloads service does not price ${strategy.model} plans: ` +
        `it fetches OnDemand and Reserved rates only, and its per-instance ` +
        `savings-plan top-up path 404s. Select reserved, convertible or on-demand.`,
      "UNSUPPORTED_COMPONENT",
      { componentId, strategy: strategy.attributeId }
    );
  }
  const model =
    strategy.model === "reserved" || strategy.model === "standard"
      ? "standard"
      : strategy.model === "convertible"
        ? "convertible"
        : undefined;
  if (!model) {
    throw new EngineError(
      `pricing strategy "${strategy.attributeId}" is not an EC2 rate the engine can fetch`,
      "UNSUPPORTED_COMPONENT",
      { componentId, strategy: strategy.attributeId }
    );
  }
  const term = strategy.term === "3yr" ? "3yr" : "1yr";
  const payment =
    strategy.payment === "AllUpfront"
      ? "All Upfront"
      : strategy.payment === "PartialUpfront"
        ? "Partial Upfront"
        : "No Upfront";
  return { model, term, payment };
}

function cpuDefault(inputs: Component[]): number {
  const value = findInput(inputs, "cpuInput")?.["defaultValue"];
  return asNumber(value === undefined ? 4 : value);
}

function memoryDefault(inputs: Component[]): number {
  const value = findInput(inputs, "memoryInput")?.["defaultValue"];
  return asNumber(value === undefined ? 16 : value);
}

/**
 * Resolve one machine. The instance type comes from the recommendation (quick
 * view) or the explicit search selection (advanced view, defaulting to the
 * first item in the table, like live).
 */
function resolveMachine(options: {
  id: string;
  sequence: number;
  inputs: Component[];
  overrides: Record<string, unknown>;
  machine: Record<string, unknown>;
  operatingSystem: string;
  sqlServerVersion: string;
  strategy: WindowsStrategy;
  price: Ec2PriceData;
  navigator: Map<string, WindowsNavigatorEntry>;
  filtered: string[];
  volumeTypes: Map<string, string>;
}): WindowsMachine {
  const { id, sequence, inputs, overrides, machine, strategy, navigator, filtered } = options;
  const map = overrideMapFor(overrides, id, machine);
  const description =
    stringOverride(map, `machineSpecificationDescription_${id}`) ?? `Server ${sequence}`;
  const associated = associatedOperatingSystem(options.operatingSystem, options.sqlServerVersion);
  const selectors = priceSelectors(associated);
  const choiceComponent = findInput(inputs, "instanceSelectionChoice");
  const choiceOverride = stringOverride(map, `instanceSelectionChoice_${id}`);
  const selectionChoice =
    choiceOverride ??
    (typeof choiceComponent?.["defaultSelection"] === "string"
      ? String(choiceComponent["defaultSelection"])
      : "quickView");
  const cpu = numberOverride(map, `cpuInput_${id}`) ?? cpuDefault(inputs);
  const memory = numberOverride(map, `memoryInput_${id}`) ?? memoryDefault(inputs);
  const quantity = numberOverride(map, `machineSpecificationQuantity_${id}`) ?? 1;
  const passiveNodes =
    numberOverride(map, `machineSpecificationSqlPassiveNode_${id}`) ?? 0;
  if (passiveNodes > quantity) {
    throw new EngineError(
      `number of passive instances (${passiveNodes}) cannot exceed the quantity ` +
        `(${quantity}); live shows "${String(
          findInput(inputs, "machineSpecificationSqlPassiveNode")?.["alertMessage"] ??
            "Number of passive instances cannot be more than the quantity."
        )}"`,
      "VALIDATION_ERROR",
      { componentId: "machineSpecificationSqlPassiveNode", value: passiveNodes }
    );
  }

  if (selectionChoice !== "quickView" && selectionChoice !== "advancedView") {
    throw new EngineError(
      `instanceSelectionChoice must be quickView or advancedView, got "${selectionChoice}"`,
      "VALIDATION_ERROR",
      { componentId: "instanceSelectionChoice", value: selectionChoice }
    );
  }

  const price = options.price;
  let instance;
  if (selectionChoice === "quickView") {
    instance = recommendInstance(price, navigator, {
      cpu,
      memory,
      filtered,
      plan: strategy.attributeId,
    });
    if (!instance) {
      throw new EngineError(
        `no EC2 instance matches ${cpu} vCPUs and ${memory} GiB for ` +
          `${selectors.operatingSystem}/${selectors.preInstalledSw}`,
        "MISSING_INPUT",
        { componentId: "instanceRecommendation", cpu, memory }
      );
    }
  } else {
    const requested = stringOverride(map, `instanceTypeSearch_${id}`);
    const instanceType = requested ?? price.order[0];
    if (!instanceType) {
      throw new EngineError(
        `no EC2 instance prices for ${selectors.operatingSystem}/${selectors.preInstalledSw}`,
        "MISSING_PRICE",
        { componentId: "instanceTypeSearch" }
      );
    }
    instance = price.instances.get(instanceType);
    if (!instance) {
      throw new EngineError(
        `no EC2 price for instance "${instanceType}" in ${selectors.operatingSystem}/` +
          `${selectors.preInstalledSw}`,
        "MISSING_PRICE",
        { componentId: "instanceTypeSearch", instanceType }
      );
    }
  }

  const requestedOptimize = numberOverride(map, `optimizeCpus_${id}`);
  // In advanced view live seeds the optimize list from the selected instance's
  // own vCPU count (`a = parseInt(instance.vcpu)`), not from the hidden CPU
  // input.
  const vcpu = Number.parseInt(instance.attributes["aws:ec2:vcpu"] ?? "", 10);
  const optimizeRequest =
    selectionChoice === "advancedView" && Number.isFinite(vcpu) ? vcpu : cpu;
  let optimizeCpus: number;
  if (requestedOptimize !== undefined) {
    const offered = instanceOptimizeOptions(
      instance,
      optimizeRequest,
      navigator.get(instance.instanceType)
    );
    if (!offered.options.includes(requestedOptimize)) {
      throw new EngineError(
        `optimizeCpus ${requestedOptimize} is not offered for ${instance.instanceType} ` +
          `(offered: ${offered.options.join(", ")})`,
        "VALIDATION_ERROR",
        { componentId: "optimizeCpus", value: requestedOptimize }
      );
    }
    optimizeCpus = requestedOptimize;
  } else {
    optimizeCpus = instanceOptimizeOptions(
      instance,
      optimizeRequest,
      navigator.get(instance.instanceType)
    ).selected;
  }

  return {
    id,
    description,
    operatingSystem: options.operatingSystem,
    sqlServerVersion: options.sqlServerVersion,
    associatedOperatingSystem: associated,
    operatingSystemName: selectors.operatingSystem,
    preInstalledSw: selectors.preInstalledSw,
    selectionChoice,
    cpu,
    memory,
    quantity,
    passiveNodes,
    optimizeCpus,
    instance,
    storage: storageVolumes(
      map[`machineSpecificationStorage_${id}`],
      options.volumeTypes
    ),
  };
}

/**
 * Prepare the windowsWorkloads prefetch. Returns undefined for every other
 * service so the evaluator path is unchanged.
 */
export async function prepareWindows(
  options: PrepareWindowsOptions
): Promise<WindowsPrefetch | undefined> {
  if (options.definition.serviceCode !== "windowsWorkloads") return undefined;
  const inputs = allInputs(options.template);
  const currency = options.currency ?? CURRENCY;

  const licenseState = resolveLicenseState(
    inputs.filter((component) => component.subType === "conditionalCheckboxes"),
    inputs.filter((component) => component.subType === "workloadsConditionalComponent"),
    options.overrides
  );
  const workflowComponent = inputs.find(
    (component) =>
      component.subType === "workloadsConditionalComponent" &&
      component.id === "tenancyWorkflow"
  );
  if (!workflowComponent) {
    throw new EngineError(
      "windowsWorkloads has no tenancyWorkflow component",
      "BAD_DEFINITION",
      { serviceCode: "windowsWorkloads" }
    );
  }
  const resolved = resolveWorkflow(workflowComponent, licenseState, options.overrides);
  const workflow: WindowsWorkflow = resolved.workflow ?? "shared";

  const strategyComponent = inputs.find(
    (component) => component.subType === "pricingStrategy" && component.id === "pricingStrategy"
  );
  if (!strategyComponent) {
    throw new EngineError("windowsWorkloads has no pricingStrategy component", "BAD_DEFINITION", {
      serviceCode: "windowsWorkloads",
    });
  }
  const strategy = strategyFromInput(strategyComponent, options.overrides);
  const dedicatedStrategyComponent = inputs.find(
    (component) =>
      component.subType === "pricingStrategy" &&
      component.id === "pricingStrategyDedicatedHosts"
  );
  // A trimmed definition (some unit tests build one card) may not declare the
  // hidden strategy; it then shares the visible one, which is still live's
  // shape (both keys present).
  const dedicatedStrategy = dedicatedStrategyComponent
    ? strategyFromInput(dedicatedStrategyComponent, options.overrides)
    : strategy;
  const strategies = {
    pricingStrategy: strategy,
    pricingStrategyDedicatedHosts: dedicatedStrategy,
  };

  const recommendationComponent = inputs.find(
    (component) => component.subType === "instanceRecommendation"
  );
  const filtered = Array.isArray(recommendationComponent?.["filteredInstances"])
    ? (recommendationComponent["filteredInstances"] as string[])
    : [];

  const ids = machineIds(options.overrides);
  const template = expandWindowsTemplate(options.template, ids, workflow);
  const expandedOverrides = expandedOverrideMap(options.overrides, ids);
  const machines = new Map<string, WindowsMachine>();
  const priceByOs = new Map<string, Ec2PriceData>();
  const empty: WindowsPrefetch = {
    workflow,
    machineIds: ids,
    machines,
    priceByOs,
    navigator: new Map(),
    strategy,
    strategies,
    license: licenseState,
    filteredInstances: filtered,
    template,
    overrides: expandedOverrides,
  };

  // The machine specification editor (and therefore the instance and storage
  // maths) only exists on shared tenancy; the dedicated path is driven by the
  // bulk-upload recommendation service (see windows-workloads.ts).
  if (workflow === "dedicated") {
    const dedicated = await prepareDedicatedHosts({
      overrides: options.overrides,
      regionCode: options.regionCode,
      regionName: options.regionName,
      plan: dedicatedHostPlan(dedicatedStrategy),
      license: licenseState,
      currency,
      ...(options.cache ? { cache: options.cache } : {}),
      ...(options.dedicatedHostJob ? { jobClient: options.dedicatedHostJob } : {}),
      ...(options.dedicatedHostPriceLoader
        ? { priceLoader: options.dedicatedHostPriceLoader }
        : {}),
    });
    return { ...empty, strategy: dedicatedStrategy, dedicated };
  }

  const plan = planRequest(strategy, strategyComponent.id);
  const navigator = await loadNavigator(options.regionCode, options.cache);
  const osComponent = findInput(inputs, "machineSpecificationOperatingSystem");
  const sqlComponent = findInput(inputs, "machineSpecificationSQLServerVersion");
  if (!osComponent || !sqlComponent) {
    throw new EngineError(
      "windowsWorkloads machine card has no operating system or SQL Server dropdown",
      "BAD_DEFINITION",
      { serviceCode: "windowsWorkloads" }
    );
  }
  const windowsByol = windowsLicenseVariant(licenseState) === "BYOL";
  const sqlByol = sqlLicenseVariant(licenseState) === "BYOL";
  const volumeTypes = volumeTypeIds(findInput(inputs, "machineSpecificationStorage"));

  for (const [index, id] of ids.entries()) {
    const machine = machineOverrides(options.overrides, index);
    const map = overrideMapFor(options.overrides, id, machine);
    const operatingSystem = dropdownDefault(osComponent, map, windowsByol, licenseState);
    const sqlServerVersion = dropdownDefault(sqlComponent, map, sqlByol, licenseState);
    const associated = associatedOperatingSystem(operatingSystem, sqlServerVersion);
    const selectors = priceSelectors(associated);
    let price = priceByOs.get(associated);
    if (!price) {
      price = await loadEc2PriceData({
        regionName: options.regionName,
        currency,
        tenancy: "Shared",
        operatingSystem: selectors.operatingSystem,
        preInstalledSw: selectors.preInstalledSw,
        license: "No License required",
        plans: plan ? [plan] : [],
        ...(options.cache ? { cache: options.cache } : {}),
      });
      priceByOs.set(associated, price);
    }
    machines.set(
      id,
      resolveMachine({
        id,
        sequence: index + 1,
        inputs,
        overrides: options.overrides,
        machine,
        operatingSystem,
        sqlServerVersion,
        strategy,
        price,
        navigator,
        filtered,
        volumeTypes,
      })
    );
  }

  return { ...empty, navigator, machines, priceByOs };
}
