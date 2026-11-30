/**
 * `windowsWorkloads` (Windows Server and SQL Server on Amazon EC2).
 *
 * The live service is a dynamic-card editor: the "Machine specification" card
 * is repeated once per machine (ids suffixed `_<cardId>`), and the tenancy
 * decision comes from a conditional workflow that reads the licence answers.
 * This module holds the parts that are pure: the licence/tenancy graph, the
 * card expansion, and the arithmetic the maths components run.
 *
 * Evidence (byte offsets into `analysis/bundle.js`, sha256 `adbd5f41...`):
 *
 * - component registry / workbook components: 780430 (`cs` at 780985)
 * - `workloadsConditionalComponent` `Zi`: 682880, option matcher `$i`: 682447
 * - `conditionalCheckboxes` `Wn`: 647702, option checkbox `Hn`: 648241
 * - `workloadDropdown` `Qo`: 722415, default picker `_getDefaultOption`: 718720
 * - `inputField` `Yn`: 648988, save format `$n`: 649840
 * - `windowsWorkloadStorage` `Bi`: 677762, volume grouping `b`: 678880,
 *   storage maths `v`: 677020, save format `Fi`: 679300
 * - `sqlPassiveNode` `Ho`: 714569
 * - `workloadInstanceMath` (module 561): 2422380, rate `b`: 2423480,
 *   upfront `y`: 2424430, entrypoint `t.c`: 2425130
 * - `workloadStorageMath` (module 562): 2428800
 * - `instanceRecommendation` `Io`: 700894, filter/reduce: 701330
 * - `workloadsInstanceSearch` `jo`: 695340, `optimizeCpus` options `Oo`: 692980
 * - `instanceCostSummary` `Oe`: 2059736, `storageCostSummary` `je`: 2063400
 * - `sqlLicenseSummary` `Ne`: 2065100, cores `Le`/`Re`: 2065100
 * - `instanceCostSummaryTable` `Ke`: 2073520, rows `We`: 2073300
 * - `storageCostSummaryTable` `Je`: 2077900
 * - `sqlSummary` `za`: 771509, `windowsSummary` `qa`: 772538
 * - `dedicatedHostsCostTable` `Ua`: 764473, rows -> prices: 764700
 * - `dedicatedHostsMath` (module 703): 2845215, totals `l`: 2845333
 * - dynamic cards renderer (module 713): 2892696, add-card `handleAddCard`:
 *   2899440, id suffixing `D.a`: 2846391
 * - save formats for the workload maths: 8965450
 */
import { Decimal } from "decimal.js";
import type { CalculationComponents } from "../contract.ts";
import type { Card, Component, Template } from "../data/definitions.ts";
import { EngineError } from "./errors.ts";
import type { Ec2Instance, Ec2PriceData } from "../data/ec2-pricing.ts";
import type { DedicatedHostWorkflowValue } from "./dedicated-hosts.ts";

export const HOURS_IN_MONTH = 730;
export const HOURS_IN_YEAR = 8760;
export const MONTHS_IN_YEAR = 12;

/** Live `Li` volume field defaults (bundle 668900). */
export const DEFAULT_VOLUME_SIZE = 1000;
export const DEFAULT_VOLUME_TYPE = "General Purpose (gp3)";

/** Live `Di.e` storage type ids (module 25, bundle 667500). */
export const STORAGE_TYPE = {
  generalPurpose: "General Purpose",
  generalPurposeGp3: "General Purpose (gp3)",
  provisionedIops: "Provisioned IOPS",
  provisionedIopsIo2: "Provisioned IOPS (io2)",
  throughputOptimizedHdd: "Throughput Optimized HDD",
} as const;

/** The ids the live dynamic-card renderer suffixes (`D.a`, bundle 2846391). */
const DYNAMIC_IDS = new Set([
  "machineSpecificationDescription",
  "machineSpecificationOperatingSystem",
  "machineSpecificationSQLServerVersion",
  "machineSpecificationStorage",
  "machineSpecificationQuantity",
  "instanceSelectionChoice",
  "cpuInput",
  "memoryInput",
  "instanceTypeSearch",
  "instanceRecommendation",
  "optimizeCpus",
  "machineSpecificationSqlPassiveNode",
  "advancedViewConditional",
  "quickViewConditional",
]);

export type WindowsWorkflow = "shared" | "dedicated";

export interface WindowsLicenseState {
  /** Every checkbox answer as live stores it: null while the option is not offered. */
  checkedStates: Record<string, WindowsCheckboxValue>;
  bringWindowsLicense: boolean;
  bringSQLLicense: boolean;
  haveSoftwareAssurance: boolean;
  windowsLicensePurchaseDate: string | null;
  sqlLicensePurchaseDate: string | null;
}

export interface WindowsStrategy {
  /** Live `pricingStrategy.value.attributeId`, e.g. `standard:1yr:NoUpfront`. */
  attributeId: string;
  model: string;
  term: string;
  payment: string;
}

export interface WindowsVolume {
  id: string;
  volumeType: string;
  volumeSize: number;
  provisionedIops: number;
  volumeThroughput: number;
}

export interface WindowsMachine {
  /** Dynamic card id (`_<id>` suffix on every component). */
  id: string;
  description: string;
  operatingSystem: string;
  sqlServerVersion: string;
  /** Live `_o` result: `windows`, `windows-std`, `linux`, ... */
  associatedOperatingSystem: string;
  operatingSystemName: string;
  preInstalledSw: string;
  selectionChoice: "quickView" | "advancedView";
  cpu: number;
  memory: number;
  quantity: number;
  passiveNodes: number;
  optimizeCpus: number;
  instance: Ec2Instance;
  storage: WindowsVolume[];
}

/** Values the conditional components read, exactly as live keys them. */
export function licenseValues(state: WindowsLicenseState): Record<string, unknown> {
  // Live `Zi` (bundle 682880) keys the condition map on the stored component
  // values, so a checkbox the licence answers hide stays `null` here.
  return {
    ...state.checkedStates,
    windowsLicensePurchaseDate: state.windowsLicensePurchaseDate,
    sqlLicensePurchaseDate: state.sqlLicensePurchaseDate,
  };
}

/**
 * Resolve the purchase-date radios. Live `Zi` picks the first item of the
 * matched `radioGroup` unless a saved value is present; a pinned value the
 * matched group does not offer is a configuration live cannot show.
 */
export function resolveLicenseState(
  checkboxes: Component[],
  conditionals: Component[],
  overrides: Record<string, unknown>
): WindowsLicenseState {
  const state = defaultLicenseState(checkboxes, overrides);
  for (const component of conditionals) {
    const storeVariable = component["storeVariable"];
    if (storeVariable !== "windowsLicensePurchaseDate" && storeVariable !== "sqlLicensePurchaseDate") {
      continue;
    }
    const option = matchConditionalOption(component, licenseValues(state));
    const pin = overrideValue(overrides, storeVariable) ?? overrideValue(overrides, component.id);
    const items = option && Array.isArray(option["items"])
      ? (option["items"] as Array<Record<string, unknown>>)
      : [];
    const offered = items
      .map((item) => item["value"])
      .filter((value): value is string => typeof value === "string");
    let value: string | null = null;
    if (offered.length > 0) {
      if (pin !== undefined && pin !== null && pin !== "") {
        const wanted = String(pin);
        if (!offered.includes(wanted)) {
          throw new EngineError(
            `"${storeVariable}" ${wanted} is not offered by the current licence answers ` +
              `(offered: ${offered.join(", ")})`,
            "VALIDATION_ERROR",
            { componentId: component.id, value: wanted }
          );
        }
        value = wanted;
      } else {
        value = offered[0] ?? null;
      }
    } else if (pin !== undefined && pin !== null && pin !== "") {
      throw new EngineError(
        `"${storeVariable}" cannot be set because no licence answer shows that question`,
        "MISSING_INPUT",
        { componentId: component.id, value: String(pin) }
      );
    }
    if (storeVariable === "windowsLicensePurchaseDate") {
      state.windowsLicensePurchaseDate = value;
    } else {
      state.sqlLicensePurchaseDate = value;
    }
  }
  return state;
}

function roundTo(value: Decimal | number | string, places: number): number {
  return Number(new Decimal(value).toFixed(places));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}


/**
 * Live `$i` (bundle 682447): the first option whose condition list matches the
 * referenced components. Every refer id must be either unmentioned and falsy,
 * or mentioned with exactly the condition's value.
 */
export function matchConditionalOption(
  component: Component,
  values: Record<string, unknown>
): Record<string, unknown> | null {
  const refers = Array.isArray(component["refer"]) ? component["refer"] : [];
  // Live `Zi` (682880) keeps the raw value and uses `false` for a component
  // that is absent from state; `$i` (682447) then compares strictly.
  const conditions: Record<string, unknown> = {};
  for (const id of refers) {
    if (typeof id !== "string") continue;
    const raw = values[id];
    conditions[id] = raw === undefined || raw === null ? false : raw;
  }
  const options = Array.isArray(component["options"])
    ? (component["options"] as Array<Record<string, unknown>>)
    : [];
  for (const option of options) {
    const lists = Array.isArray(option["conditions"])
      ? (option["conditions"] as unknown[])
      : [];
    for (const list of lists) {
      const entries = Array.isArray(list)
        ? (list as Array<Record<string, unknown>>)
        : [];
      const expected: Record<string, unknown> = {};
      const ids: string[] = [];
      for (const entry of entries) {
        const id = entry["componentId"];
        if (typeof id !== "string") continue;
        expected[id] = entry["value"];
        ids.push(id);
      }
      let matches = true;
      for (const key of Object.keys(conditions)) {
        const value = conditions[key];
        if (!ids.includes(key) && Boolean(value)) {
          matches = false;
          break;
        }
        if (ids.includes(key) && value !== expected[key]) {
          matches = false;
          break;
        }
      }
      if (matches) return option;
    }
  }
  return null;
}

/** The value a matched conditional option stores (`Zi`, bundle 682880). */
export function conditionalOptionValue(
  option: Record<string, unknown>
): string | undefined {
  const storeValue = option["storeValue"];
  if (typeof storeValue === "string") return storeValue;
  const items = Array.isArray(option["items"])
    ? (option["items"] as Array<Record<string, unknown>>)
    : [];
  const first = items[0];
  if (!first) return undefined;
  const value = first["value"];
  return typeof value === "string" ? value : undefined;
}

/**
 * Checkbox answers as live holds them: `true`/`false` once the option carries an
 * answer, `null` while the licence answers do not offer the option (`Vn`,
 * bundle 646167, dispatches `null` the moment the checkbox stops being visible).
 */
export type WindowsCheckboxValue = boolean | null;

/**
 * Whether live renders one checkbox option (`Hn`/`Vn`, bundle 648241). The
 * referer's stored value decides; an option that does not match its refer falls
 * back to its own declared `visible`.
 */
function checkboxOptionVisible(
  option: Record<string, unknown>,
  values: Record<string, WindowsCheckboxValue>
): boolean {
  const refers = Array.isArray(option["refers"])
    ? (option["refers"] as Array<Record<string, unknown>>)
    : [];
  const refer = refers[0];
  const referId = refer?.["variableId"];
  if (typeof referId === "string" && values[referId] === refer?.["condition"]) return true;
  return option["visible"] === true;
}

/**
 * Resolve every conditional checkbox answer the way the live container settles.
 *
 * Live renders one checkbox per option and recomputes its `visible` from the
 * referer's current answer on every render (`Hn`, bundle 648241): an option that
 * is not visible forces its own value to `null` (`onVisibilityChange(null)`),
 * and a visible option with no answer takes `prechecked`. Options refer to each
 * other and any of them can be overridden, so the settled state is the fixed
 * point of that rule. That is why `haveSoftwareAssurance` holds `null`, not
 * `false`, once `bringSQLLicense` is unchecked.
 */
export function resolveCheckboxValues(
  checkboxes: Component[],
  overrides: Record<string, unknown>
): Record<string, WindowsCheckboxValue> {
  const options: Array<Record<string, unknown>> = [];
  for (const component of checkboxes) {
    if (component.subType !== "conditionalCheckboxes") continue;
    if (!Array.isArray(component["options"])) continue;
    options.push(...(component["options"] as Array<Record<string, unknown>>));
  }

  let values: Record<string, WindowsCheckboxValue> = {};
  for (let pass = 0; pass <= options.length + 1; pass += 1) {
    const next: Record<string, WindowsCheckboxValue> = {};
    for (const option of options) {
      const id = option["id"];
      if (typeof id !== "string") continue;
      if (!checkboxOptionVisible(option, values)) {
        next[id] = null;
        continue;
      }
      const answer = overrideValue(overrides, id);
      next[id] =
        answer === undefined || answer === null
          ? option["prechecked"] === true
          : Boolean(answer);
    }
    const settled = options.every((option) => {
      const id = option["id"];
      return typeof id !== "string" || next[id] === values[id];
    });
    values = next;
    if (settled) break;
  }

  // Live silently drops an answer for a checkbox it does not render. A checked
  // answer there would change the tenancy the user asked for, so fail closed
  // instead of pricing a configuration the live editor cannot hold.
  for (const option of options) {
    const id = option["id"];
    if (typeof id !== "string" || values[id] !== null) continue;
    const answer = overrideValue(overrides, id);
    if (answer === true || answer === "true") {
      throw new EngineError(
        `"${id}" cannot be checked for these licence answers: live does not show ` +
          `that option and stores it unchecked`,
        "VALIDATION_ERROR",
        { componentId: id, value: true }
      );
    }
  }
  return values;
}

/**
 * The live licence state after the checkbox answers resolve. Used by the loader
 * before the template runs, so the tenancy (and therefore which cards exist) is
 * known.
 */
export function defaultLicenseState(
  checkboxes: Component[],
  overrides: Record<string, unknown>
): WindowsLicenseState {
  const checkedStates = resolveCheckboxValues(checkboxes, overrides);
  const values: Record<string, unknown> = { ...checkedStates };
  return {
    checkedStates,
    bringWindowsLicense: values["bringWindowsLicense"] === true,
    bringSQLLicense: values["bringSQLLicense"] === true,
    haveSoftwareAssurance: values["haveSoftwareAssurance"] === true,
    windowsLicensePurchaseDate: purchaseDate(
      values,
      "windowsLicensePurchaseDate",
      overrides
    ),
    sqlLicensePurchaseDate: purchaseDate(values, "sqlLicensePurchaseDate", overrides),
  };
}

function purchaseDate(
  values: Record<string, unknown>,
  id: string,
  overrides: Record<string, unknown>
): string | null {
  const direct = overrideValue(overrides, id);
  if (typeof direct === "string" && direct !== "") return direct;
  const fromValues = values[id];
  return typeof fromValues === "string" && fromValues !== "" ? fromValues : null;
}

function overrideValue(overrides: Record<string, unknown>, id: string): unknown {
  const raw = overrides[id];
  const record = asRecord(raw);
  if (record && "value" in record) return record["value"];
  return raw;
}

/**
 * Resolve `tenancyWorkflow` from the licence answers. A `workflow` (or
 * `tenancyWorkflow`) override pins the stored value, but only when live would
 * actually render that choice - an override that contradicts the licence
 * answers fails closed instead of publishing a tenancy live cannot show.
 */
export function resolveWorkflow(
  component: Component,
  state: WindowsLicenseState,
  overrides: Record<string, unknown>
): { workflow: WindowsWorkflow | null; option: string | undefined } {
  const values = licenseValues(state);
  const option = matchConditionalOption(component, values);
  const allowed = option ? conditionalOptionValue(option) : undefined;
  const requested = overrideValue(overrides, "workflow") ?? overrideValue(overrides, component.id);
  if (requested !== undefined && requested !== null && requested !== "") {
    const wanted = String(requested);
    if (wanted !== "shared" && wanted !== "dedicated") {
      throw new EngineError(
        `workflow must be "shared" or "dedicated", got "${wanted}"`,
        "VALIDATION_ERROR",
        { componentId: component.id, value: wanted }
      );
    }
    if (allowed !== wanted) {
      throw new EngineError(
        `workflow "${wanted}" is not offered for these licence answers ` +
          `(live resolves "${allowed ?? "none"}"); adjust the licence inputs instead`,
        "MISSING_INPUT",
        { componentId: component.id, value: wanted, offered: allowed ?? null }
      );
    }
    return { workflow: wanted, option: allowed };
  }
  if (allowed === undefined) {
    throw new EngineError(
      `no tenancy option matches these licence answers ` +
        `(${JSON.stringify(values)}); live renders no tenancy choice`,
      "MISSING_INPUT",
      { componentId: component.id }
    );
  }
  return { workflow: allowed as WindowsWorkflow, option: allowed };
}

/** Live `_o` (bundle 692283): selected OS + SQL ids -> associated OS id. */
export function associatedOperatingSystem(osId: string, sqlId: string | undefined): string {
  const base = osId.split("-")[0] ?? "";
  if (!sqlId) return base;
  const parts = sqlId.split("-");
  const family = parts[0] ?? "";
  const variant = parts[1];
  if (variant === "byol" || family === "developer" || family === "no") return base;
  return `${base}-${family}`;
}

/** Live module 330 (bundle 207000): associated OS -> price selectors. */
export function priceSelectors(associated: string): {
  operatingSystem: string;
  preInstalledSw: string;
} {
  switch (associated) {
    case "windows":
      return { operatingSystem: "Windows", preInstalledSw: "NA" };
    case "windows-std":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Std" };
    case "windows-web":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Web" };
    case "windows-enterprise":
      return { operatingSystem: "Windows", preInstalledSw: "SQL Ent" };
    case "linux":
      return { operatingSystem: "Linux", preInstalledSw: "NA" };
    case "linux-std":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Std" };
    case "linux-web":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Web" };
    case "linux-enterprise":
      return { operatingSystem: "Linux", preInstalledSw: "SQL Ent" };
    case "rhel":
      return { operatingSystem: "RHEL", preInstalledSw: "NA" };
    case "rhel-std":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Std" };
    case "rhel-web":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Web" };
    case "rhel-enterprise":
      return { operatingSystem: "RHEL", preInstalledSw: "SQL Ent" };
    case "rhel-ha":
      return { operatingSystem: "Red Hat Enterprise Linux with HA", preInstalledSw: "NA" };
    case "rhel-ha-std":
      return {
        operatingSystem: "Red Hat Enterprise Linux with HA",
        preInstalledSw: "SQL Std",
      };
    case "rhel-ha-enterprise":
      return {
        operatingSystem: "Red Hat Enterprise Linux with HA",
        preInstalledSw: "SQL Ent",
      };
    case "suse":
      return { operatingSystem: "SUSE", preInstalledSw: "NA" };
    case "ubuntu-pro":
      return { operatingSystem: "Ubuntu Pro", preInstalledSw: "NA" };
    default:
      return { operatingSystem: "Linux", preInstalledSw: "NA" };
  }
}

/** The machine card title live renders: `<title> <sequence>`. */
export function machineCardTitle(title: string | undefined, sequence: number): string {
  return `${title ?? "Machine specification"} ${sequence}`;
}

/** Suffix every reference inside a dynamic card, like live `D.a`. */
function suffixReferences(value: unknown, id: string): unknown {
  if (Array.isArray(value)) return value.map((item) => suffixReferences(item, id));
  const record = asRecord(value);
  if (!record) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if ((key === "id" || key === "variableId") && typeof entry === "string" && DYNAMIC_IDS.has(entry)) {
      out[key] = `${entry}_${id}`;
      continue;
    }
    out[key] = suffixReferences(entry, id);
  }
  return out;
}

/**
 * Expand the `machineSpecification` card into one card per machine id and hide
 * the cards the workflow hides (live `invisibleCards`, module 713 at 2899440:
 * dedicated hides every card without tag `host`, shared hides tag `host`).
 */
export function expandWindowsTemplate(
  template: Template,
  machineIds: string[],
  workflow: WindowsWorkflow
): Template {
  const cards: Card[] = [];
  for (const card of template.cards ?? []) {
    if (card.tag === "host" && workflow !== "dedicated") continue;
    if (card.tag === "shared" && workflow !== "shared") continue;
    if (card.cardType !== "machineSpecification") {
      cards.push(card);
      continue;
    }
    machineIds.forEach((id, index) => {
      const components = (card.inputSection?.components ?? []).map(
        (component) => suffixReferences(component, id) as Component
      );
      cards.push({
        ...card,
        title: machineCardTitle(card.title, index + 1),
        inputSection: { ...(card.inputSection ?? {}), components },
      });
    });
  }
  return { ...template, cards };
}

/**
 * Optimize-vCPU options for one instance: live builds the list from the
 * instance's own vCPU plus every valid cores x threads product, then picks the
 * first offered value that is at least the requested count.
 */
export function instanceOptimizeOptions(
  instance: Ec2Instance,
  cpu: number,
  navigator: WindowsNavigatorEntry | undefined
): { options: number[]; selected: number } {
  const vcpu = Number.parseInt(instance.attributes["aws:ec2:vcpu"] ?? "", 10);
  const values = new Set<number>();
  if (Number.isFinite(vcpu)) values.add(vcpu);
  for (const thread of navigator?.threads ?? []) {
    for (const core of navigator?.cores ?? []) {
      const product = Number(thread) * Number(core);
      if (Number.isFinite(product)) values.add(product);
    }
  }
  const options = [...values].sort((left, right) => left - right);
  let selected = cpu;
  const first = options.find((option) => option >= cpu);
  if (first !== undefined) selected = first;
  else if (options.length > 0) selected = options[options.length - 1] as number;
  return { options, selected };
}

export interface WindowsNavigatorEntry {
  arch: string[];
  cores: number[];
  threads: number[];
}

/**
 * Live `Io` (bundle 701330): the cheapest instance that meets the CPU/memory
 * request, in the live price-set order (ascending on-demand rate). The private
 * `filteredInstances` prefixes are excluded, as are AMD processors and
 * non-x86_64 architectures; the missing "physicalProcessor"/arch attributes are
 * allowed through, exactly like live's `void 0 === attributes[key]` guard.
 */
export function recommendInstance(
  price: Ec2PriceData,
  navigator: Map<string, WindowsNavigatorEntry>,
  request: { cpu: number; memory: number; filtered: string[]; plan: string }
): Ec2Instance | undefined {
  const includes: Array<(instance: Ec2Instance) => boolean> = [
    (instance) => parseFloat(instance.attributes["aws:ec2:vcpu"] ?? "") >= request.cpu,
    (instance) => parseFloat((instance.attributes["aws:ec2:memory"] ?? "").split(" ")[0] ?? "") >= request.memory,
    (instance) => instance.attributes["aws:ec2:currentGeneration"] === "Yes",
    (instance) =>
      !request.filtered.some((prefix) =>
        (instance.attributes["aws:ec2:instanceType"] ?? "").startsWith(prefix)
      ),
  ];
  const excludes: Array<(instance: Ec2Instance) => boolean> = [
    (instance) => {
      const processor = instance.attributes["aws:ec2:physicalProcessor"];
      return processor === undefined || !processor.startsWith("AMD");
    },
    (instance) => {
      const arch = navigator.get(instance.instanceType)?.arch;
      return arch === undefined || arch.includes("x86_64");
    },
  ];
  const cost = (instance: Ec2Instance): number => {
    if (
      request.plan.startsWith("ondemand") ||
      request.plan.startsWith("computeSavings") ||
      request.plan.startsWith("instanceSavings")
    ) {
      return instance.onDemandRate;
    }
    return instance.price[request.plan]?.adjustedMonthlyRate ?? Number.NaN;
  };
  let best: Ec2Instance | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const instanceType of price.order) {
    const instance = price.instances.get(instanceType);
    if (!instance) continue;
    if (!includes.every((predicate) => predicate(instance))) continue;
    if (!excludes.every((predicate) => predicate(instance))) continue;
    const value = cost(instance);
    if (!Number.isFinite(value)) continue;
    if (!best || value < bestCost) {
      best = instance;
      bestCost = value;
    }
  }
  return best;
}

/** Live `b` instance rate maths (bundle 2423480). */
export function instanceRateCosts(
  instance: Ec2Instance,
  plan: WindowsStrategy,
  quantity: number,
  decimalPlaces = 2
): {
  totalMonthlyCost: number;
  unitHourlyCost: number;
  totalHourlyCost: number;
  unitMonthlyCost: number;
  firstYearRateCost: number;
} | null {
  let rate: number;
  if (plan.model === "ondemand") {
    rate = instance.onDemandRate;
  } else {
    const price = instance.price[plan.attributeId];
    if (!price) return null;
    rate = price.effectiveHourlyRate;
  }
  if (!Number.isFinite(rate)) return null;
  const totalHourly = Number(new Decimal(rate).mul(quantity));
  return {
    totalMonthlyCost: roundTo(new Decimal(rate).mul(quantity).mul(HOURS_IN_MONTH), decimalPlaces),
    unitHourlyCost: rate,
    totalHourlyCost: totalHourly,
    unitMonthlyCost: roundTo(new Decimal(rate).mul(HOURS_IN_MONTH), decimalPlaces),
    firstYearRateCost: roundTo(new Decimal(totalHourly).mul(HOURS_IN_YEAR), decimalPlaces),
  };
}

/** Live `y` instance upfront maths (bundle 2424430). */
export function instanceUpfrontCosts(
  instance: Ec2Instance,
  plan: WindowsStrategy,
  quantity: number,
  decimalPlaces = 2
): { totalUpfrontCost: number; unitUpfrontCost: number } | null {
  let upfront: number;
  if (plan.model === "ondemand") {
    upfront = 0;
  } else {
    const price = instance.price[plan.attributeId];
    if (!price) return null;
    upfront = price.upfrontRate;
  }
  if (!Number.isFinite(upfront)) return null;
  return {
    totalUpfrontCost: roundTo(new Decimal(quantity).mul(upfront), decimalPlaces),
    unitUpfrontCost: upfront,
  };
}

export interface StorageVolumeGroup {
  volumeSize: number;
  iops?: number;
  throughput?: number;
  quantity: number;
}

/** Live `b` storage grouping (bundle 678880). */
export function groupStorageVolumes(
  volumes: WindowsVolume[]
): Record<string, StorageVolumeGroup[]> {
  const grouped: Record<string, StorageVolumeGroup[]> = {};
  for (const volume of volumes) {
    const type = volume.volumeType;
    const size = Number(volume.volumeSize);
    if (!type || !size) continue;
    const group: StorageVolumeGroup = { volumeSize: size, quantity: 1 };
    if (
      type === STORAGE_TYPE.provisionedIops ||
      type === STORAGE_TYPE.provisionedIopsIo2 ||
      type === STORAGE_TYPE.generalPurposeGp3
    ) {
      group.iops = Number(volume.provisionedIops) || 0;
    }
    if (type === STORAGE_TYPE.generalPurposeGp3) {
      group.throughput = Number(volume.volumeThroughput) || 0;
    }
    const existing = grouped[type];
    if (!existing) {
      grouped[type] = [group];
      continue;
    }
    let merged = false;
    for (const candidate of existing) {
      if (
        type === STORAGE_TYPE.generalPurposeGp3
          ? candidate.volumeSize === group.volumeSize &&
            candidate.iops === group.iops &&
            candidate.throughput === group.throughput
          : type === STORAGE_TYPE.provisionedIops || type === STORAGE_TYPE.provisionedIopsIo2
            ? candidate.volumeSize === group.volumeSize && candidate.iops === group.iops
            : candidate.volumeSize === group.volumeSize
      ) {
        candidate.quantity += 1;
        merged = true;
      }
    }
    if (!merged) existing.push(group);
  }
  return grouped;
}

export interface StoragePriceSet {
  [type: string]: number;
}

export interface StorageLimits {
  [type: string]: { minValue?: number; maxValue?: number };
}

export interface StorageVolumeCost {
  storageCalculationString: string | null;
  freeIopsString: string | null;
  freeThroughputString: string | null;
  throughputCalculationString: string | null;
  iopsCalculationString: string | null;
  iopsTier2CalculationString: string | null;
  iopsTier3CalculationString: string | null;
  calculationString: string | null;
  totalMonthlyCost: number;
  unitMonthlyCost: number;
  firstYearRateCost: number;
  volumeCount: number;
  volumeSize: number;
  iops?: number;
  throughput?: number;
}

function priceOf(prices: StoragePriceSet, type: string): number {
  const value = prices[type];
  if (!Number.isFinite(value)) {
    throw new EngineError(
      `no EBS price for "${type}" in this region (mapping "ebs")`,
      "MISSING_PRICE",
      { mappingDefinitionName: "ebs", storageType: type }
    );
  }
  return value as number;
}

/**
 * Live `v` storage maths (bundle 677020): per volume type, the storage cost
 * plus the billable IOPS/throughput (gp3 free tier, io1 single rate, io2 three
 * tiers) times the volume count and the machine quantity.
 */
export function storageMath(
  storage: Record<string, StorageVolumeGroup[]>,
  machineQuantity: number,
  prices: StoragePriceSet,
  limits: StorageLimits,
  decimalPlaces = 2
): { storageMath: Record<string, StorageVolumeCost[]>; monthlySubtotal: number } {
  const out: Record<string, StorageVolumeCost[]> = {};
  let monthlySubtotal = 0;
  for (const type of Object.keys(storage)) {
    const rows: StorageVolumeCost[] = [];
    const entries = storage[type] ?? [];
    if (type === STORAGE_TYPE.generalPurposeGp3) {
      for (const entry of entries) {
        const freeIops = (limits["EBS IOPS (gp3)"]?.minValue ?? 3001) - 1;
        const billableIops = entry.iops !== undefined && entry.iops - freeIops >= 0 ? entry.iops - freeIops : 0;
        const iopsPrice = priceOf(prices, "EBS IOPS (gp3)");
        const freeThroughput = (limits["Throughput (gp3)"]?.minValue ?? 126) - 1;
        const billableThroughput =
          entry.throughput !== undefined && entry.throughput - freeThroughput >= 0
            ? entry.throughput - freeThroughput
            : 0;
        const throughputPrice = priceOf(prices, "Throughput (gp3)") / 1024;
        const storageCost = roundTo(
          new Decimal(entry.volumeSize)
            .mul(priceOf(prices, type))
            .mul(entry.quantity)
            .mul(machineQuantity),
          decimalPlaces
        );
        const iopsCost = roundTo(
          new Decimal(billableIops)
            .mul(iopsPrice)
            .mul(entry.quantity)
            .mul(machineQuantity),
          decimalPlaces
        );
        const throughputCost = roundTo(
          new Decimal(billableThroughput)
            .mul(throughputPrice)
            .mul(entry.quantity)
            .mul(machineQuantity),
          decimalPlaces
        );
        const total = roundTo(new Decimal(storageCost).add(iopsCost).add(throughputCost), decimalPlaces);
        const unit = roundTo(
          new Decimal(entry.volumeSize).mul(priceOf(prices, type)).add(new Decimal(billableIops).mul(iopsPrice)).add(
            new Decimal(billableThroughput).mul(throughputPrice)
          ),
          decimalPlaces
        );
        monthlySubtotal += total;
        rows.push({
          storageCalculationString: null,
          freeIopsString: null,
          freeThroughputString: null,
          throughputCalculationString: null,
          iopsCalculationString: null,
          iopsTier2CalculationString: null,
          iopsTier3CalculationString: null,
          calculationString: null,
          totalMonthlyCost: total,
          unitMonthlyCost: unit,
          firstYearRateCost: roundTo(new Decimal(total).mul(MONTHS_IN_YEAR), decimalPlaces),
          volumeCount: entry.quantity * machineQuantity,
          volumeSize: entry.volumeSize,
          iops: entry.iops ?? 0,
          throughput: entry.throughput ?? 0,
        });
      }
      out[type] = rows;
      continue;
    }
    if (
      type === STORAGE_TYPE.provisionedIops ||
      type === STORAGE_TYPE.provisionedIopsIo2
    ) {
      for (const entry of entries) {
        const tier1Max = limits["EBS IOPS (io2)"]?.maxValue ?? 32000;
        const tier2Max = limits["EBS IOPS (io2) Tier 2"]?.maxValue ?? 64000;
        const requested = entry.iops ?? 0;
        let remaining = requested;
        let iopsPrice = priceOf(prices, "EBS IOPS");
        let tier2: number | undefined;
        let tier3: number | undefined;
        if (type === STORAGE_TYPE.provisionedIopsIo2) {
          iopsPrice = priceOf(prices, "EBS IOPS (io2)");
          if (requested > tier2Max) {
            const tier3Iops = requested - tier2Max;
            tier3 = roundTo(
              new Decimal(tier3Iops)
                .mul(priceOf(prices, "EBS IOPS (io2) Tier 3"))
                .mul(entry.quantity)
                .mul(machineQuantity),
              decimalPlaces
            );
            remaining = tier2Max;
          }
          if (remaining > tier1Max && remaining <= tier2Max) {
            const tier2Iops = remaining - tier1Max;
            tier2 = roundTo(
              new Decimal(tier2Iops)
                .mul(priceOf(prices, "EBS IOPS (io2) Tier 2"))
                .mul(entry.quantity)
                .mul(machineQuantity),
              decimalPlaces
            );
            remaining = tier1Max;
          }
        }
        const storageCost = roundTo(
          new Decimal(entry.volumeSize)
            .mul(priceOf(prices, type))
            .mul(entry.quantity)
            .mul(machineQuantity),
          decimalPlaces
        );
        const iopsCost = roundTo(
          new Decimal(remaining)
            .mul(iopsPrice)
            .mul(entry.quantity)
            .mul(machineQuantity),
          decimalPlaces
        );
        const parts = [storageCost, iopsCost];
        if (tier2 !== undefined) parts.push(tier2);
        if (tier3 !== undefined) parts.push(tier3);
        const total = roundTo(parts.reduce((acc, part) => new Decimal(acc).add(part), new Decimal(0)), decimalPlaces);
        let unitIops: number;
        if (type === STORAGE_TYPE.provisionedIopsIo2) {
          const ratio =
            (requested > tier1Max ? tier1Max : requested) / (requested === 0 ? 1 : requested);
          const tier2Ratio =
            requested > tier2Max
              ? (tier2Max - tier1Max) / requested
              : requested > tier1Max
                ? (requested - tier1Max) / requested
                : 0;
          const tier3Ratio =
            (requested > tier2Max ? requested - tier2Max : 0) / (requested === 0 ? 1 : requested);
          unitIops = roundTo(
            new Decimal(requested).mul(
              new Decimal(ratio)
                .mul(priceOf(prices, "EBS IOPS (io2)"))
                .add(new Decimal(tier2Ratio).mul(priceOf(prices, "EBS IOPS (io2) Tier 2")))
                .add(new Decimal(tier3Ratio).mul(priceOf(prices, "EBS IOPS (io2) Tier 3")))
            ),
            decimalPlaces
          );
        } else {
          unitIops = roundTo(new Decimal(requested).mul(iopsPrice), decimalPlaces);
        }
        const unit = roundTo(
          new Decimal(entry.volumeSize).mul(priceOf(prices, type)).add(unitIops),
          decimalPlaces
        );
        monthlySubtotal += total;
        rows.push({
          storageCalculationString: null,
          freeIopsString: null,
          freeThroughputString: null,
          throughputCalculationString: null,
          iopsCalculationString: null,
          iopsTier2CalculationString: null,
          iopsTier3CalculationString: null,
          calculationString: null,
          totalMonthlyCost: total,
          unitMonthlyCost: unit,
          firstYearRateCost: roundTo(new Decimal(total).mul(MONTHS_IN_YEAR), decimalPlaces),
          volumeCount: entry.quantity * machineQuantity,
          volumeSize: entry.volumeSize,
          iops: requested,
        });
      }
      out[type] = rows;
      continue;
    }
    for (const entry of entries) {
      const total = roundTo(
        new Decimal(entry.volumeSize)
          .mul(priceOf(prices, type))
          .mul(entry.quantity)
          .mul(machineQuantity),
        decimalPlaces
      );
      monthlySubtotal += total;
      rows.push({
        storageCalculationString: null,
        freeIopsString: null,
        freeThroughputString: null,
        throughputCalculationString: null,
        iopsCalculationString: null,
        iopsTier2CalculationString: null,
        iopsTier3CalculationString: null,
        calculationString: null,
        totalMonthlyCost: total,
        unitMonthlyCost: roundTo(new Decimal(priceOf(prices, type)).mul(entry.volumeSize), decimalPlaces),
        firstYearRateCost: roundTo(new Decimal(total).mul(MONTHS_IN_YEAR), decimalPlaces),
        volumeCount: entry.quantity * machineQuantity,
        volumeSize: entry.volumeSize,
      });
    }
    out[type] = rows;
  }
  return { storageMath: out, monthlySubtotal };
}

/**
 * Live `Le`/`Re` (bundle 2065100): BYOL SQL Server cores per edition, with the
 * passive-node deduction only for the no-Software-Assurance branch.
 */
export function sqlLicenseCores(
  machines: Array<{ sqlServerVersion: string; cores: number; quantity: number; passive: number }>
): { standard: number; enterprise: number; web: number } {
  let standard = 0;
  let enterprise = 0;
  let web = 0;
  for (const machine of machines) {
    const cores = machine.cores;
    const quantity = machine.quantity;
    const passive = machine.passive;
    if (machine.sqlServerVersion === "std-byol") {
      standard = passive === 0 ? standard + cores * quantity : standard + cores * quantity - cores * passive;
    } else if (machine.sqlServerVersion === "enterprise-byol") {
      enterprise =
        passive === 0 ? enterprise + cores * quantity : enterprise + cores * quantity - cores * passive;
    } else if (machine.sqlServerVersion === "web-byol") {
      web = passive === 0 ? web + cores * quantity : web + cores * quantity - cores * passive;
    }
  }
  return { standard, enterprise, web };
}

/**
 * Live `l` (bundle 2845333): the dedicated-host totals are the sum of the cost
 * table rows' `MonthlyCost` / `UpfrontCost` at two decimals. The rows
 * themselves come from the `WSPCDedicatedHost` recommendation job (see
 * `analysis/FINDINGS.md`), so this only ever runs once that output exists; the
 * component fails closed without it rather than summing an empty table.
 */
export function sumDedicatedHostCosts(items: unknown): {
  totalCostMonthly: number;
  totalCostUpfront: number;
} {
  let monthly = 0;
  let upfront = 0;
  if (Array.isArray(items)) {
    for (const entry of items) {
      const row = asRecord(entry) ?? {};
      monthly += asNumber(row["MonthlyCost"]);
      upfront += asNumber(row["UpfrontCost"]);
    }
  }
  return {
    totalCostMonthly: roundTo(monthly, 2),
    totalCostUpfront: roundTo(upfront, 2),
  };
}

/** Two decimals for a value live keeps as a `toFixed` string. */
export function fixed2(value: number): string {
  return Number(value).toFixed(2);
}

/* ------------------------------------------------------------------------- *
 * Live's save format for the workload maths and the review workflow
 * ------------------------------------------------------------------------- */

/**
 * The `workloadInstanceMath` entry live's save format stores on every path.
 *
 * Live's save builder (`handleAddService`, bundle 8965450) rewrites the
 * in-memory entry to these five fields and copies the values through unchanged:
 * the quantity and vCPU count are the text the quantity/optimize inputs hold, so
 * they are strings in the payload (`"1"`, `"4"`). The `subType` key is part of
 * the saved entry (`clearSharedTenancySubtotals`, bundle 766613, writes it too).
 */
export function savedWorkloadInstanceMath(
  machines: Map<string, WindowsMachine>,
  ids: string[]
): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  for (const id of ids) {
    const machine = machines.get(id);
    if (!machine) continue;
    value[id] = {
      instanceType: machine.instance.instanceType,
      quantity: String(machine.quantity),
      sqlServer: machine.sqlServerVersion,
      vcpus: String(machine.optimizeCpus),
      windowsServer: machine.operatingSystem,
    };
  }
  return value;
}

/** The `workloadStorageMath` entry live's save format stores (bundle 8965450). */
export function savedWorkloadStorageMath(
  machines: Map<string, WindowsMachine>,
  ids: string[]
): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  for (const id of ids) {
    const machine = machines.get(id);
    if (!machine) continue;
    const perType: Record<string, unknown> = {};
    const grouped = groupStorageVolumes(machine.storage);
    for (const [type, groups] of Object.entries(grouped)) {
      perType[type] = groups.map((group) => ({
        ...(group.iops === undefined ? {} : { iops: group.iops }),
        ...(group.throughput === undefined ? {} : { throughput: group.throughput }),
        volumeCount: group.quantity * machine.quantity,
        volumeSize: group.volumeSize,
      }));
    }
    value[id] = perType;
  }
  return value;
}

/**
 * The `dhRecommendationWorkflow` entry live saves on both tenancy paths.
 *
 * Live initialises the virtual component from the hidden workflow instruction
 * card on shared tenancy (`subType: "workflowInstruction"`, `uploadedFile:
 * null`, no `allText`) and from the bulk-upload table on dedicated
 * (`subType: "uploadTable"`, `uploadedFile: {}` because a `File` serialises to
 * an empty object, and the CSV text in `allText`). Reference payloads:
 * receipts/probes/w42-windows-save-format.json.
 */
export function savedDedicatedHostWorkflow(
  workflow: DedicatedHostWorkflowValue | undefined,
  options: { workflow: WindowsWorkflow; allText?: string | undefined }
): Record<string, unknown> {
  const dedicated = options.workflow === "dedicated";
  const value = dedicated
    ? {
        uploadedFile: workflow && options.allText ? {} : null,
        recommendationResult: workflow?.recommendationResult ?? [],
        hostToServersMapping: workflow?.hostToServersMapping ?? {},
        hostToLicensesMapping: workflow?.hostToLicensesMapping ?? {},
        machineSpecs: Object.fromEntries(
          Object.entries(workflow?.machineSpecs ?? {}).map(([id, spec]) => [
            id,
            { ...spec, vCPU: String(spec.vCPU), memoryGiB: String(spec.memoryGiB) },
          ])
        ),
        recommendationInProgress: false,
        ...(options.allText ? { allText: options.allText } : {}),
      }
    : {
        uploadedFile: null,
        recommendationResult: [],
        hostToServersMapping: {},
        hostToLicensesMapping: {},
        machineSpecs: {},
        recommendationInProgress: false,
      };
  return {
    value,
    initialState: null,
    calculationString: null,
    configSummaryString: null,
    subType: dedicated ? "uploadTable" : "workflowInstruction",
    isInError: false,
    userState: null,
    conversionStrings: null,
    touched: null,
  };
}

/**
 * Live's config summary for `windowsWorkloads`, from its own saved payload
 * (bundle 404871). The calculator writes this sentence instead of joining the
 * per-component summaries every other service uses, and reads the saved
 * components back to build it - which is why the maths entries and both
 * pricing strategies have to be in the payload too.
 */
export function windowsConfigSummary(
  components: CalculationComponents
): string {
  const label: Record<string, string> = {
    linux: "EC2 Linux",
    rhel: "EC2 RHEL LI",
    suse: "EC2 SUSE LI",
    "windows-li": "EC2 Windows LI",
    "windows-byol": "EC2 Windows BYOL",
    "std-li": "with SQL Server Standard LI",
    "std-byol": "with SQL Server Standard BYOL",
    "enterprise-li": "with SQL Server Enterprise LI",
    "enterprise-byol": "with SQL Server Enterprise BYOL",
    "web-li": "with SQL Server Web LI",
    "web-byol": "with SQL Server Web BYOL",
    "developer-li": "with SQL Server Developer LI",
    "developer-byol": "with SQL Server Developer BYOL",
    "General Purpose": "EBS gp2",
    "General Purpose (gp3)": "EBS gp3",
    "Provisioned IOPS": "EBS io1",
    "Provisioned IOPS (io2)": "EBS io2",
    "Throughput Optimized HDD": "EBS st1",
    "dh-label": "Dedicated Host",
    "ubuntu-pro": "Ubuntu pro",
  };
  const name = (id: unknown): string => {
    const key = String(id ?? "");
    return label[key] ?? key;
  };
  const pair = (os: unknown, sql: unknown): string =>
    sql === "no-sql" ? name(os) : `${name(os)} ${name(sql)}`;
  const savedValue = (id: string): unknown => components[id]?.["value"];
  const parts: string[] = [];

  if (savedValue("workflow") === "dedicated") {
    parts.push(
      pair(
        savedValue("bringWindowsLicense") === true ? "windows-byol" : "windows-li",
        savedValue("bringSQLLicense") === true ? "std-byol" : "std-li"
      )
    );
    const hosts = asRecord(savedValue("dhRecommendationWorkflow"))?.["recommendationResult"];
    for (const entry of Array.isArray(hosts) ? hosts : []) {
      const host = asRecord(entry) ?? {};
      parts.push(
        `${String(host["hostFamily"] ?? "").toUpperCase()} ${name("dh-label")} (${String(
          host["instances"]
        )})`
      );
    }
    return parts.join(", ");
  }

  const instanceMath = asRecord(savedValue("workloadInstanceMath")) ?? {};
  const storageMath = asRecord(savedValue("workloadStorageMath")) ?? {};

  // Live groups the machines by licence/instance combination and sums their
  // quantities (`h`, bundle 404871).
  const grouped: Record<string, Record<string, number>> = {};
  let byolCores = 0;
  for (const [id, entry] of Object.entries(instanceMath)) {
    const machine = asRecord(entry) ?? {};
    const quantity = Number.parseInt(String(machine["quantity"] ?? ""), 10) || 0;
    const vcpus = Number.parseInt(String(machine["vcpus"] ?? ""), 10);
    const flavour = pair(machine["windowsServer"], machine["sqlServer"]);
    grouped[flavour] ??= {};
    grouped[flavour]![String(machine["instanceType"])] =
      quantity + (grouped[flavour]![String(machine["instanceType"])] ?? 0);
    // Live reads `initialState.value` of the passive-node component. In memory
    // that is the typed text, so the string "0" is truthy and the BYOL core
    // sentence is suppressed even when there are no passive nodes. The saved
    // payload only carries `value`, whose presence stands in for it here.
    const passive = components[`machineSpecificationSqlPassiveNode_${id}`]?.["value"];
    const passiveText = passive === undefined || passive === null ? "" : String(passive);
    if (
      passiveText === "" &&
      String(machine["sqlServer"] ?? "").endsWith("byol") &&
      machine["sqlServer"] !== "developer-byol"
    ) {
      byolCores += Math.max(4, Number.isFinite(vcpus) ? vcpus : 0) * quantity;
    }
  }
  for (const [flavour, instances] of Object.entries(grouped)) {
    const rows = Object.entries(instances).map(([type, quantity]) => `${type} x ${quantity}`);
    parts.push(`${flavour} (${rows.join(", ")})`);
  }
  if (byolCores) {
    parts.push(`SQL Server BYOL (${byolCores} ${byolCores === 1 ? "core" : "cores"})`);
  }

  // Storage summary (`m`, bundle 404871): one line per volume type, totalled
  // over every machine card, with the summed volume size in GiB.
  const storage: Record<string, { volumeCount: number; volumeSize: number }> = {};
  for (const card of Object.values(storageMath)) {
    for (const [type, rows] of Object.entries(asRecord(card) ?? {})) {
      storage[type] ??= { volumeCount: 0, volumeSize: 0 };
      for (const row of Array.isArray(rows) ? rows : []) {
        const volume = asRecord(row) ?? {};
        storage[type]!.volumeCount += Number(volume["volumeCount"] ?? 0) || 0;
        storage[type]!.volumeSize += Number.parseInt(String(volume["volumeSize"] ?? ""), 10) || 0;
      }
    }
  }
  for (const [type, totals] of Object.entries(storage)) {
    parts.push(
      `${name(type)} (${totals.volumeCount} ${
        totals.volumeCount === 1 ? "volume" : "volumes"
      }, ${totals.volumeSize} GiB)`
    );
  }
  return parts.join(", ");
}

export function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
