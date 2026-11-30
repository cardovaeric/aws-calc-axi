import { EngineError, InputValidationError, MissingInputError } from "./errors.ts";
import {
  convertSize,
  convertFrequency,
  convertRateTime,
  convertThroughput,
  convertDuration,
  roundConverted,
  normalizeTimeUnit,
  DEFAULT_UTILIZATION_DECIMALS,
  DEFAULT_UTILIZATION_DURATION,
  DEFAULT_UTILIZATION_VALUE,
  HOURS_IN_MONTH,
  UTILIZATION_DURATIONS,
  utilizationHours,
} from "./units.ts";
import {
  evaluateTransferRows,
  normalizeRows,
  toSavedRows,
  transferSummary,
  type TransferContext,
} from "./data-transfer.ts";
import type { PriceResolver } from "../data/pricing.ts";
import type { ColumnFormPricingData } from "../data/column-form.ts";
import { asColumnFormComponent, evaluateColumnForm } from "./column-form.ts";
import type { Component } from "../data/definitions.ts";
import type { Ec2Instance } from "../data/ec2-pricing.ts";
import {
  breakevenHours,
  ec2Tenancy,
  modelOfOption,
  normalizeWorkload,
  planOf,
  rateFor,
  resolvePricingStrategy,
  splitWorkload,
  strategyUtilization,
  termOf,
  workloadSummary,
  type Ec2Model,
  type Ec2PricingStrategy,
  type Ec2StrategyState,
  type Ec2Workload,
} from "./ec2.ts";
import type { Ec2Term } from "../data/ec2-pricing.ts";
import type { Ec2Prefetch } from "./ec2-loader.ts";
import type { WindowsPrefetch } from "./windows-loader.ts";
import {
  dedicatedHostSqlSummary,
  dedicatedHostWindowsSummary,
} from "./dedicated-hosts.ts";
import type { DedicatedHostPrefetch } from "./dedicated-host-loader.ts";
import {
  conditionalOptionValue,
  matchConditionalOption,
  resolveCheckboxValues,
  savedDedicatedHostWorkflow,
  STORAGE_TYPE,
  type WindowsMachine,
  type WindowsVolume,
} from "./windows-workloads.ts";
import { CURRENCY } from "../endpoints.ts";
import type { CalculationComponentValue } from "../contract.ts";
import type { EngineValue } from "./expression.ts";

export interface InputComponentResult {
  value: EngineValue;
  saved?: CalculationComponentValue;
  configSummary?: string;
  /** Additional values other components reference (IPM calculation ids). */
  extraValues?: Record<string, EngineValue>;
  /** Additional saved components (an input that owns more than its own state). */
  extraSaved?: Record<string, CalculationComponentValue>;
  /** False when the input carries no value (left empty), so nothing is saved. */
  present: boolean;
}

interface Option {
  id: string;
  label: string;
}

/**
 * The `pricingStrategy` save format's term and upfront words.
 *
 * Live's `convertToSaveFormat` (bundle 548600) stores the term as its label and
 * the payment as one of `None`/`Partial`/`Full`; rehydration turns those back
 * into indices with its own tables (bundle 2998853). Anything else is a payload
 * live cannot rehydrate.
 */
const SAVED_TERM: Record<string, string> = { "1yr": "1 Year", "3yr": "3 Year" };
const SAVED_PAYMENT: Record<string, string> = {
  NoUpfront: "None",
  PartialUpfront: "Partial",
  AllUpfront: "Full",
  FullUpfront: "Full",
};

/**
 * Live `convertToSaveFormat` for `pricingStrategy` (bundle 548600), exported so
 * the template can save the hidden strategy too (`prepareWindows` resolves
 * both, whichever tenancy is in force).
 */
export function savedPricingStrategyValue(strategy: {
  model: string;
  term: string;
  payment: string;
}): Record<string, unknown> {
  return {
    // The rate key is `standard` (`S`, bundle 728560); the payload stores the
    // radio option's own id, `reserved`.
    model: strategy.model === "standard" ? "reserved" : strategy.model,
    term: SAVED_TERM[strategy.term] ?? strategy.term,
    upfrontPayment: SAVED_PAYMENT[strategy.payment] ?? strategy.payment,
  };
}

function optionId(option: Record<string, unknown>): string {
  const id = option["id"] ?? option["value"];
  return typeof id === "string" || typeof id === "number" ? String(id) : "";
}

function optionLabel(option: Record<string, unknown>): string {
  const label = option["label"] ?? option["name"] ?? optionId(option);
  return typeof label === "string" ? label : String(label ?? "");
}

function asOptions(value: unknown): Option[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null)
    .map((entry) => ({ id: optionId(entry), label: optionLabel(entry) }))
    .filter((option) => option.id !== "");
}

/**
 * A duration unit as the live dropdown spells it.
 *
 * Live rehydration reads the saved `unit` with an exact match against the
 * dropdown option's `value` (`Me`, `analysis/bundle.js` 2994600), so the only
 * unit a payload may carry is an offered option id. Overrides are friendlier
 * than the UI: a label ("hours" for `value: "hr"`) or an alias ("hour") names
 * the same unit, but it must still resolve to an offered option before it is
 * saved, otherwise live shows "1 undefined" and prices the raw amount.
 */
function resolveDurationOption(options: Option[], requested: string): Option | undefined {
  const exact = options.find((option) => option.id === requested);
  if (exact) return exact;
  const trimmed = requested.trim();
  const label = options.find(
    (option) => option.label.toLowerCase() === trimmed.toLowerCase()
  );
  if (label) return label;
  const normalised = normalizeTimeUnit(requested);
  return options.find(
    (option) =>
      normalizeTimeUnit(option.id) === normalised ||
      normalizeTimeUnit(option.label) === normalised
  );
}

interface OverrideShape {
  value?: unknown;
  unit?: string;
  checked?: boolean;
  selected?: string;
}

function isOverrideObject(value: unknown): value is OverrideShape {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function overridesOf(component: Component, overrides: Record<string, unknown>): OverrideShape {
  const raw = overrides[component.id];
  if (raw === undefined) return {};
  if (isOverrideObject(raw) && ("value" in raw || "unit" in raw || "checked" in raw)) {
    return raw;
  }
  return { value: raw };
}

function validationsOf(component: Component): Record<string, unknown> {
  const value = component["validations"];
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function validationProblem(component: Component, numeric: number): string | undefined {
  const validations = validationsOf(component);
  const minValue = validations["minValue"];
  const maxValue = validations["maxValue"];
  // `allowDecimals` is not checked here. It applies to the amount the user typed,
  // not to a converted value: 1000 operations per day is a valid integer input
  // that converts to 30416.667 per month. `assertDecimals` owns that check.
  if (typeof minValue === "number" && numeric < minValue) return `must be at least ${minValue}`;
  if (typeof maxValue === "number" && numeric > maxValue) return `must be at most ${maxValue}`;
  return undefined;
}

function required(component: Component): boolean {
  return validationsOf(component)["required"] === true;
}

/**
 * The live utilization form always validates the converted hours, with a
 * default range of 0..730 regardless of whether the definition declares one.
 * It also forces `allowDecimals: true`, so only the range is checked.
 */
function utilizationProblem(hours: number, component: Component): string | undefined {
  const validations = validationsOf(component);
  const minValue = typeof validations["minValue"] === "number" ? validations["minValue"] : 0;
  const maxValue =
    typeof validations["maxValue"] === "number" ? validations["maxValue"] : HOURS_IN_MONTH;
  if (hours < minValue || hours > maxValue) {
    return `must be between ${minValue} and ${maxValue} hours utilized`;
  }
  return undefined;
}

interface InputValidationContext {
  serviceCode: string;
  templateId: string;
}

/** Parse a numeric input, enforcing presence for required components. */
function numericValue(component: Component, raw: unknown, context: InputValidationContext): number {
  if (raw === undefined || raw === null || raw === "") {
    if (required(component)) {
      throw new MissingInputError({
        serviceCode: context.serviceCode,
        templateId: context.templateId,
        componentId: component.id,
        label: String(component["label"] ?? component.id),
      });
    }
    return 0;
  }
  const numeric = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(numeric)) {
    throw new InputValidationError({
      serviceCode: context.serviceCode,
      componentId: component.id,
      label: String(component["label"] ?? component.id),
      problem: `"${String(raw)}" is not a number`,
      value: raw,
    });
  }
  return numeric;
}

/** Validations apply to the value in the component's output unit. */
function assertValid(
  component: Component,
  value: number,
  raw: unknown,
  context: InputValidationContext,
  fromOverride = true
): void {
  if (!fromOverride) return;
  if (raw === undefined || raw === null || raw === "") return;
  const problem = validationProblem(component, value);
  if (problem) {
    throw new InputValidationError({
      serviceCode: context.serviceCode,
      componentId: component.id,
      label: String(component["label"] ?? component.id),
      problem,
      value: raw,
    });
  }
}

/** Live inputs check `allowDecimals` on the typed amount, not on the converted value. */
function assertDecimals(
  component: Component,
  numeric: number,
  raw: unknown,
  context: InputValidationContext
): void {
  if (raw === undefined || raw === null || raw === "") return;
  const validations = validationsOf(component);
  if (validations["allowDecimals"] === false && !Number.isInteger(numeric)) {
    throw new InputValidationError({
      serviceCode: context.serviceCode,
      componentId: component.id,
      label: String(component["label"] ?? component.id),
      problem: "decimals are not allowed",
      value: raw,
    });
  }
}

function requireNumeric(component: Component, raw: unknown, context: InputValidationContext): number {
  const numeric = numericValue(component, raw, context);
  assertValid(component, numeric, raw, context);
  assertDecimals(component, numeric, raw, context);
  return numeric;
}

interface InputContext {
  serviceCode: string;
  templateId: string;
  overrides: Record<string, unknown>;
  regionName: string;
  prices: PriceResolver;
  /** Region code -> display name, including the calculator's virtual keys. */
  regionNameByCode: Map<string, string>;
  /** Region display name -> code. */
  regionCodeByName: Map<string, string>;
  /** Prefetched PLC_2.0 data for the template's columnFormIPM components. */
  columnForms: Map<string, ColumnFormPricingData>;
  /** Region code, needed for spot advisor lookups. */
  regionCode?: string;
  /** Runtime values already evaluated, for EC2 components that read the store. */
  get?: (id: string) => EngineValue;
  /** Prefetched EC2 instance index for the template's ec2PriceFetcher. */
  ec2?: Ec2Prefetch;
  /** Prefetched windowsWorkloads state (tenancy, machines, price sets). */
  windows?: WindowsPrefetch;
}

/**
 * Evaluate one input component.
 *
 * The returned `value` is the engine-facing value (converted to the component's
 * output unit); `saved` is the wire representation used in
 * `calculationComponents`.
 */
export function evaluateInput(component: Component, context: InputContext): InputComponentResult {
  const subType = component.subType ?? "unknown";
  const label = String(component["label"] ?? component.id);
  const displayInSummary = component["displayInConfigSummary"] === true;
  const override = overridesOf(component, context.overrides);

  switch (subType) {
    case "bodyText":
    case "headerText":
    case "alert":
    case "condition":
      return { value: undefined, present: false };

    case "numericInput": {
      const raw = override.value ?? component["defaultValue"];
      const numeric =
        override.value === undefined
          ? numericValue(component, raw, context)
          : requireNumeric(component, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      // Live's numeric input holds the text the field shows
      // (`onChange: value: t`, bundle 648988) and saves it unchanged, so its
      // windows payload carries `"4"`/`"16"`/`"1"` for the vCPU, memory and
      // quantity inputs. Every other service keeps the number the engine prices
      // with until its own save format is proved against live.
      const savedValue =
        context.serviceCode === "windowsWorkloads"
          ? typeof raw === "string"
            ? raw.trim()
            : String(numeric)
          : numeric;
      return {
        value: numeric,
        present,
        ...(present ? { saved: { value: savedValue } } : {}),
        ...(displayInSummary && present ? { configSummary: `${label} (${formatNumber(numeric)})` } : {}),
      };
    }

    case "percentInput": {
      const raw = override.value ?? component["defaultValue"];
      const numeric =
        override.value === undefined
          ? numericValue(component, raw, context)
          : requireNumeric(component, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      // The live engine keeps the fraction as the engine value and in the
      // summary, but saves the percent the user typed: `Xe.handleInput` holds
      // the raw string and `Je.convertToSaveFormat` writes `{value: e.value}`,
      // while the rehydrator divides by 100 on the way back. Saving the
      // fraction made a rehydrated 100% read as 1% (D-026).
      const fraction = numeric / 100;
      return {
        value: fraction,
        present,
        ...(present
          ? { saved: { value: typeof raw === "string" ? raw.trim() : String(numeric) } }
          : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${formatNumber(fraction)})` }
          : {}),
      };
    }

    case "dropdown": {
      const options = asOptions(component["options"]);
      const noDefault = component["noDefaultItem"] === true;
      const fallback = noDefault ? undefined : options[0]?.id;
      const explicit = override.value ?? override.selected;
      // Live `_getDefaultOption` (bundle 487319) tests `defaultDropDownItem`
      // for truthiness (`if (t)`), so the empty string a definition uses to
      // mean "no pick" falls through to the first option exactly like a
      // missing key. Treating it as a declared selection dropped the answer
      // (Snowball's hidden `dimensionMeasures`) and broke the meter it builds.
      const declared = component["defaultDropDownItem"] || undefined;
      let raw = explicit ?? declared ?? fallback;
      const present = raw !== undefined && raw !== null && raw !== "";
      let selectedId = present ? String(raw) : "";
      if (
        present &&
        options.length > 0 &&
        !options.some((option) => option.id === selectedId)
      ) {
        if (explicit !== undefined) {
          throw new InputValidationError({
            serviceCode: context.serviceCode,
            componentId: component.id,
            label,
            problem: `"${selectedId}" is not one of ${options.map((option) => option.id).join(", ")}`,
            value: raw,
          });
        }
        // A definition default that is not in its own option list falls back
        // the way the live dropdown does: keep the default, select options[0].
        raw = fallback;
        selectedId = fallback ?? "";
      }
      if (!present && required(component)) {
        throw new MissingInputError({
          serviceCode: context.serviceCode,
          templateId: context.templateId,
          componentId: component.id,
          label,
        });
      }
      const option = options.find((entry) => entry.id === selectedId);
      return {
        value: selectedId === "" ? undefined : selectedId,
        present,
        ...(present ? { saved: { value: selectedId } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${option?.label ?? selectedId})` }
          : {}),
      };
    }

    case "checkbox": {
      const raw = override.checked ?? override.value ?? component["defaultValue"];
      const present = raw !== undefined && raw !== null;
      const checked = raw === true || raw === "true";
      return {
        value: checked,
        present,
        ...(present ? { saved: { value: checked } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${checked ? "enabled" : "disabled"})` }
          : {}),
      };
    }

    case "fileSize": {
      const sizeOptions = asOptions(component["dropDownSize"]);
      const frequencyOptions = asOptions(component["dropDownFrequency"]);
      const outputSize = String(component["outputSize"] ?? "gb");
      const outputFrequency = String(component["outputFrequency"] ?? "NA");
      const defaultOption = isOverrideObject(component["defaultOption"])
        ? (component["defaultOption"] as Record<string, unknown>)
        : undefined;

      // Live builds the option list first (`y`, bundle 2177350): a component
      // without `dropDownFrequency` only offers `<size>|NA`. `defaultOption` is
      // then looked up in that list and falls back to the first option
      // (`_getDefaultOption`, bundle 2177602), so a default that names a
      // frequency this component does not offer resolves to the first option
      // instead of failing. amazonLookoutForEquipment declares
      // `{size: "gb", frequency: "month"}` with no frequency dropdown and
      // `outputFrequency: "NA"`; live selects `gb|NA`.
      const liveOptionIds =
        frequencyOptions.length > 0
          ? sizeOptions.flatMap((size) =>
              frequencyOptions.map((frequency) => `${size.id}|${frequency.id}`)
            )
          : sizeOptions.map((size) => `${size.id}|NA`);
      const declaredDefault = defaultOption
        ? `${String(defaultOption["size"] ?? outputSize)}|${String(
            defaultOption["frequency"] || "NA"
          )}`
        : undefined;
      const defaultId =
        (declaredDefault && liveOptionIds.includes(declaredDefault)
          ? declaredDefault
          : undefined) ??
        liveOptionIds[0] ??
        `${sizeOptions[0]?.id ?? outputSize}|${frequencyOptions[0]?.id ?? "NA"}`;
      // The live wire format is always `<size>|<frequency>`, and the saved
      // unit must be one of the ids live rebuilt from `dropDownSize` and
      // `dropDownFrequency` (`y`, bundle 2177350). Live's rehydrator (`Me`,
      // bundle 2995311) finds the saved `unit` with an exact match over that
      // list; when it misses, it never assigns `t.value`, so the component
      // prices as absent and its summary prints `<amount> undefined`.
      //
      // The frequency half is not optional: a component with a
      // `dropDownFrequency` only offers `<size>|<frequency>`, never `<size>|NA`.
      // The IoT Analytics "Data generation" and "Data queried" inputs offer
      // `month`, while "Data scanned per query" has no frequency dropdown and
      // offers `gb|NA`. An override of `kb|NA` therefore has to resolve to
      // `kb|month`; the control's `gb|NA` must stay exactly as written.
      const defaultFrequency = defaultId.split("|")[1] ?? "NA";
      let sizeUnit: string;
      let frequencyUnit: string;
      if (override.unit === undefined) {
        [sizeUnit, frequencyUnit] = defaultId.split("|") as [string, string];
      } else if (liveOptionIds.includes(override.unit)) {
        [sizeUnit, frequencyUnit] = override.unit.split("|") as [string, string];
      } else {
        const [rawSize = "", rawFrequency] = override.unit.split("|");
        const requestedSize = rawSize.trim() || outputSize;
        const sizeOption =
          sizeOptions.find((option) => option.id === requestedSize) ??
          sizeOptions.find(
            (option) => option.id.toLowerCase() === requestedSize.toLowerCase()
          ) ??
          sizeOptions.find(
            (option) => option.label.toLowerCase() === requestedSize.toLowerCase()
          );
        sizeUnit = sizeOption?.id ?? requestedSize;
        const offered = liveOptionIds
          .filter((id) => id.startsWith(`${sizeUnit}|`))
          .map((id) => id.slice(sizeUnit.length + 1));
        const requestedFrequency = rawFrequency?.trim();
        if (
          requestedFrequency === undefined ||
          requestedFrequency === "" ||
          requestedFrequency === "NA"
        ) {
          // A bare size or an NA frequency means "the component's own
          // frequency"; an NA the live option list does not offer can only be
          // written by rehydrating it as the offered default.
          frequencyUnit = offered.includes(defaultFrequency)
            ? defaultFrequency
            : (offered[0] ?? defaultFrequency);
        } else {
          const frequencyOption =
            frequencyOptions.find((option) => option.id === requestedFrequency) ??
            frequencyOptions.find(
              (option) => option.id.toLowerCase() === requestedFrequency.toLowerCase()
            ) ??
            frequencyOptions.find(
              (option) => option.label.toLowerCase() === requestedFrequency.toLowerCase()
            );
          frequencyUnit = frequencyOption?.id ?? requestedFrequency;
        }
      }
      const selectedId = `${sizeUnit}|${frequencyUnit}`;

      if (sizeOptions.length > 0 && !sizeOptions.some((option) => option.id === sizeUnit)) {
        throw new InputValidationError({
          serviceCode: context.serviceCode,
          componentId: component.id,
          label,
          problem:
            `unit "${sizeUnit}" is not one of ` +
            sizeOptions.map((option) => option.id).join(", "),
          value: selectedId,
        });
      }
      const allowsFrequency = frequencyOptions.length > 0 || outputFrequency !== "NA";
      if (frequencyUnit !== "NA") {
        const allowed = new Set(frequencyOptions.map((option) => option.id));
        if (outputFrequency !== "NA") allowed.add(outputFrequency);
        if (!allowsFrequency || !allowed.has(frequencyUnit)) {
          throw new InputValidationError({
            serviceCode: context.serviceCode,
            componentId: component.id,
            label,
            problem:
              `frequency "${frequencyUnit}" is not supported by this input; ` +
              `use "${sizeUnit}|NA" or one of ` +
              [...allowed].map((unit) => `"${sizeUnit}|${unit}"`).join(", "),
            value: selectedId,
          });
        }
      }

      const raw = override.value ?? component["defaultValue"];
      const fromOverride = override.value !== undefined || override.unit !== undefined;
      // Size validations are expressed in the output unit, so validate after conversion.
      const numeric = numericValue(component, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";

      let value = convertSize(numeric, sizeUnit, outputSize);
      if (frequencyUnit !== "NA" && outputFrequency !== "NA") {
        value = convertRateTime(value, frequencyUnit, outputFrequency);
      }
      assertValid(component, value, raw, context, fromOverride);

      const sizeLabel =
        sizeOptions.find((option) => option.id === sizeUnit)?.label ?? sizeUnit.toUpperCase();
      const frequencyLabel = frequencyOptions.find((option) => option.id === frequencyUnit)?.label;
      const optionLabelText =
        frequencyUnit === "NA" || !frequencyLabel
          ? sizeLabel
          : `${sizeLabel} per ${frequencyLabel}`;

      return {
        value,
        present,
        ...(present ? { saved: { value: raw as string | number, unit: selectedId } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${String(raw)} ${optionLabelText})` }
          : {}),
      };
    }

    case "utilization": {
      // The live form offers a fixed list of durations (not a definition
      // field) and saves the entered amount plus the duration id. The engine
      // value is the converted hours a month the maths section consumes.
      const declaredDuration = component["defaultDuration"];
      const durationId =
        override.unit ??
        (typeof declaredDuration === "string" && declaredDuration !== ""
          ? declaredDuration
          : DEFAULT_UTILIZATION_DURATION);
      if (!UTILIZATION_DURATIONS[durationId]) {
        throw new InputValidationError({
          serviceCode: context.serviceCode,
          componentId: component.id,
          label,
          problem:
            `unit "${durationId}" is not one of ` + Object.keys(UTILIZATION_DURATIONS).join(", "),
          value: durationId,
        });
      }
      const duration = UTILIZATION_DURATIONS[durationId]!;
      const raw = override.value ?? component["defaultValue"] ?? DEFAULT_UTILIZATION_VALUE;
      const fromOverride = override.value !== undefined || override.unit !== undefined;
      const entered = fromOverride
        ? requireNumeric(component, raw, context)
        : numericValue(component, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      const decimalPlaces =
        typeof component["decimalPlaces"] === "number"
          ? component["decimalPlaces"]
          : DEFAULT_UTILIZATION_DECIMALS;
      const hours = utilizationHours(
        entered,
        durationId,
        component["roundUpToHours"] === true,
        decimalPlaces
      );
      // Range validations run on the converted hours, not the entry.
      if (fromOverride && present) {
        const problem = utilizationProblem(hours, component);
        if (problem) {
          throw new InputValidationError({
            serviceCode: context.serviceCode,
            componentId: component.id,
            label,
            problem,
            value: raw,
          });
        }
      }
      return {
        value: hours,
        present,
        // The live form saves the text the user typed plus the duration id. The
        // value stays a string because the calculator's rehydrator treats a
        // numeric 0 as an empty field (lodash `isEmpty(0)`) and drops the unit.
        ...(present
          ? { saved: { value: typeof raw === "string" ? raw.trim() : String(entered), unit: durationId } }
          : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${formatNumber(entered)} ${duration.label})` }
          : {}),
      };
    }

    case "throughput": {
      // Throughput options carry both an index id and the unit value; the live
      // state selects the value (for example "mbps").
      const options = Array.isArray(component["options"])
        ? (component["options"] as Array<Record<string, unknown>>)
            .map((option) => ({
              id: String(option["value"] ?? option["id"] ?? ""),
              label: String(option["label"] ?? option["value"] ?? ""),
            }))
            .filter((option) => option.id !== "")
        : [];
      const output = isOverrideObject(component["outputThroughput"])
        ? String((component["outputThroughput"] as Record<string, unknown>)["value"] ?? "mbps")
        : "mbps";
      const raw = override.value ?? component["defaultValue"];
      const fromOverride = override.value !== undefined || override.unit !== undefined;
      const numeric = fromOverride
        ? requireNumeric(component, raw, context)
        : numericValue(component, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      const selectedId =
        override.unit ?? String(component["defaultThroughput"] ?? output);
      if (present && options.length > 0 && !options.some((option) => option.id === selectedId)) {
        throw new InputValidationError({
          serviceCode: context.serviceCode,
          componentId: component.id,
          label,
          problem:
            `unit "${selectedId}" is not one of ` +
            options.map((option) => option.id).join(", "),
          value: selectedId,
        });
      }
      const converted = convertThroughput(numeric, selectedId, output);
      // Throughput validations apply to the entered amount.
      assertValid(component, numeric, raw, context, fromOverride);
      const option = options.find((entry) => entry.id === selectedId);
      return {
        value: converted,
        present,
        ...(present ? { saved: { value: numeric, unit: selectedId } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${String(numeric)} ${option?.label ?? selectedId})` }
          : {}),
      };
    }

    case "frequency": {
      const options = asOptions(component["options"]);
      const outputFrequency = isOverrideObject(component["outputFrequency"])
        ? String((component["outputFrequency"] as Record<string, unknown>)["id"] ?? "perMonth")
        : String(component["outputFrequency"] ?? "perMonth");
      const raw = override.value ?? component["defaultValue"];
      const fromOverride = override.value !== undefined || override.unit !== undefined;
      // Live validates the typed amount for decimals only; min/max apply to the
      // converted value below.
      const numeric = numericValue(component, raw, context);
      assertDecimals(component, numeric, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      const defaultFrequency = component["defaultFrequency"];
      const selectedId = override.unit ?? (defaultFrequency === undefined ? "" : String(defaultFrequency));
      const option = options.find((entry) => entry.id === selectedId);
      if (present && !selectedId) {
        throw new EngineError(
          `frequency input "${component.id}" has a value but no selected frequency`,
          "MISSING_UNIT",
          { componentId: component.id }
        );
      }
      // Live `performFrequencyCalculation`: the same-unit case keeps the raw
      // value, otherwise the converted rate is toFixed to `decimalPlaces`
      // (default two) before it reaches the maths.
      const decimals =
        typeof component["decimalPlaces"] === "number" ? Number(component["decimalPlaces"]) : 2;
      const converted =
        selectedId === outputFrequency
          ? numeric
          : roundConverted(convertFrequency(numeric, selectedId, outputFrequency), decimals);
      // Live validates the converted value against min/max.
      assertValid(component, converted, raw, context, fromOverride);
      return {
        value: converted,
        present,
        ...(present ? { saved: { value: raw as string | number, unit: selectedId } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${String(raw)} ${option?.label ?? selectedId})` }
          : {}),
      };
    }

    case "durationInput": {
      const options = asOptions(component["dropDownDuration"]);
      const outputUnit = String(component["outputDurationUnit"] ?? "sec");
      const raw = override.value ?? component["defaultValue"];
      const fromOverride = override.value !== undefined || override.unit !== undefined;
      const numeric = numericValue(component, raw, context);
      assertDecimals(component, numeric, raw, context);
      const present = raw !== undefined && raw !== null && raw !== "";
      // Live `_getDefaultOption` (bundle 490612) matches `defaultDuration`
      // against option values and otherwise takes the first option. A
      // definition may spell the default as a label (Comprehend's
      // `defaultDuration: "hours"` against `{value: "hr", label: "hours"}`);
      // live selects the first option there, so the payload must too.
      const declaredDefault =
        component["defaultDuration"] === undefined
          ? undefined
          : String(component["defaultDuration"]);
      const option =
        override.unit === undefined
          ? options.find((entry) => entry.id === declaredDefault) ?? options[0]
          : resolveDurationOption(options, override.unit);
      if (override.unit !== undefined && !option && options.length > 0) {
        throw new InputValidationError({
          serviceCode: context.serviceCode,
          componentId: component.id,
          label,
          problem:
            `unit "${override.unit}" is not one of ` +
            options.map((entry) => entry.id).join(", "),
          value: override.unit,
        });
      }
      const selectedId = option?.id ?? override.unit ?? declaredDefault ?? outputUnit;
      // Live `calculateDuration`: exact seconds-per-unit ratio, ROUND_UP at
      // `outputDecimalPlaces` (default two). The same unit keeps the raw value.
      const decimals =
        component["outputDecimalPlaces"] === undefined
          ? 2
          : Number(component["outputDecimalPlaces"]);
      const converted =
        selectedId === outputUnit
          ? numeric
          : convertDuration(numeric, selectedId, outputUnit, decimals);
      // Live validates the converted value against min/max.
      assertValid(component, converted, raw, context, fromOverride);
      return {
        value: converted,
        present,
        ...(present ? { saved: { value: numeric, unit: selectedId } } : {}),
        ...(displayInSummary && present
          ? { configSummary: `${label} (${formatNumber(numeric)} ${option?.label ?? selectedId})` }
          : {}),
      };
    }

    case "radioTiles": {
      const options = Array.isArray(component["radioOptions"])
        ? (component["radioOptions"] as Array<Record<string, unknown>>)
        : [];
      const raw = override.value ?? component["defaultSelection"];
      const selected = String(raw ?? options[0]?.["value"] ?? "");
      const option = options.find((entry) => String(entry["value"]) === selected);
      if (!option && options.length > 0) {
        throw new InputValidationError({
          serviceCode: context.serviceCode,
          componentId: component.id,
          label,
          problem:
            `"${selected}" is not one of ` + options.map((entry) => String(entry["value"])).join(", "),
          value: selected,
        });
      }
      return {
        value: selected,
        present: true,
        saved: { value: selected },
        ...(displayInSummary
          ? { configSummary: `${label} (${String(option?.["label"] ?? selected)})` }
          : {}),
      };
    }

    case "workload": {
      const selection = referenceValue(component, 0, context);
      const requested =
        override.value === undefined
          ? { workloadType: selection ?? "consistent", data: undefined }
          : override.value;
      const shapes = normalizeWorkload(requested, component.id);
      return {
        value: shapes.raw,
        present: true,
        // Live saves `initialState.value`, which is the display shape: daily
        // patterns keep their selected days as a day-name array.
        saved: { value: shapes.display },
        ...(displayInSummary ? { configSummary: workloadSummary(shapes.display) } : {}),
      };
    }

    case "ec2InstanceSearch":
    case "instanceFinder": {
      const ec2 = requireEc2(context, component);
      const requested = override.value;
      const instance = selectInstance(ec2, requested, component.id);
      return {
        value: instanceRuntimeValue(instance, CURRENCY),
        present: true,
        saved: { value: instance.instanceType },
        ...(displayInSummary ? { configSummary: `${label} (${instance.instanceType})` } : {}),
      };
    }

    case "ec2AdvPricingStrategyV2": {
      const ec2 = requireEc2(context, component);
      const tenancyId = referenceValueById(component, "tenancy", context);
      const tenancy = ec2Tenancy(tenancyId);
      const strategyOverride =
        typeof override.value === "object" && override.value !== null ? override.value : undefined;
      const strategy = resolvePricingStrategy(component, strategyOverride, tenancy);
      const instanceType = instanceTypeOf(referenceValueById(component, "instanceType", context));
      const instance = ec2.data.instances.get(instanceType);
      if (!instance) {
        throw new EngineError(
          `no EC2 price for instance "${instanceType}" in ${ec2.data.requested.regionName}`,
          "MISSING_PRICE",
          { componentId: component.id, instanceType }
        );
      }
      const workload = asWorkload(referenceValueById(component, "workload", context), component.id);
      const plan = planOf(strategy);
      let rate;
      if (plan) {
        rate = rateFor(instance, plan.model, plan.term, plan.payment);
        if (!rate) {
          throw new EngineError(
            `no ${plan.model} ${plan.term} ${plan.payment} rate for ${instanceType}`,
            "MISSING_PRICE",
            { componentId: component.id, instanceType, ...plan }
          );
        }
      }
      const split = splitWorkload(workload, strategy.model, planBreakeven(plan, rate, instance));
      // Live reads the utilization hours only for a `consistent` on-demand
      // workload; a graph workload contributes the split's own hours
      // (`O()` in the V2 component hands `onDemandHours` the split total).
      const splitHours = (split.onDemandHours || 0) + (split.reservedHours || 0);
      const onDemandHours =
        strategy.model === "onDemand" && workload.workloadType === "consistent"
          ? strategy.utilization.hours
          : splitHours;
      const spotDiscount =
        strategy.model === "spot"
          ? strategy.spotDiscount >= 0
            ? strategy.spotDiscount
            : (ec2.spot[instanceType] ?? 0)
          : -1;
      const state: Ec2StrategyState = {
        radioValue: strategy.selectedOption,
        model: strategy.model,
        term: strategy.term,
        payment: strategy.upfrontPayment,
        instanceType,
        onDemandRate: instance.onDemandRate,
        onDemandHours,
        spotDiscount,
        workload,
        split,
        selectedResOption: {
          singleUpfrontCost: rate?.upfrontRate ?? 0,
          singleMonthlyCost: rate?.monthlyRate ?? 0,
        },
      };
      return {
        value: state,
        present: true,
        saved: { value: savedStrategy(strategy, spotDiscount) },
        // The live component always writes a summary string, even though the
        // definition does not set `displayInConfigSummary`.
        configSummary: strategySummary(component, strategy, spotDiscount),
      };
    }

    case "ec2AdvPricingStrategy": {
      const ec2 = requireEc2(context, component);
      const selection = String(referenceValueById(component, "pricingStrategySelection", context) ?? "");
      const strategy = v1Strategy(selection);
      const instanceType = instanceTypeOf(referenceValueById(component, "instanceType", context));
      const instance = ec2.data.instances.get(instanceType);
      if (!instance) {
        throw new EngineError(
          `no EC2 price for instance "${instanceType}" in ${ec2.data.requested.regionName}`,
          "MISSING_PRICE",
          { componentId: component.id, instanceType }
        );
      }
      const workload = asWorkload(referenceValueById(component, "workload", context), component.id);
      const plan = planOf(strategy);
      let rate;
      if (plan) {
        rate = rateFor(instance, plan.model, plan.term, plan.payment);
        if (!rate) {
          throw new EngineError(
            `no ${plan.model} ${plan.term} ${plan.payment} rate for ${instanceType}`,
            "MISSING_PRICE",
            { componentId: component.id, instanceType, ...plan }
          );
        }
      }
      const split = splitWorkload(workload, strategy.model, planBreakeven(plan, rate, instance));
      // The legacy component holds the split's total hours for every strategy.
      const onDemandHours = (split.onDemandHours || 0) + (split.reservedHours || 0);
      const spotDiscount = strategy.model === "spot" ? (ec2.spot[instanceType] ?? 0) : -1;
      const state: Ec2StrategyState = {
        radioValue: strategy.selectedOption,
        model: strategy.model,
        term: strategy.term,
        payment: strategy.upfrontPayment,
        instanceType,
        onDemandRate: instance.onDemandRate,
        onDemandHours,
        spotDiscount,
        workload,
        split,
        selectedResOption: {
          singleUpfrontCost: rate?.upfrontRate ?? 0,
          singleMonthlyCost: rate?.monthlyRate ?? 0,
        },
      };
      return {
        value: state,
        present: true,
        saved: { value: savedV1Strategy(strategy, spotDiscount) },
        // The live legacy component writes its summary on every change, like
        // the V2 component, even without `displayInConfigSummary`.
        configSummary: v1StrategySummary(strategy),
      };
    }

    case "ec2AdvPricingMetrics": {
      const workload = asWorkload(referenceValueById(component, "workload", context), component.id);
      const strategy = referenceValueById(component, "pricingStrategy", context);
      const model = modelOfState(strategy);
      const split = splitWorkload(workload, model);
      const count = (split.reservedCount || 0) + (split.ondemandCount || 0);
      return {
        value: count,
        present: true,
        saved: { value: count },
        ...(displayInSummary ? { configSummary: `${label} (${count})` } : {}),
      };
    }

    case "conditionalCheckboxes": {
      // Live `Wn` (bundle 647702) stores each option as its own boolean
      // component and the container as `{checkedStates}` (`Gn`, 647020). An
      // option the licence answers do not offer holds `null` (`Vn`, 646167),
      // and the values settle in licence order, so the prefetch already
      // resolved them; a bare component resolves the same way here.
      const options = Array.isArray(component["options"])
        ? (component["options"] as Array<Record<string, unknown>>)
        : [];
      const resolved =
        context.windows?.license.checkedStates ??
        resolveCheckboxValues([component], context.overrides);
      const checkedStates: Record<string, boolean | null> = {};
      const extraValues: Record<string, boolean | null> = {};
      for (const option of options) {
        const id = option["id"];
        if (typeof id !== "string") continue;
        const checked = resolved[id] ?? null;
        checkedStates[id] = checked;
        extraValues[id] = checked;
      }
      const extraSaved: Record<string, CalculationComponentValue> = {};
      for (const [id, checked] of Object.entries(checkedStates)) {
        extraSaved[id] = { value: checked };
      }
      return {
        value: { checkedStates },
        present: true,
        saved: { checkedStates } as unknown as CalculationComponentValue,
        extraValues,
        extraSaved,
      };
    }

    case "workloadsConditionalComponent": {
      const storeVariable =
        typeof component["storeVariable"] === "string"
          ? (component["storeVariable"] as string)
          : undefined;
      if (!storeVariable) {
        // Alert/text options write no component value (live `Zi`, 682880).
        return { value: null, present: false };
      }
      const windows = context.windows;
      let value: string | null = null;
      if (windows) {
        if (storeVariable === "workflow") {
          value = windows.workflow;
        } else if (storeVariable === "windowsLicensePurchaseDate") {
          value = windows.license.windowsLicensePurchaseDate;
        } else if (storeVariable === "sqlLicensePurchaseDate") {
          value = windows.license.sqlLicensePurchaseDate;
        }
      }
      if (!windows) {
        const refers = Array.isArray(component["refer"])
          ? (component["refer"] as unknown[])
          : [];
        const values: Record<string, unknown> = {};
        for (const id of refers) {
          if (typeof id !== "string") continue;
          values[id] = context.get?.(id);
        }
        const option = matchConditionalOption(component, values);
        value = option ? (conditionalOptionValue(option) ?? null) : null;
      }
      return {
        value,
        present: true,
        // Live's conditional component saves under `storeVariable`, not under
        // its own definition id. `tenancyWorkflow` is the engine's id for the
        // tenancy question; live stores `workflow` only. A purchase-date
        // question that is not offered stores `null` and live drops it from the
        // payload entirely (`windowsLicensePurchaseDate`/`sqlLicensePurchaseDate`
        // are absent from the shared reference payload), so do not save a null.
        ...(storeVariable === "workflow"
          ? {}
          : value === null
            ? {}
            : { saved: { value } }),
        extraValues: { [storeVariable]: value },
        ...(value === null ? {} : { extraSaved: { [storeVariable]: { value } } }),
      };
    }

    case "inputField": {
      const machine = windowsMachine(context, component.id);
      const value =
        overrideValue(context.overrides, component.id) !== undefined
          ? String(overrideValue(context.overrides, component.id))
          : machine
            ? machine.description
            : `${String(component["value"] ?? "")} ${sequenceOf(component.id, context)}`.trim();
      return {
        value,
        present: true,
        saved: { value },
        ...(displayInSummary ? { configSummary: `${label} (${value})` } : {}),
      };
    }

    case "workloadDropdown": {
      const machine = requireWindowsMachine(context, component, label);
      const selected = workloadDropdownSelection(context, component, machine, label);
      const attributeId = component["attributeId"];
      const value: Record<string, unknown> = { selectedId: selected.id, selectedLabel: selected.label };
      if (typeof attributeId === "string") value["attributeId"] = attributeId;
      if (component["dynamicOptions"] === true) {
        value["newOptions"] = selected.options.map((option) => ({
          id: option.id,
          label: option.label,
        }));
        value["newInitialState"] = selected.id;
      }
      // Live's `workloadDropdown` save format stores the selected id as a plain
      // string, not the dropdown state (`Jo.convertToSaveFormat`, bundle
      // 725832; live payloads carry `"windows-li"`, `"std-byol"`, `"4"`). Its
      // rehydration accepts `value.selectedId || value`, which is why the
      // object shape worked in the editor even though it was not live's.
      return {
        value,
        present: true,
        saved: { value: selected.id },
        ...(displayInSummary ? { configSummary: `${label} (${selected.label})` } : {}),
      };
    }

    case "windowsWorkloadStorage": {
      const machine = requireWindowsMachine(context, component, label);
      const entries = storageEntries(machine.storage);
      const summary = displayInSummary
        ? machine.storage
            .map(
              (volume, index) =>
                `Volume #${index + 1} : ${storageVolumeSummary(volume)}`
            )
            .join(", ")
        : null;
      return {
        value: entries,
        present: true,
        saved: { value: entries },
        ...(summary ? { configSummary: `${summary}` } : {}),
      };
    }

    case "sqlPassiveNode": {
      const machine = windowsMachine(context, component.id);
      const value = machine
        ? machine.passiveNodes
        : (numericOverride(context.overrides, component.id) ?? 0);
      // Live `Ho` only dispatches on mount when the default value is truthy
      // (`componentDidMount`: `e && this.onInput(...)`), so a zero passive
      // count writes no config summary. Its onChange stores `value: n || 0`
      // where `n` is the input's text, so the saved value is the string the
      // field holds (`"0"` in live's reference payload).
      return {
        value,
        present: true,
        saved: { value: String(value) },
        ...(displayInSummary && value !== 0 ? { configSummary: `${label} (${value})` } : {}),
      };
    }

    case "workflowInstruction": {
      // Static instructions plus the Excel template download; it writes no
      // calculation component (live `sa`, bundle 728033).
      return { value: 0, present: false };
    }

    case "uploadTable": {
      // The uploaded spreadsheet feeds the dedicated-host recommendation job
      // (`Aa`, bundle 748190). It writes no calculation component.
      return { value: 0, present: false };
    }

    case "workloadsInstanceSearch": {
      const machine = requireWindowsMachine(context, component, label);
      return {
        value: machine.instance as unknown as EngineValue,
        present: true,
        // Live does not save the search selection: its state is rebuilt from
        // `workloadInstanceMath.value[cardId].instanceType` and the shared card
        // list (probe notSaved list). The advanced-view row is display only.
        // Live only dispatches this component when the advanced-view table is
        // rendered and a row is selected.
        ...(machine.selectionChoice === "advancedView"
          ? { configSummary: `${label} (${machine.instance.instanceType})` }
          : {}),
      };
    }

    case "dedicatedHostsReviewTable": {
      const dedicated = requireDedicated(context, component);
      const saved = savedDedicatedHostWorkflow(dedicated.workflow, {
        workflow: "dedicated",
        allText: dedicated.allText,
      });
      return {
        value: dedicated.workflow.recommendationResult as unknown as EngineValue,
        present: true,
        // Live's review table injects the job result into the virtual
        // `dhRecommendationWorkflow` component (`onChange`, bundle 766113).
        extraValues: { dhRecommendationWorkflow: dedicated.workflow as unknown as EngineValue },
        extraSaved: {
          dhRecommendationWorkflow: saved as unknown as CalculationComponentValue,
        },
      };
    }

    case "dedicatedHostsCostTable": {
      const dedicated = requireDedicated(context, component);
      // Live keeps `dhPricingMap` as a `Map` and its save conversion writes the
      // entries as an array of `[key, rate]` pairs (bundle 766113 stores the Map
      // as `value`); the payload in receipts/probes/w42-windows-save-format.json
      // carries `[["m6a",{hourly,upfront}], ...]`. Both table components carry
      // `subType: "dedicatedHostsCostTable"`.
      const pricingMap = Object.entries(dedicated.pricingMap);
      return {
        value: dedicated.costTableItems as unknown as EngineValue,
        present: true,
        extraValues: {
          dhCostTableAllItems: dedicated.costTableItems,
          dhPricingMap: dedicated.pricingMap,
        },
        extraSaved: {
          dhPricingMap: {
            value: pricingMap,
            subType: "dedicatedHostsCostTable",
          } as unknown as CalculationComponentValue,
          dhCostTableAllItems: {
            value: dedicated.costTableItems,
            subType: "dedicatedHostsCostTable",
          } as unknown as CalculationComponentValue,
        },
      };
    }

    case "sqlSummary": {
      const dedicated = requireDedicated(context, component);
      return {
        value: dedicatedHostSqlSummary(
          dedicated.workflow.hostToLicensesMapping
        ) as unknown as EngineValue,
        present: true,
      };
    }

    case "windowsSummary": {
      const dedicated = requireDedicated(context, component);
      return {
        value: dedicatedHostWindowsSummary(
          dedicated.workflow.hostToLicensesMapping
        ) as unknown as EngineValue,
        present: true,
      };
    }

    case "workloadPriceSetFetcher": {
      const windows = requireWindows(context);
      return { value: { priceByOs: windows.priceByOs }, present: false };
    }

    case "pricingStrategy": {
      const groups = Array.isArray(component["radioGroups"])
        ? (component["radioGroups"] as Array<Record<string, unknown>>)
        : [];
      const record =
        typeof override.value === "object" && override.value !== null
          ? (override.value as Record<string, unknown>)
          : {};
      const chosen = groups.map((group) => {
        const options = Array.isArray(group["options"])
          ? (group["options"] as Array<Record<string, unknown>>)
          : [];
        const field = String(group["value"] ?? "");
        const overrideValue = field === "model" ? record["model"] : field === "term" ? record["term"] : record["upfrontPayment"];
        const selected = String(
          overrideValue ?? group["defaultOption"] ?? options[0]?.["value"] ?? ""
        );
        return { field, selected, options };
      });
      const model = chosen[0]?.selected ?? "instanceSavings";
      const term = chosen[1]?.selected ?? "1yr";
      const payment = chosen[2]?.selected ?? "NoUpfront";
      // Live `S` (bundle 728560) maps the Standard Reserved option to the
      // `standard` plan key; every other model keeps its own value.
      const attributeId = `${model === "reserved" ? "standard" : model}:${term}:${payment}`;
      const value = { attributeId, model, term, payment, initialState: [model, term, payment] };
      const modelLabel = chosen[0]?.options.find((entry) => String(entry["value"]) === model)?.["label"];
      return {
        value,
        present: true,
        // Live `convertToSaveFormat` (bundle 548600) does not store the ids it
        // prices from: the model keeps its id, the term is stored as its label
        // (`1yr` -> `1 Year`) and the payment as live's three-word form
        // (`NoUpfront` -> `None`). Rehydration indexes its own tables with the
        // stored strings (`ce.g.term[i]`, `ce.g.payment[o]`, bundle 2998853), so
        // an id in either slot throws and the page shows
        // "Sorry, something went wrong" (dedicated host) or a zeroed
        // `Required input` row (shared tenancy). Measured 2026-11-30 on
        // receipts/w42-windows-*.json.
        saved: {
          value: savedPricingStrategyValue({ model, term, payment }),
        },
        ...(displayInSummary
          ? { configSummary: `${label} (${String(modelLabel ?? model)})` }
          : {}),
      };
    }

    case "priceSelector": {
      // A price row is only meaningful when the template's fetcher ran.
      requireEc2(context, component);
      const pricing = (component["pricing"] ?? {}) as Record<string, unknown>;
      const refers = Array.isArray(pricing["refers"])
        ? (pricing["refers"] as Array<Record<string, unknown>>)
        : [];
      const strategy = refers[0]
        ? context.get?.(String(refers[0]["variableId"]))
        : undefined;
      const path = priceSelectorPath(pricing, { value: strategy });
      if (!path) return { value: 0, present: true, saved: { value: 0 } };
      const instanceRef = Array.isArray(component["refers"])
        ? (component["refers"] as Array<Record<string, unknown>>)[0]
        : undefined;
      const instance = instanceRef
        ? context.get?.(String(instanceRef["variableId"]))
        : undefined;
      const raw = resolvePath(instance, path);
      const numeric = Number(raw);
      return {
        value: Number.isFinite(numeric) ? numeric : 0,
        present: true,
        saved: { value: Number.isFinite(numeric) ? numeric : 0 },
      };
    }

    case "columnFormIPM": {
      const data = context.columnForms.get(component.id);
      if (!data) {
        throw new EngineError(
          `columnFormIPM "${component.id}" has no prefetched PLC_2.0 data in ` +
            `${context.serviceCode}/${context.templateId}`,
          "UNSUPPORTED_INPUT",
          {
            serviceCode: context.serviceCode,
            templateId: context.templateId,
            componentId: component.id,
            subType,
          }
        );
      }
      const result = evaluateColumnForm(
        asColumnFormComponent(component),
        data,
        override.value
      );
      return {
        value: result.monthly,
        present: true,
        saved: result.saved,
        ...(result.configSummary !== "" ? { configSummary: result.configSummary } : {}),
        extraValues: result.extraValues,
      };
    }

    case "dataTransferV2": {
      const rows = normalizeRows(
        override.value,
        component["dataTransferTypes"]
      );
      const mapping = component["mappingDefinitionName"];
      if (typeof mapping !== "string" || mapping === "") {
        throw new EngineError(
          `dataTransferV2 "${component.id}" has no mappingDefinitionName`,
          "BAD_DEFINITION",
          { componentId: component.id }
        );
      }
      const transferContext: TransferContext = {
        componentId: component.id,
        regionName: context.regionName,
        mapping,
        prices: context.prices,
        regionNameByCode: context.regionNameByCode,
        regionCodeByName: context.regionCodeByName,
      };
      const evaluated = evaluateTransferRows(rows, transferContext);
      return {
        value: evaluated.monthly,
        present: true,
        saved: { value: toSavedRows(rows) },
        ...(displayInSummary
          ? { configSummary: transferSummary(rows, context.regionNameByCode) }
          : {}),
      };
    }

    default:
      throw new EngineError(
        `no handler for input subtype "${subType}" (${context.serviceCode}/${context.templateId}/${component.id})`,
        "UNSUPPORTED_INPUT",
        {
          serviceCode: context.serviceCode,
          templateId: context.templateId,
          componentId: component.id,
          subType,
        }
      );
  }
}

function formatNumber(value: number): string {
  return String(Number(value.toFixed(6)));
}

function requireEc2(context: InputContext, component: Component): Ec2Prefetch {
  if (!context.ec2) {
    throw new EngineError(
      `"${component.subType}" (${context.serviceCode}/${context.templateId}/${component.id}) ` +
        `needs the template's ec2PriceFetcher data, which was not prefetched`,
      "UNSUPPORTED_INPUT",
      { componentId: component.id, subType: component.subType }
    );
  }
  return context.ec2;
}

function referenceValue(
  component: Component,
  index: number,
  context: InputContext
): unknown {
  const refers = Array.isArray(component["refers"])
    ? (component["refers"] as Array<Record<string, unknown>>)
    : [];
  const entry = refers[index];
  if (!entry) return undefined;
  return context.get?.(String(entry["variableId"]));
}

function referenceValueById(
  component: Component,
  variableId: string,
  context: InputContext
): unknown {
  const refers = Array.isArray(component["refers"])
    ? (component["refers"] as Array<Record<string, unknown>>)
    : [];
  const entry =
    refers.find((candidate) => candidate["variableId"] === variableId) ?? refers[0];
  if (!entry) return undefined;
  const value = context.get?.(String(entry["variableId"]));
  // A refer with `path: "value"` reads the field out of a component value object.
  const path = entry["path"];
  if (typeof path === "string" && path === "value" && typeof value === "object" && value !== null) {
    return (value as Record<string, unknown>)["value"] ?? value;
  }
  return value;
}

function instanceTypeOf(value: unknown): string {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const direct = record["instanceType"] ?? record["instanceName"] ?? record["value"];
    if (typeof direct === "string" && direct !== "") return direct;
    const attributes = record["attributes"];
    if (typeof attributes === "object" && attributes !== null) {
      const name = (attributes as Record<string, unknown>)["aws:ec2:instanceType"];
      if (typeof name === "string" && name !== "") return name;
    }
  }
  throw new EngineError("EC2 instance selection has no instance type", "MISSING_INPUT");
}

function selectInstance(
  ec2: Ec2Prefetch,
  requested: unknown,
  componentId: string
): Ec2Instance {
  const name = requested === undefined ? "" : instanceTypeOf(requested);
  if (name !== "") {
    const instance = ec2.data.instances.get(name);
    if (!instance) {
      throw new EngineError(
        `no EC2 price for instance "${name}" in ${ec2.data.requested.regionName} ` +
          `(${ec2.data.requested.operatingSystem}, ${ec2.data.requested.tenancy})`,
        "MISSING_PRICE",
        { componentId, instanceType: name }
      );
    }
    return instance;
  }
  const current = ec2.data.order.find(
    (instanceType) =>
      ec2.data.instances.get(instanceType)?.attributes["aws:ec2:currentGeneration"] === "Yes"
  );
  const chosen = current ?? ec2.data.order[0];
  const instance = chosen ? ec2.data.instances.get(chosen) : undefined;
  if (!instance) {
    throw new EngineError(
      `the EC2 price index for ${ec2.data.requested.regionName} has no instances`,
      "MISSING_PRICE",
      { componentId, regionName: ec2.data.requested.regionName }
    );
  }
  return instance;
}

function instanceRuntimeValue(instance: Ec2Instance, currency: string): Record<string, unknown> {
  const money = (rate: Record<string, number>): Record<string, number> => rate;
  const price: Record<string, Record<string, Record<string, number>>> = {};
  for (const [key, rate] of Object.entries(instance.price)) {
    price[key] = {
      adjustedMonthlyRate: money({ [currency]: rate.adjustedMonthlyRate }),
      effectiveHourlyRate: money({ [currency]: rate.effectiveHourlyRate }),
      monthlyRate: money({ [currency]: rate.monthlyRate }),
      upfrontRate: money({ [currency]: rate.upfrontRate }),
      ...(rate.savingsPlanRate === undefined
        ? {}
        : { savingsPlanRate: money({ [currency]: rate.savingsPlanRate }) }),
    };
  }
  return {
    instanceType: instance.instanceType,
    attributes: instance.attributes,
    onDemandRate: { [currency]: instance.onDemandRate },
    price,
    spotAvgDiscount: instance.spotAvgDiscount,
  };
}

function asWorkload(value: unknown, componentId: string): Ec2Workload {
  return normalizeWorkload(value, componentId).raw;
}

/**
 * The breakeven hours live `calculateCosts` hands the workload splitter
 * (`analysis/bundle.js` offset 143824): the selected row's upfront, effective
 * hourly rate, on-demand rate and term. Savings plans and the cost-optimized
 * mix classify each workload bucket against it; reserved and on-demand/spot
 * strategies ignore it because their splitter branch does not compare hours.
 */
function planBreakeven(
  plan: { term: Ec2Term } | undefined,
  rate: { upfrontRate: number; effectiveHourlyRate: number } | undefined,
  instance: Ec2Instance
): number {
  if (!plan || !rate) return 0;
  return breakevenHours({
    upfrontRate: rate.upfrontRate,
    onDemandRate: instance.onDemandRate,
    effectiveHourlyRate: rate.effectiveHourlyRate,
    term: plan.term,
  });
}

function modelOfState(value: unknown): Ec2Model {
  if (typeof value === "object" && value !== null) {
    const model = (value as Record<string, unknown>)["model"];
    if (typeof model === "string") {
      if (model === "standard" || model === "convertible") return model;
      if (model === "compute-savings") return "computeSavings";
      if (model === "instance-savings") return "instanceSavings";
      if (model === "on-demand") return "onDemand";
      if (model === "spot") return "spot";
      if (
        model === "computeSavings" ||
        model === "instanceSavings" ||
        model === "onDemand" ||
        model === "costOptimized"
      ) {
        return model;
      }
    }
  }
  return "computeSavings";
}

function savedStrategy(strategy: Ec2PricingStrategy, spotDiscount: number): Record<string, unknown> {
  const base: Record<string, unknown> = {
    selectedOption: strategy.selectedOption,
    term: strategy.term,
    upfrontPayment: strategy.upfrontPayment,
    model: strategy.model,
  };
  if (strategy.model === "spot") {
    base["spotDiscountPercentage"] = spotDiscount;
  }
  if (strategy.model === "onDemand") {
    base["term"] = "1 year";
    base["utilizationValue"] = strategy.utilization.value;
    base["utilizationUnit"] = strategy.utilization.unit;
  }
  return base;
}

/** Plan label live prints in the summary for a chosen radio option. */
function strategyOptionLabel(component: Component, selectedOption: string): string {
  const options = Array.isArray(component["options"])
    ? (component["options"] as Array<Record<string, unknown>>)
    : [];
  const option = options.find((entry) => String(entry["value"]) === selectedOption);
  return String(option?.["label"] ?? selectedOption);
}

const PAYMENT_WORDS: Record<string, string> = {
  None: "No Upfront",
  Partial: "Partial Upfront",
  All: "All Upfront",
};

function strategySummary(
  component: Component,
  strategy: Ec2PricingStrategy,
  spotDiscount: number
): string {
  // Live writes `Pricing strategy (...)` from the component state; the label in
  // the definition ("Advance pricing strategy") is not what reaches the summary.
  const label = "Pricing strategy";
  const option = strategyOptionLabel(component, strategy.selectedOption);
  if (strategy.model === "onDemand") {
    return `${label} (${option} Utilization: ${strategy.utilization.value} ${strategy.utilization.unit})`;
  }
  if (strategy.model === "spot") {
    return `${label} (${option} Discount: ${spotDiscount}%)`;
  }
  const term = termOf(strategy.term);
  const payment = PAYMENT_WORDS[strategy.upfrontPayment] ?? strategy.upfrontPayment;
  return `${label} (${option} ${term ?? ""}  ${payment})`;
}

/** `ec2AdvPricingStrategy` (V1) always starts on 1 year / no upfront. */
function v1Strategy(selection: string): Ec2PricingStrategy {
  const selectedOption = selection === "" ? "instance-savings" : selection;
  return {
    selectedOption,
    term: "1 Year",
    upfrontPayment: "None",
    model: modelOfOption(selectedOption),
    spotDiscount: -1,
    utilization: strategyUtilization(undefined),
  };
}

function savedV1Strategy(
  strategy: Ec2PricingStrategy,
  spotDiscount: number
): Record<string, unknown> {
  if (strategy.model === "spot") return { spotDiscountPercentage: spotDiscount };
  if (
    strategy.model === "standard" ||
    strategy.model === "convertible" ||
    strategy.model === "costOptimized"
  ) {
    return {
      term: strategy.term,
      // Live saves the selected row's model, mapped `No` -> standard and
      // `Yes` -> convertible (`convertToSaveFormat`, offset 619721); the
      // cost-optimized default row is standard.
      model: strategy.model === "convertible" ? "convertible" : "standard",
      upfrontPayment: strategy.upfrontPayment,
    };
  }
  if (strategy.model === "onDemand") return { term: "1 year" };
  return {
    term: strategy.term,
    model: strategy.model === "computeSavings" ? "computeSavings" : "instanceSavings",
    upfrontPayment: strategy.upfrontPayment,
  };
}

/**
 * The six labels live hardcodes for the legacy strategy summary (offset
 * 3002234) and the summary text its onChange writes (`Pricing strategy (...)`).
 */
const V1_OPTION_LABELS: Record<string, string> = {
  "instance-savings": "EC2 Instance Savings Plans",
  "compute-savings": "Compute Savings Plans",
  "cost-optimized": "On-Demand and Reserved",
  reserved: "All Reserved",
  "on-demand": "On-Demand",
  spot: "Spot",
};

function v1StrategySummary(strategy: Ec2PricingStrategy): string {
  const label = "Pricing strategy";
  const option = V1_OPTION_LABELS[strategy.selectedOption] ?? strategy.selectedOption;
  if (strategy.model === "spot" || strategy.model === "onDemand") {
    return `${label} (${option})`;
  }
  return `${label} (${option} ${strategy.term}  ${strategy.upfrontPayment} upfront)`;
}

/** Build the live `h()` price path for a `priceSelector` component. */
function priceSelectorPath(
  pricing: Record<string, unknown>,
  strategy: unknown
): string | undefined {
  const parts: string[] = [];
  const path = pricing["path"];
  if (typeof path === "string" && path !== "") parts.push(path);
  const attributes = pricing["attributes"];
  if (typeof attributes === "string" && strategy !== undefined) {
    const resolved = resolvePath(strategy, attributes);
    if (typeof resolved === "string") {
      const generate = Array.isArray(pricing["generatePriceFor"])
        ? (pricing["generatePriceFor"] as unknown[]).map(String)
        : [];
      if (
        ["standard", "convertible", "instanceSavings", "computeSavings"].some((model) =>
          generate.includes(model)
        )
      ) {
        const segments = resolved.split(":");
        if (segments[2] === "AllUpfront" || segments[2] === "FullUpfront") return undefined;
      }
      if (!generate.some((model) => resolved.includes(model))) return undefined;
      if (generate[0] !== "ondemand") parts.push(resolved);
    }
  }
  const suffix = pricing["pathSuffix"];
  if (typeof suffix === "string" && suffix !== "") parts.push(suffix);
  if (parts.length === 0) return undefined;
  // `[currency]` is substituted with the estimate currency, live
  // `replaceCurrencyPattern`.
  return parts.join(".").replace(/\[currency\]/g, CURRENCY);
}

/** Resolve a dotted path against a value, live `Object(s.a)`. */
function resolvePath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const segment of path.split(".")) {
    if (current === undefined || current === null) return undefined;
    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/* ------------------------------------------------------------------------- *
 * windowsWorkloads helpers
 * ------------------------------------------------------------------------- */

function overrideValue(overrides: Record<string, unknown>, id: string): unknown {
  const raw = overrides[id];
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && "value" in raw) {
    return (raw as Record<string, unknown>)["value"];
  }
  return raw;
}

function numericOverride(overrides: Record<string, unknown>, id: string): number | undefined {
  const value = overrideValue(overrides, id);
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function requireWindows(context: InputContext): WindowsPrefetch {
  if (!context.windows) {
    throw new EngineError(
      `windowsWorkloads component needs the prefetched workload state in ` +
        `${context.serviceCode}/${context.templateId}`,
      "UNSUPPORTED_COMPONENT",
      { componentId: "windowsWorkloads" }
    );
  }
  return context.windows;
}

/**
 * The prefetched dedicated-host job output. A dedicated-host card without it
 * must refuse: pricing an absent layout would report a host line at zero.
 */
function requireDedicated(context: InputContext, component: Component): DedicatedHostPrefetch {
  requireWindows(context);
  const dedicated = context.windows?.dedicated;
  if (!dedicated) {
    throw new EngineError(
      `"${component.subType}" needs the WSPCDedicatedHost recommendation job ` +
        `(analysis/bundle.js 740000/748190); without its layout the engine ` +
        `refuses to price the dedicated-host rows at zero`,
      "UNSUPPORTED_COMPONENT",
      { componentId: component.id, subType: component.subType }
    );
  }
  return dedicated;
}

/** The machine card a suffixed component belongs to (`<base>_<cardId>`). */
function windowsMachine(context: InputContext, componentId: string): WindowsMachine | undefined {
  const windows = context.windows;
  if (!windows) return undefined;
  const index = componentId.lastIndexOf("_");
  if (index < 0) return undefined;
  return windows.machines.get(componentId.slice(index + 1));
}

function requireWindowsMachine(
  context: InputContext,
  component: Component,
  label: string
): WindowsMachine {
  requireWindows(context);
  const machine = windowsMachine(context, component.id);
  if (!machine) {
    throw new EngineError(
      `windowsWorkloads machine "${component.id}" (${label}) has no resolved machine ` +
        `in ${context.serviceCode}/${context.templateId}`,
      "MISSING_INPUT",
      { componentId: component.id }
    );
  }
  return machine;
}

function sequenceOf(componentId: string, context: InputContext): number {
  const windows = context.windows;
  const index = componentId.lastIndexOf("_");
  const cardId = index < 0 ? "" : componentId.slice(index + 1);
  const position = windows?.machineIds.indexOf(cardId) ?? -1;
  return position >= 0 ? position + 1 : 1;
}

interface DropdownChoice {
  id: string;
  label: string;
  options: Array<{ id: string; label: string }>;
}

/** The live default/override pick for the machine's OS, SQL edition or vCPUs. */
function workloadDropdownSelection(
  context: InputContext,
  component: Component,
  machine: WindowsMachine,
  label: string
): DropdownChoice {
  if (component.id.startsWith("machineSpecificationOperatingSystem")) {
    const options = flattenDropdownOptions(component);
    const override = overrideValue(context.overrides, component.id);
    const id = typeof override === "string" && override !== "" ? override : machine.operatingSystem;
    return { id, label: labelOf(options, id, label), options };
  }
  if (component.id.startsWith("machineSpecificationSQLServerVersion")) {
    const options = flattenDropdownOptions(component);
    const override = overrideValue(context.overrides, component.id);
    const id =
      typeof override === "string" && override !== ""
        ? override
        : machine.sqlServerVersion;
    return { id, label: labelOf(options, id, label), options };
  }
  if (component.id.startsWith("optimizeCpus")) {
    const navigator = context.windows?.navigator.get(machine.instance.instanceType);
    const offered = instanceOptions(machine, navigator);
    return {
      id: String(machine.optimizeCpus),
      label: String(machine.optimizeCpus),
      options: offered.map((value) => ({ id: String(value), label: String(value) })),
    };
  }
  return { id: "", label: "", options: [] };
}

function instanceOptions(
  machine: WindowsMachine,
  navigator: { cores: number[]; threads: number[] } | undefined
): number[] {
  const values = new Set<number>();
  const vcpu = Number.parseInt(machine.instance.attributes["aws:ec2:vcpu"] ?? "", 10);
  if (Number.isFinite(vcpu)) values.add(vcpu);
  for (const thread of navigator?.threads ?? []) {
    for (const core of navigator?.cores ?? []) {
      const product = Number(thread) * Number(core);
      if (Number.isFinite(product)) values.add(product);
    }
  }
  return [...values].sort((left, right) => left - right);
}

function flattenDropdownOptions(
  component: Component
): Array<{ id: string; label: string }> {
  const options = Array.isArray(component["options"])
    ? (component["options"] as Array<Record<string, unknown>>)
    : [];
  const flat: Array<{ id: string; label: string }> = [];
  for (const option of options) {
    if (Array.isArray(option["options"])) {
      for (const nested of option["options"] as Array<Record<string, unknown>>) {
        const id = optionId(nested);
        if (id) flat.push({ id, label: optionLabel(nested) });
      }
      continue;
    }
    const id = optionId(option);
    if (id) flat.push({ id, label: optionLabel(option) });
  }
  return flat;
}

function labelOf(
  options: Array<{ id: string; label: string }>,
  id: string,
  fallback: string
): string {
  return options.find((option) => option.id === id)?.label ?? (id === "" ? fallback : id);
}

/**
 * The live storage repeater entries (`Fi.convertToSaveFormat`, bundle 678754).
 *
 * The revision's input fields are text inputs, so the volume size and the
 * provisioned IOPS/throughput are saved as strings; a field the editor does not
 * show (gp3 with no provisioned IOPS, or a type with no throughput control) is
 * `undefined` in state and JSON drops it, which is the empty `{}` live's
 * reference payload carries for `provisionedIops`/`volumeThroughput`.
 */
function storageEntries(volumes: WindowsVolume[]): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  for (const volume of volumes) {
    const offersIops =
      volume.volumeType === STORAGE_TYPE.generalPurposeGp3 ||
      volume.volumeType === STORAGE_TYPE.provisionedIops ||
      volume.volumeType === STORAGE_TYPE.provisionedIopsIo2;
    const offersThroughput = volume.volumeType === STORAGE_TYPE.generalPurposeGp3;
    entries[volume.id] = {
      volumeType: { value: volume.volumeType },
      provisionedIops:
        offersIops && volume.provisionedIops > 0 ? { value: String(volume.provisionedIops) } : {},
      volumeSize: { value: String(volume.volumeSize) },
      volumeThroughput:
        offersThroughput && volume.volumeThroughput > 0
          ? { value: String(volume.volumeThroughput) }
          : {},
    };
  }
  return entries;
}

function storageVolumeSummary(volume: WindowsVolume): string {
  if (
    volume.volumeType === "Provisioned IOPS" ||
    volume.volumeType === "Provisioned IOPS (io2)"
  ) {
    return `${volume.volumeType} with ${volume.provisionedIops} provisioned iops and ${volume.volumeSize} GB`;
  }
  return `${volume.volumeType} with ${volume.volumeSize} GB`;
}
