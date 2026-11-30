import { EngineError, InputValidationError, MissingInputError } from "./errors.ts";
import {
  convertSize,
  convertFrequency,
  convertRateTime,
  convertThroughput,
  convertDuration,
  roundConverted,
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
import { CURRENCY } from "../endpoints.ts";
import type { CalculationComponentValue } from "../contract.ts";
import type { EngineValue } from "./expression.ts";

export interface InputComponentResult {
  value: EngineValue;
  saved?: CalculationComponentValue;
  configSummary?: string;
  /** Additional values other components reference (IPM calculation ids). */
  extraValues?: Record<string, number | string>;
  /** False when the input carries no value (left empty), so nothing is saved. */
  present: boolean;
}

interface Option {
  id: string;
  label: string;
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
      return {
        value: numeric,
        present,
        ...(present ? { saved: { value: numeric } } : {}),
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
      const declared = component["defaultDropDownItem"];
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

      const defaultId = defaultOption
        ? `${String(defaultOption["size"] ?? outputSize)}|${String(
            defaultOption["frequency"] ?? "NA"
          )}`
        : `${sizeOptions[0]?.id ?? outputSize}|${frequencyOptions[0]?.id ?? "NA"}`;
      // The live wire format is always `<size>|<frequency>`. A bare size
      // override keeps the component's default frequency.
      const requestedId = override.unit ?? defaultId;
      const [requestedSize = outputSize, requestedFrequency] = requestedId.split("|");
      const defaultFrequency = defaultId.split("|")[1] ?? "NA";
      const sizeUnit = requestedSize;
      const frequencyUnit = requestedId.includes("|")
        ? (requestedFrequency ?? defaultFrequency)
        : defaultFrequency;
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
      const selectedId = override.unit ?? String(component["defaultDuration"] ?? outputUnit);
      const option = options.find((entry) => entry.id === selectedId);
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
      const attributeId = `${model}:${term}:${payment}`;
      const value = { attributeId, model, term, payment, initialState: [model, term, payment] };
      const modelLabel = chosen[0]?.options.find((entry) => String(entry["value"]) === model)?.["label"];
      return {
        value,
        present: true,
        saved: { value: { model, term, upfrontPayment: payment } },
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
