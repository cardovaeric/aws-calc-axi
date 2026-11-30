import { Decimal } from "decimal.js";
import {
  templateComponents,
  type Card,
  type Component,
  type ServiceDefinition,
  type Template,
} from "../data/definitions.ts";
import type { PriceResolver } from "../data/pricing.ts";
import type { ColumnFormPricingData } from "../data/column-form.ts";
import type { CalculationComponents } from "../contract.ts";
import { toCents } from "../contract.ts";
import { evaluateDisplayIf, type EngineValue, type ExprContext, type Operand } from "./expression.ts";
import { evaluateInput } from "./inputs.ts";
import { evaluateMaths, applyMathsDecimals, resolveOperandValue } from "./maths.ts";
import {
  exemptZeroSubstitution,
  isVariantPriceLine,
  magicPrice,
  MissingMeterPriceError,
  resolveTiers,
  singlePricePoint,
  tieredCost,
  zeroSubstitution,
  type PricingContext,
  type Tier,
} from "./pricing-engine.ts";
import type { ZeroSubstitution } from "./zero-substitutions.ts";
import { EngineError, UnsupportedComponentError } from "./errors.ts";
import { componentLabel, type EvaluatedTemplate, type Subtotal } from "./types.ts";
import {
  advancePricingFromState,
  ec2Tenancy,
  strategyPathValue,
  type Ec2StrategyState,
} from "./ec2.ts";
import type { Ec2Prefetch } from "./ec2-loader.ts";
import type { WindowsPrefetch } from "./windows-loader.ts";
import {
  asNumber,
  groupStorageVolumes,
  instanceRateCosts,
  instanceUpfrontCosts,
  sqlLicenseCores,
  storageMath,
  type StorageLimits,
  type StoragePriceSet,
  type WindowsMachine,
  type WindowsStrategy,
} from "./windows-workloads.ts";

export interface TemplateContext {
  definition: ServiceDefinition;
  template: Template;
  regionCode: string;
  regionName: string;
  prices: PriceResolver;
  overrides: Record<string, unknown>;
  /** Region code -> display name, including the calculator's virtual keys. */
  regionNameByCode: Map<string, string>;
  /** Region display name -> code. */
  regionCodeByName: Map<string, string>;
  /** Prefetched PLC_2.0 data for the template's columnFormIPM components. */
  columnForms: Map<string, ColumnFormPricingData>;
  /** Prefetched EC2 instance index for the template's ec2PriceFetcher. */
  ec2?: Ec2Prefetch | undefined;
  /** Prefetched windowsWorkloads state (tenancy, machines, price sets). */
  windows?: WindowsPrefetch | undefined;
}

interface Runtime {
  values: Map<string, unknown>;
  saved: CalculationComponents;
  summary: string[];
  subtotals: Subtotal[];
  tiers: Map<string, Tier[]>;
  cards: string[];
  hasUpfront: boolean;
  /** Meters priced at 0 by a live-matching fallback, in evaluation order. */
  zeroSubstitutions: ZeroSubstitution[];
  /**
   * Concatenate components whose composed string dropped an operand that is
   * absent from state (a dropdown hidden on the current tier). The composed
   * name is then incomplete by design, which matters when a price looks it up.
   */
  incompleteComposes: Set<string>;
}

function exprContext(runtime: Runtime, prices: PriceResolver): ExprContext {
  return {
    get: (id) => runtime.values.get(id) as never,
    hasMeteredUnit: (mappingDefinitionName, meteredUnit) =>
      prices.has(mappingDefinitionName, meteredUnit),
  };
}

/**
 * Evaluate a template into concrete values, the wire `calculationComponents`,
 * the config summary, and the cost subtotals.
 *
 * Ordering mirrors the web app: per card, inputs (and pricing lookups) first,
 * then maths. Components hidden by `displayIf` contribute nothing and are set
 * to zero so later maths can reference them safely.
 */
export function evaluateTemplate(context: TemplateContext): EvaluatedTemplate {
  const { definition, template, regionCode, regionName, prices } = context;
  const runtime: Runtime = {
    values: new Map(),
    saved: {},
    summary: [],
    subtotals: [],
    tiers: new Map(),
    cards: [],
    hasUpfront: false,
    incompleteComposes: new Set(),
    zeroSubstitutions: [],
  };

  const pricingContext: PricingContext = {
    regionCode,
    regionName,
    prices,
    get: (id) => runtime.values.get(id),
    serviceCode: definition.serviceCode,
    templateId: template.id,
    components: templateComponents(template).cards.flatMap(({ inputs, maths }) => [
      ...inputs,
      ...maths,
    ]),
    incompleteValues: runtime.incompleteComposes,
    onZero: (substitution) => runtime.zeroSubstitutions.push(substitution),
  };

  for (const { card, inputs, maths } of templateComponents(template).cards) {
    const cardVisible = evaluateDisplayIf(card.displayIf, exprContext(runtime, prices));
    if (cardVisible) runtime.cards.push(card.title ?? template.id);

    // Live rehydrates every input (including the values a column form exports)
    // before it evaluates any `displayIf`, so an input gated on an export such
    // as MediaLive's "Active hours (On Demand)" is visible even when the form
    // is declared later in the card. Pre-evaluate inputs in dependency order
    // (everything that does not read a form export, then the form's dependents)
    // and apply their saved values and summaries in definition order below.
    const precomputed = cardVisible
      ? precomputeInputs(inputs, runtime, card, context, pricingContext)
      : new Map<string, ReturnType<typeof evaluateInput>>();

    for (const component of [...inputs, ...maths]) {
      if (!cardVisible) {
        setHidden(runtime, component);
        continue;
      }
      const reused = precomputed.get(component.id);
      if (reused) {
        applyInputResult(runtime, component, reused);
        continue;
      }
      if (!evaluateDisplayIf(component["displayIf"], exprContext(runtime, prices))) {
        setHidden(runtime, component);
        continue;
      }
      evaluateComponent(runtime, component, card, context, pricingContext);
    }
  }

  const monthly = sumSubtotals(runtime.subtotals, "Monthly");
  const upfront = sumSubtotals(runtime.subtotals, "Upfront");

  return {
    calculationComponents: runtime.saved,
    configSummary: runtime.summary.filter((part) => part !== "").join(", "),
    serviceCost: runtime.hasUpfront
      ? { monthly: toCents(monthly), upfront: toCents(upfront) }
      : { monthly: toCents(monthly) },
    subtotals: runtime.subtotals,
    values: runtime.values,
    hasUpfront: runtime.hasUpfront,
    cards: runtime.cards,
    zeroSubstitutions: runtime.zeroSubstitutions,
  };
}

function sumSubtotals(subtotals: Subtotal[], costType: string): number {
  return subtotals
    .filter((subtotal) => subtotal.costType === costType)
    .reduce((total, subtotal) => new Decimal(total).add(subtotal.value).toNumber(), 0);
}

const DISPLAY_ONLY_SUBTYPES = new Set([
  "bodyText",
  "headerText",
  "alert",
  "condition",
  "conversionDisplay",
]);

/** Escape a literal string for `new RegExp`, like the live bundle's helper. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Inputs that produce a value; display-only subtypes are evaluated in place. */
function isRealInput(component: Component): boolean {
  return (
    component.type === "input" &&
    !DISPLAY_ONLY_SUBTYPES.has(component.subType ?? "") &&
    component.subType !== "columnFormIPM"
  );
}

function isColumnForm(component: Component): boolean {
  return component.type === "input" && component.subType === "columnFormIPM";
}

function referencedIds(expr: unknown, into: Set<string>): void {
  if (!expr || typeof expr !== "object") return;
  if (Array.isArray(expr)) {
    for (const item of expr) referencedIds(item, into);
    return;
  }
  const record = expr as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (key === "checkboxChecked" || key === "checkboxNotChecked") {
      if (typeof value === "string") into.add(value);
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") {
          const operand = item as Record<string, unknown>;
          if (typeof operand["id"] === "string" && operand["type"] === "component") {
            into.add(operand["id"]);
          }
          if (typeof operand["variableId"] === "string") {
            into.add(operand["variableId"]);
          }
        }
        referencedIds(item, into);
      }
      continue;
    }
    referencedIds(value, into);
  }
}

/** Values a column form exports under another component id. */
function columnFormExportIds(inputs: Component[]): Set<string> {
  const ids = new Set<string>();
  for (const component of inputs) {
    if (!isColumnForm(component)) continue;
    const rows = Array.isArray(component["row"]) ? (component["row"] as Array<Record<string, unknown>>) : [];
    for (const row of rows) {
      if (typeof row["exportValueAs"] === "string") ids.add(row["exportValueAs"] as string);
    }
    const calculationId = component["calculationId"];
    if (calculationId && typeof calculationId === "object") {
      for (const value of Object.values(calculationId)) {
        if (typeof value === "string") ids.add(value);
      }
    }
  }
  return ids;
}

function readsColumnFormExport(component: Component, exports: Set<string>): boolean {
  if (exports.size === 0) return false;
  const ids = new Set<string>();
  referencedIds(component["displayIf"], ids);
  return [...ids].some((id) => exports.has(id));
}

/**
 * Evaluate a card's inputs in live dependency order without committing their
 * saved values or summaries. Live has every input value in state before it
 * evaluates `displayIf`, including the values a column form exports, so an
 * input gated on `formExport === "On Demand"` must not be hidden merely because
 * the form is declared after it.
 */
function precomputeInputs(
  inputs: Component[],
  runtime: Runtime,
  card: Card,
  context: TemplateContext,
  pricingContext: PricingContext
): Map<string, ReturnType<typeof evaluateInput>> {
  const exports = columnFormExportIds(inputs);
  const precomputed = new Map<string, ReturnType<typeof evaluateInput>>();
  const ordered = [
    ...inputs.filter((component) => !readsColumnFormExport(component, exports)),
    ...inputs.filter((component) => readsColumnFormExport(component, exports)),
  ];
  for (const component of ordered) {
    if (!isRealInput(component) && !isColumnForm(component)) continue;
    if (!evaluateDisplayIf(component["displayIf"], exprContext(runtime, pricingContext.prices))) {
      continue;
    }
    const result = evaluateInput(component, {
      serviceCode: context.definition.serviceCode,
      templateId: context.template.id,
      overrides: context.overrides,
      regionName: context.regionName,
      regionCode: context.regionCode,
      prices: context.prices,
      regionNameByCode: context.regionNameByCode,
      regionCodeByName: context.regionCodeByName,
      columnForms: context.columnForms,
      ...(context.ec2 ? { ec2: context.ec2 } : {}),
      ...(context.windows ? { windows: context.windows } : {}),
      get: (id) => runtime.values.get(id) as EngineValue,
    });
    precomputed.set(component.id, result);
    runtime.values.set(component.id, result.value);
    for (const [id, value] of Object.entries(result.extraValues ?? {})) {
      runtime.values.set(id, value);
    }
  }
  return precomputed;
}

function applyInputResult(
  runtime: Runtime,
  component: Component,
  result: ReturnType<typeof evaluateInput>
): void {
  runtime.values.set(component.id, result.value);
  for (const [id, value] of Object.entries(result.extraValues ?? {})) {
    runtime.values.set(id, value);
  }
  if (result.saved) runtime.saved[component.id] = result.saved;
  for (const [id, saved] of Object.entries(result.extraSaved ?? {})) {
    runtime.saved[id] = saved;
  }
  if (result.configSummary) runtime.summary.push(result.configSummary);
}

/**
 * A component hidden by `displayIf` is absent from the live state, not zero:
 * a later maths component whose required operand is missing is suppressed
 * instead of computing with 0. Hidden maths and variables are explicitly set to
 * 0, which is what the live calculator loop does for them.
 */
function setHidden(runtime: Runtime, component: Component): void {
  if (component.type === "maths" || component.type === "variable") {
    runtime.values.set(component.id, 0);
  } else {
    runtime.values.delete(component.id);
  }
}

function evaluateComponent(
  runtime: Runtime,
  component: Component,
  card: Card,
  context: TemplateContext,
  pricingContext: PricingContext
): void {
  const { definition, template } = context;
  const subType = component.subType ?? "unknown";
  const type =
    component.type ??
    (DISPLAY_ONLY_SUBTYPES.has(subType) ? "display" : "unknown");
  component = { ...component, type };

  // The live `ec2PriceDisplay` declares its own type, not `display`.
  if (component.type === "ec2PriceDisplay") {
    evaluatePathPriceDisplay(runtime, component);
    return;
  }

  if (component.type === "display" || component.type === "maths" || component.type === "variable") {
    if (component.subType === "priceDisplay") {
      evaluatePriceDisplay(runtime, component);
      return;
    }
    if (component.subType === "ec2PriceDisplay") {
      evaluatePathPriceDisplay(runtime, component);
      return;
    }
    if (evaluateWindowsDisplay(runtime, component, context)) return;
    if (DISPLAY_ONLY_SUBTYPES.has(component.subType ?? "")) {
      runtime.values.set(component.id, 0);
      return;
    }
  }

  if (component.type === "maths" || component.type === "variable") {
    evaluateMathsComponent(runtime, component, context);
    return;
  }

  if (component.type === "input") {
    const result = evaluateInput(component, {
      serviceCode: definition.serviceCode,
      templateId: template.id,
      overrides: context.overrides,
      regionName: context.regionName,
      regionCode: context.regionCode,
      prices: context.prices,
      regionNameByCode: context.regionNameByCode,
      regionCodeByName: context.regionCodeByName,
      columnForms: context.columnForms,
      ...(context.ec2 ? { ec2: context.ec2 } : {}),
      ...(context.windows ? { windows: context.windows } : {}),
      get: (id) => runtime.values.get(id) as EngineValue,
    });
    runtime.values.set(component.id, result.value);
    for (const [id, value] of Object.entries(result.extraValues ?? {})) {
      runtime.values.set(id, value);
    }
    if (result.saved) runtime.saved[component.id] = result.saved;
    for (const [id, saved] of Object.entries(result.extraSaved ?? {})) {
      runtime.saved[id] = saved;
    }
    if (result.configSummary) runtime.summary.push(result.configSummary);
    return;
  }

  if (component.type === "pricing") {
    if (component.subType === "ec2PriceFetcher") {
      // The fetcher is a data component: its value is the instance index the
      // input components read. It contributes no subtotal (live renders a
      // spinner and writes the price data into the estimate store).
      if (!context.ec2 || context.ec2.fetcherId !== component.id) {
        throw new EngineError(
          `ec2PriceFetcher "${component.id}" has no prefetched instance index in ` +
            `${definition.serviceCode}/${template.id}`,
          "UNSUPPORTED_COMPONENT",
          { componentId: component.id }
        );
      }
      runtime.values.set(component.id, context.ec2.data);
      return;
    }
    evaluatePricingComponent(runtime, component, pricingContext);
    return;
  }

  throw new UnsupportedComponentError({
    serviceCode: definition.serviceCode,
    templateId: template.id,
    cardTitle: card.title,
    componentId: component.id,
    kind: component.type,
    subType: component.subType ?? "unknown",
  });
}

function evaluatePriceDisplay(runtime: Runtime, component: Component): void {
  const refer = component["subTotalRefer"];
  if (typeof refer !== "string" || refer === "") {
    runtime.values.set(component.id, 0);
    return;
  }
  const raw = runtime.values.get(refer);
  const value = Number(raw);
  const costType = String(component["costType"] ?? "Monthly");
  if (costType === "Upfront") runtime.hasUpfront = true;
  runtime.subtotals.push({
    componentId: component.id,
    label: componentLabel(component),
    costType,
    value: Number.isFinite(value) ? value : 0,
  });
  runtime.values.set(component.id, value);
}

/**
 * `ec2PriceDisplay`: like `priceDisplay`, but it reads `value[path]` out of a
 * refer that holds an object (the pricing-strategy result). Live `ye` in
 * `analysis/bundle.js` offset 2081700.
 */
function evaluatePathPriceDisplay(runtime: Runtime, component: Component): void {
  const refer = component["refer"];
  const raw = typeof refer === "string" ? runtime.values.get(refer) : undefined;
  const value = strategyPathValue(raw, component["path"]);
  const costType = String(component["costType"] ?? "Monthly");
  if (costType === "Upfront") runtime.hasUpfront = true;
  runtime.subtotals.push({
    componentId: component.id,
    label: componentLabel(component),
    costType,
    value,
  });
  runtime.values.set(component.id, value);
}

function missingMeter(
  meter: string,
  mapping: string,
  component: Component,
  context: PricingContext
): MissingMeterPriceError {
  return new MissingMeterPriceError(meter, context.regionName, mapping, {
    componentId: component.id,
    serviceCode: context.serviceCode,
    ...(context.templateId === undefined ? {} : { templateId: context.templateId }),
  });
}

function evaluatePricingComponent(
  runtime: Runtime,
  component: Component,
  pricingContext: PricingContext
): void {
  const subType = component.subType ?? "unknown";
  switch (subType) {
    case "singlePricePoint": {
      const price = singlePricePoint(component, pricingContext);
      runtime.values.set(component.id, price);
      return;
    }
    case "tieredPricing": {
      const tiers = resolveTiers(component, pricingContext);
      runtime.tiers.set(component.id, tiers);
      runtime.values.set(component.id, tiers);
      return;
    }
    case "replace": {
      const originalId = String(component["originalId"] ?? "");
      const originalValue = originalId ? runtime.values.get(originalId) : undefined;
      if (originalValue === undefined || originalValue === null) {
        throw new EngineError(
          `replace "${component.id}" needs component "${originalId}"`,
          "MISSING_INPUT",
          { componentId: component.id, referencedId: originalId }
        );
      }
      // The live engine applies every replacement as a global regex
      // substitution and keeps the original string when nothing matches.
      const replacements =
        (component["replacements"] as Array<Record<string, unknown>> | undefined) ?? [];
      const replaced = replacements.reduce((value, entry) => {
        const original = String(entry["originalString"] ?? "");
        const replacement = String(entry["replaceString"] ?? "");
        if (original === "") return value;
        return value.replace(new RegExp(escapeRegExp(original), "g"), replacement);
      }, String(originalValue));
      runtime.values.set(component.id, replaced);
      // A replacement over an incomplete composed name stays incomplete: the
      // name it was meant to rewrite never matched.
      if (runtime.incompleteComposes.has(originalId)) runtime.incompleteComposes.add(component.id);
      return;
    }
    case "concatenate": {
      // Live's concatenate component pushes each constant and each string
      // operand that exists and joins with an empty separator; an operand that
      // is absent from state (a dropdown hidden on the current tier) is simply
      // skipped. Throwing here made MediaConvert's Basic tier fail on the
      // hidden Professional add-on meters.
      const operands = (component["operands"] as Array<Record<string, unknown>> | undefined) ?? [];
      const parts: string[] = [];
      let incomplete = false;
      for (const operand of operands) {
        if (operand["constant"] !== undefined && operand["constant"] !== null) {
          parts.push(String(operand["constant"]));
          continue;
        }
        const id = String(operand["variableId"] ?? "");
        const value = runtime.values.get(id);
        if (value === undefined || value === null) {
          incomplete = true;
          continue;
        }
        if (typeof value !== "object") {
          if (runtime.incompleteComposes.has(id)) incomplete = true;
          parts.push(String(value));
          continue;
        }
        incomplete = true;
      }
      runtime.values.set(component.id, parts.join(""));
      if (incomplete) runtime.incompleteComposes.add(component.id);
      return;
    }
    case "pricingComboV2": {
      const refers = (component["refers"] as Array<Record<string, unknown>> | undefined) ?? [];
      const first = refers[0];
      const variableId = first ? String(first["variableId"] ?? "") : "";
      const label = variableId ? runtime.values.get(variableId) : undefined;
      if (typeof label !== "string" || label === "") {
        // Case 3: live reads the referenced label out of state and falls back
        // to 0 when it is absent (`y.hasOwnProperty(a) ? ... : 0`). A dropdown
        // hidden on the current tier (MediaConvert's Professional add-ons on
        // Basic) is deleted from state, so its price component is not
        // applicable and bills 0.
        runtime.values.set(component.id, 0);
        return;
      }
      const magic = magicPrice(label);
      if (magic !== undefined) {
        runtime.values.set(component.id, magic);
        return;
      }
      const mapping = String(component["mappingDefinitionName"] ?? "");
      const key = first && typeof first["key"] === "string" ? first["key"] : "price";
      const record = pricingContext.prices.record(mapping, label);
      if (!record) {
        // Live reads a composed meter name out of the regional map and falls
        // back to 0 when it is absent. Three cases have to be told apart:
        //
        // 1. the meter is present in the map (even at 0) - billed above;
        // 2. the meter is a real name the loaded region does not carry - a
        //    missing price, raised loudly instead of billed at 0;
        // 3. the name is not a real meter for this component: the composed name
        //    dropped an operand that is hidden on the current tier (MediaConvert
        //    Basic leaves " 4K Transcode minute"), or this line is one mapping
        //    variant of a line another map serves (Bedrock's first-party model
        //    price against a Marketplace model). Both are not applicable, so
        //    they stay 0 without an error, which is what live bills.
        if (pricingContext.prices.meters(mapping) === undefined) {
          throw missingMeter(label, mapping, component, pricingContext);
        }
        const exempt = exemptZeroSubstitution(label, mapping, component, pricingContext);
        const zero =
          exempt !== undefined
            ? exempt
            : isVariantPriceLine(component, pricingContext)
              ? zeroSubstitution("variant-mapping", label, mapping, component, pricingContext)
              : variableId !== "" && runtime.incompleteComposes.has(variableId)
                ? zeroSubstitution("hidden-operand", label, mapping, component, pricingContext)
                : undefined;
        if (zero !== undefined) {
          runtime.values.set(component.id, zero);
          return;
        }
        throw missingMeter(label, mapping, component, pricingContext);
      }
      const raw = (record as unknown as Record<string, unknown>)[key];
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new EngineError(
          `pricingComboV2 "${component.id}" price field "${key}" is "${String(raw)}"`,
          "BAD_PRICE",
          { componentId: component.id, label, key }
        );
      }
      runtime.values.set(component.id, value);
      return;
    }
    case "workloadStoragePricing": {
      evaluateWorkloadStoragePricing(runtime, component, pricingContext);
      return;
    }
    default:
      throw new UnsupportedComponentError({
        serviceCode: pricingContext.serviceCode,
        templateId: String(component["templateId"] ?? ""),
        componentId: component.id,
        kind: component.type,
        subType,
      });
  }
}

function evaluateMathsComponent(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): void {
  if (evaluateWindowsMaths(runtime, component, context)) return;
  const subType = component.subType ?? "basicMaths";
  const get = (id: string): unknown => runtime.values.get(id);

  if (subType === "variable" || component.type === "variable") {
    const refer = component["refer"];
    const referenced = Array.isArray(refer) ? refer[0] : refer;
    if (typeof referenced !== "string") {
      throw new EngineError(`variable "${component.id}" has no refer`, "BAD_DEFINITION", {
        componentId: component.id,
      });
    }
    const raw = get(referenced);
    // Incompleteness follows a value through every pure rename, so a price that
    // composes a meter from a variable of a hidden operand is still recognised
    // as not applicable rather than as a missing meter.
    if (runtime.incompleteComposes.has(referenced)) runtime.incompleteComposes.add(component.id);
    // `ec2Variable` adds a `path`: the refer holds an object (the strategy
    // result) and the variable is one numeric field of it.
    const path = component["path"];
    if (typeof path === "string" && path !== "") {
      runtime.values.set(component.id, strategyPathValue(raw, path));
      return;
    }
    runtime.values.set(component.id, raw);
    return;
  }

  if (subType === "ec2AdvPricingStrategyMath") {
    evaluateEc2AdvanceMaths(runtime, component, context);
    return;
  }

  if (subType === "tieredPricingMath") {
    const inputRefer = String(component["inputRefer"] ?? "");
    const tieredPricingRefer = String(component["tieredPricingRefer"] ?? "");
    const tiers = runtime.tiers.get(tieredPricingRefer);
    if (!tiers) {
      throw new EngineError(
        `tieredPricingMath "${component.id}" references missing pricing ` +
          `"${tieredPricingRefer}"`,
        "BAD_DEFINITION",
        { componentId: component.id, referencedId: tieredPricingRefer }
      );
    }
    const inputRaw = get(inputRefer);
    const inputValue = Number(inputRaw);
    if (!Number.isFinite(inputValue)) {
      runtime.values.set(component.id, 0);
      return;
    }
    const value = tieredCost(tiers, inputValue);
    runtime.values.set(component.id, applyMathsDecimals(component, value));
    return;
  }

  const operands = (component["operands"] as Operand[] | undefined) ?? [];
  if (operands.length === 0) {
    runtime.values.set(component.id, 0);
    return;
  }

  if (subType === "snapShotMaths") {
    // Live formula (analysis/bundle.js `snapShotMaths`): the first snapshot
    // stores the full volume, every later snapshot stores the changed amount,
    // and partial-month storage is billed at 50% of a full month.
    const byName = new Map<string, unknown>();
    for (const operand of operands) {
      const name =
        typeof operand["operand"] === "string" ? operand["operand"] : operand.variableId;
      if (!name) continue;
      byName.set(name, resolveOperandValue(operand, (id) => get(id) as never).value);
    }
    const storage = Number(byName.get("ebsStorage"));
    const changed = Number(byName.get("amountSnapShotChanged"));
    const frequency = Number(byName.get("snapShotFrequency"));
    const price = Number(byName.get("snapShotPricing"));
    if (
      ![storage, changed, frequency, price].every(Number.isFinite) ||
      storage === 0 ||
      changed === 0 ||
      frequency === 0
    ) {
      runtime.values.set(component.id, 0);
      return;
    }
    const initial = new Decimal(storage).mul(price);
    const eachSnapshot = new Decimal(changed).mul(price);
    const partialMonth = eachSnapshot.div(2);
    const incremental = partialMonth.mul(frequency);
    runtime.values.set(component.id, initial.add(incremental).toNumber());
    return;
  }

  if (
    subType === "basicMaths" ||
    subType === "maxMin" ||
    subType === "rounding"
  ) {
    const result = evaluateMaths(component, operands, (id) => get(id) as never);
    runtime.values.set(component.id, result.computed ? result.value : 0);
    return;
  }

  throw new UnsupportedComponentError({
    serviceCode: context.definition.serviceCode,
    templateId: context.template.id,
    componentId: component.id,
    kind: component.type,
    subType,
  });
}

/**
 * `ec2AdvPricingStrategyMath`: the live component dispatches on the strategy
 * the user holds and returns the five cost fields its sibling `ec2PriceDisplay`
 * rows read. The state comes from the strategy input (`operands[0]`), the
 * tenancy from `operands[1]`.
 */
function evaluateEc2AdvanceMaths(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): void {
  const operands = (component["operands"] as Operand[] | undefined) ?? [];
  const strategyId = String(operands[0]?.["variableId"] ?? "");
  const tenancyId = String(operands[1]?.["variableId"] ?? "");
  const state = runtime.values.get(strategyId);
  if (typeof state !== "object" || state === null) {
    throw new EngineError(
      `ec2AdvPricingStrategyMath "${component.id}" needs the strategy state of "${strategyId}" ` +
        `(${context.definition.serviceCode}/${context.template.id})`,
      "MISSING_INPUT",
      { componentId: component.id, referencedId: strategyId }
    );
  }
  const tenancy = ec2Tenancy(runtime.values.get(tenancyId));
  const values = advancePricingFromState(state as Ec2StrategyState, tenancy);
  runtime.values.set(component.id, values);
}

/* ------------------------------------------------------------------------- *
 * windowsWorkloads components
 * ------------------------------------------------------------------------- */

function windowsRuntime(context: TemplateContext): WindowsPrefetch {
  if (!context.windows) {
    throw new EngineError(
      `windowsWorkloads component needs the prefetched workload state in ` +
        `${context.definition.serviceCode}/${context.template.id}`,
      "UNSUPPORTED_COMPONENT",
      { componentId: "windowsWorkloads" }
    );
  }
  return context.windows;
}

function windowsMachineFor(
  context: TemplateContext,
  componentId: string
): WindowsMachine {
  const windows = windowsRuntime(context);
  const index = componentId.lastIndexOf("_");
  const machine = index < 0 ? undefined : windows.machines.get(componentId.slice(index + 1));
  if (!machine) {
    throw new EngineError(
      `windowsWorkloads machine "${componentId}" has no resolved machine`,
      "MISSING_INPUT",
      { componentId }
    );
  }
  return machine;
}

/** The pricing strategy the maths components read (live `attributeId`). */
function windowsStrategy(runtime: Runtime): WindowsStrategy {
  const state = runtime.values.get("pricingStrategy");
  const record =
    typeof state === "object" && state !== null ? (state as Record<string, unknown>) : {};
  const attributeId = String(record["attributeId"] ?? "");
  const [model = "", term = "", payment = ""] = attributeId.split(":");
  if (attributeId === "") {
    throw new EngineError(
      `windowsWorkloads needs the pricingStrategy value before the instance maths`,
      "MISSING_INPUT",
      { componentId: "pricingStrategy" }
    );
  }
  return { attributeId, model, term, payment };
}

/**
 * `workloadStoragePricing` (live `Ro`/`No`, bundle 703800): every storage type
 * is one metered unit of the `ebs` mapping, written as its own component id.
 */
function evaluateWorkloadStoragePricing(
  runtime: Runtime,
  component: Component,
  pricingContext: PricingContext
): void {
  const storageTypes =
    typeof component["storageTypes"] === "object" && component["storageTypes"] !== null
      ? (component["storageTypes"] as Record<string, unknown>)
      : {};
  const prices: Record<string, number> = {};
  for (const [storageType, meter] of Object.entries(storageTypes)) {
    if (typeof meter !== "string" || meter === "") continue;
    const price = pricingContext.prices.requirePrice("ebs", meter);
    prices[storageType] = price;
    runtime.values.set(storageType, price);
  }
  runtime.values.set(component.id, prices);
}

/** Storage price set the maths reads: one runtime value per storage type. */
function storagePrices(component: Component, runtime: Runtime): StoragePriceSet {
  const types = Array.isArray(component["storageTypes"])
    ? (component["storageTypes"] as unknown[])
    : [];
  const prices: StoragePriceSet = {};
  for (const type of types) {
    if (typeof type !== "string") continue;
    const raw = runtime.values.get(type);
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      throw new EngineError(
        `workloadStorageMath "${component.id}" has no price for storage type "${type}"`,
        "MISSING_PRICE",
        { componentId: component.id, storageType: type }
      );
    }
    prices[type] = value;
  }
  return prices;
}

function storageLimits(component: Component): StorageLimits {
  const limits = component["storageParametersLimit"];
  return typeof limits === "object" && limits !== null
    ? (limits as StorageLimits)
    : {};
}

function strategyModelKey(strategy: WindowsStrategy): string {
  return strategy.attributeId.split(":")[0] ?? "";
}

function record0(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * `workloadInstanceMath` (module 561, bundle 2422380). One entry per dynamic
 * card, the EC2 rate/upfront costs, and the five model subtotals plus the
 * upfront subtotal the sibling `priceDisplay` rows read.
 */
function evaluateWorkloadInstanceMath(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): void {
  const windows = windowsRuntime(context);
  const strategy = windowsStrategy(runtime);
  const decimals = typeof component["decimalPlaces"] === "number" ? component["decimalPlaces"] : 2;
  const value: Record<string, unknown> = {};
  let monthlyTotal = 0;
  let upfrontTotal = 0;
  for (const id of windows.machineIds) {
    const machine = windows.machines.get(id);
    if (!machine) continue;
    const rateCosts = instanceRateCosts(machine.instance, strategy, machine.quantity, decimals);
    const upfrontCosts = instanceUpfrontCosts(
      machine.instance,
      strategy,
      machine.quantity,
      decimals
    );
    if (!rateCosts || !upfrontCosts) {
      throw new EngineError(
        `no ${strategy.attributeId} rate for ${machine.instance.instanceType} ` +
          `(${machine.operatingSystemName}/${machine.preInstalledSw})`,
        "MISSING_PRICE",
        { componentId: component.id, instanceType: machine.instance.instanceType, plan: strategy.attributeId }
      );
    }
    monthlyTotal += rateCosts.totalMonthlyCost;
    upfrontTotal += upfrontCosts.totalUpfrontCost;
    value[id] = {
      instanceType: machine.instance,
      quantity: machine.quantity,
      sqlServer: machine.sqlServerVersion,
      vcpus: machine.optimizeCpus,
      windowsServer: machine.operatingSystem,
      rateCosts,
      upfrontCosts,
    };
  }

  const subTotalIds = record0(component["subTotalIds"]);
  const monthlyIds = record0(subTotalIds["monthly"]);
  const selected = strategyModelKey(strategy);
  for (const [key, id] of Object.entries(monthlyIds)) {
    if (typeof id !== "string") continue;
    runtime.values.set(id, key === selected ? monthlyTotal : 0);
  }
  const upfrontId = subTotalIds["upfront"];
  if (typeof upfrontId === "string") runtime.values.set(upfrontId, upfrontTotal);
  runtime.values.set(component.id, value);

  const saved = Object.fromEntries(
    Object.entries(value).map(([id, entry]) => {
      const record = entry as {
        instanceType: { attributes: Record<string, string> };
        quantity: number;
        sqlServer: string;
        vcpus: number;
        windowsServer: string;
      };
      return [
        id,
        {
          instanceType: record.instanceType.attributes["aws:ec2:instanceType"],
          quantity: record.quantity,
          sqlServer: record.sqlServer,
          vcpus: record.vcpus,
          windowsServer: record.windowsServer,
        },
      ];
    })
  );
  runtime.saved[component.id] = {
    value: saved,
  } as unknown as CalculationComponents[string];
}

/**
 * `workloadStorageMath` (module 562, bundle 2428800): per dynamic card and per
 * storage type, the EBS storage/IOPS/throughput cost, plus the storage subtotal
 * (`totalStorageCost`).
 */
function evaluateWorkloadStorageMath(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): void {
  const windows = windowsRuntime(context);
  const decimals = typeof component["decimalPlaces"] === "number" ? component["decimalPlaces"] : 2;
  const prices = storagePrices(component, runtime);
  const limits = storageLimits(component);
  const value: Record<string, unknown> = {};
  let monthlySubtotal = 0;
  for (const id of windows.machineIds) {
    const machine = windows.machines.get(id);
    if (!machine) continue;
    const grouped = groupStorageVolumes(machine.storage);
    const result = storageMath(grouped, machine.quantity, prices, limits, decimals);
    monthlySubtotal += result.monthlySubtotal;
    value[id] = result.storageMath;
  }
  const subTotalId = component["subTotalId"];
  if (typeof subTotalId === "string") runtime.values.set(subTotalId, monthlySubtotal);
  runtime.values.set(component.id, value);

  const saved: Record<string, unknown> = {};
  for (const [machineId, types] of Object.entries(value)) {
    const record = types as Record<string, Array<Record<string, unknown>>>;
    const perType: Record<string, unknown> = {};
    for (const [type, volumes] of Object.entries(record)) {
      perType[type] = volumes.map((volume) => ({
        iops: volume["iops"],
        throughput: volume["throughput"],
        volumeCount: volume["volumeCount"],
        volumeSize: volume["volumeSize"],
      }));
    }
    saved[machineId] = perType;
  }
  runtime.saved[component.id] = { value: saved } as unknown as CalculationComponents[string];
}

/**
 * `dedicatedHostsMath` (module 703, bundle 2845333): the dedicated-host totals
 * are the sum of the cost table rows. Live only fills that table from the
 * `WSPCDedicatedHost` recommendation job (`Aa`/`Ua`), which the bundle cannot
 * reproduce; without it this component has nothing to add up.
 */
function evaluateDedicatedHostsMath(runtime: Runtime, component: Component): void {
  const items = runtime.values.get("dhCostTableAllItems");
  if (!Array.isArray(items)) {
    throw new EngineError(
      "dedicatedHostsMath needs the dedicated-host cost table, which live fills " +
        "from the WSPCDedicatedHost recommendation job " +
        "(analysis/bundle.js 748190/764473). That job is server-side and cannot " +
        "be reproduced from the bundle; the dedicated-host path fails closed.",
      "UNSUPPORTED_COMPONENT",
      { componentId: component.id, missing: "dhCostTableAllItems" }
    );
  }
  let monthly = 0;
  let upfront = 0;
  for (const entry of items) {
    const row = record0(entry);
    monthly += asNumber(row["MonthlyCost"]);
    upfront += asNumber(row["UpfrontCost"]);
  }
  const rounded = {
    totalCostMonthly: Number(new Decimal(monthly).toFixed(2)),
    totalCostUpfront: Number(new Decimal(upfront).toFixed(2)),
  };
  runtime.values.set("totalMonthlyDedicatedHostsPrice", rounded.totalCostMonthly);
  runtime.values.set("totalUpfrontDedicatedHostsPrice", rounded.totalCostUpfront);
  runtime.values.set(component.id, rounded);
}

/** Dispatch for the windowsWorkloads maths subtypes; false when not ours. */
function evaluateWindowsMaths(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): boolean {
  switch (component.subType) {
    case "workloadInstanceMath":
      evaluateWorkloadInstanceMath(runtime, component, context);
      return true;
    case "workloadStorageMath":
      evaluateWorkloadStorageMath(runtime, component, context);
      return true;
    case "dedicatedHostsMath":
      evaluateDedicatedHostsMath(runtime, component);
      return true;
    default:
      return false;
  }
}

/** Live `Ne` sqlLicenseSummary (bundle 2065100): BYOL core counts. */
function sqlLicenseCoresFor(windows: WindowsPrefetch): {
  standard: number;
  enterprise: number;
  web: number;
} {
  const machines = windows.machineIds
    .map((id) => windows.machines.get(id))
    .filter((machine): machine is WindowsMachine => machine !== undefined)
    .map((machine) => {
      const optimized = Math.max(machine.optimizeCpus, 4);
      const cores = optimized !== machine.cpu ? optimized : machine.cpu;
      return {
        sqlServerVersion: machine.sqlServerVersion,
        cores,
        quantity: machine.quantity,
        passive: machine.passiveNodes,
      };
    });
  return sqlLicenseCores(machines);
}

/** Live `Fa` (bundle 770400): sum one licence type over the recommendation. */
function licenceCores(hostToLicensesMapping: unknown, type: string): number {
  const mapping = record0(hostToLicensesMapping);
  let total = 0;
  for (const entries of Object.values(mapping)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const row = record0(entry);
      if (row["licenseType"] === type) total += asNumber(row["licenseCount"]);
    }
  }
  return total;
}

/**
 * Display components. Each writes the value live's connected component derives
 * (no subtotal); `instanceRecommendation` additionally provides the instance
 * object the price fetcher and the maths read.
 */
function evaluateWindowsDisplay(
  runtime: Runtime,
  component: Component,
  context: TemplateContext
): boolean {
  switch (component.subType) {
    case "instanceRecommendation": {
      windowsRuntime(context);
      const machine = windowsMachineFor(context, component.id);
      runtime.values.set(component.id, machine.instance);
      return true;
    }
    case "instanceCostSummary": {
      const windows = windowsRuntime(context);
      const maths = record0(runtime.values.get("workloadInstanceMath"));
      const rows = windows.machineIds
        .filter((id) => maths[id] !== undefined)
        .map((id) => ({ machineId: id, ...record0(maths[id]) }));
      runtime.values.set(component.id, rows);
      return true;
    }
    case "storageCostSummary": {
      // Live's `storageCostSummary` renders the breakdown; its id is the
      // storage subtotal id (`totalStorageCost`), which `workloadStorageMath`
      // already wrote. Do not overwrite the number with rows.
      return true;
    }
    case "instanceCostSummaryTable": {
      runtime.values.set(component.id, instanceCostRows(context, runtime));
      return true;
    }
    case "storageCostSummaryTable": {
      runtime.values.set(component.id, storageCostRows(context, runtime));
      return true;
    }
    case "sqlLicenseSummary": {
      const windows = windowsRuntime(context);
      const cores = sqlLicenseCoresFor(windows);
      const value = {
        sqlServerStandard: cores.standard,
        sqlServerEnterprise: cores.enterprise,
        sqlServerWeb: cores.web,
      };
      runtime.values.set(component.id, value);
      runtime.saved[component.id] = { value } as unknown as CalculationComponents[string];
      return true;
    }
    case "sqlSummary":
    case "windowsSummary": {
      const recommendation = record0(runtime.values.get("dhRecommendationWorkflow"));
      const mapping = recommendation["hostToLicensesMapping"];
      const value =
        component.subType === "sqlSummary"
          ? {
              enterprise: licenceCores(mapping, "SQL SERVER ENTERPRISE"),
              standard: licenceCores(mapping, "SQL SERVER STANDARD"),
              web: licenceCores(mapping, "SQL SERVER WEB"),
            }
          : {
              standard: licenceCores(mapping, "WINDOWS SERVER STANDARD"),
              datacenter: licenceCores(mapping, "WINDOWS SERVER DATACENTER"),
            };
      runtime.values.set(component.id, value);
      return true;
    }
    default:
      return false;
  }
}

interface InstanceMathEntry {
  instanceType: { instanceType: string; attributes: Record<string, string> };
  quantity: number;
  rateCosts: Record<string, unknown>;
  upfrontCosts: Record<string, unknown>;
}

/** Live `We`/`Ke` (bundle 2073300): the cost-details instance table rows. */
function instanceCostRows(
  context: TemplateContext,
  runtime: Runtime
): Array<Record<string, unknown>> {
  const windows = windowsRuntime(context);
  const maths = record0(runtime.values.get("workloadInstanceMath"));
  const rows: Array<Record<string, unknown>> = [];
  windows.machineIds.forEach((id, index) => {
    const machine = windows.machines.get(id);
    if (!machine) return;
    const entry = record0(maths[id]) as unknown as InstanceMathEntry | Record<string, never>;
    if (Object.keys(entry).length === 0) return;
    const rateCosts = record0(entry.rateCosts);
    const upfrontCosts = record0(entry.upfrontCosts);
    rows.push({
      machineSpecification: index + 1,
      hourlyCost: rateCosts["totalHourlyCost"] ?? null,
      monthlyCost: rateCosts["totalMonthlyCost"] ?? null,
      firstYearCost: (
        asNumber(rateCosts["firstYearRateCost"]) + asNumber(upfrontCosts["totalUpfrontCost"])
      ).toFixed(2),
      description: machine.description,
      operatingSystem: machine.operatingSystem,
      sqlServerVersion: machine.sqlServerVersion,
      sqlPassiveNode: machine.passiveNodes,
      sqlLicenseQuantity: String(Math.max(asNumber(machine.optimizeCpus), 4)),
      instanceType: machine.instance.instanceType,
      vCPUs: machine.instance.attributes["aws:ec2:vcpu"],
      memory: machine.instance.attributes["aws:ec2:memory"],
      quantity: machine.quantity,
      optimizeCpus: machine.optimizeCpus,
    });
  });
  return rows;
}

/** Live `Je` (bundle 2077900): the cost-details storage table rows. */
function storageCostRows(
  context: TemplateContext,
  runtime: Runtime
): Array<Record<string, unknown>> {
  const windows = windowsRuntime(context);
  const maths = record0(runtime.values.get("workloadStorageMath"));
  const rows: Array<Record<string, unknown>> = [];
  windows.machineIds.forEach((id, index) => {
    const machine = windows.machines.get(id);
    if (!machine) return;
    const types = record0(maths[id]);
    for (const [storageType, volumes] of Object.entries(types)) {
      if (!Array.isArray(volumes)) continue;
      for (const volume of volumes) {
        const row = record0(volume);
        rows.push({
          storageType,
          machineSpecification: index + 1,
          description: machine.description,
          unitMonthlyCost: row["unitMonthlyCost"],
          totalMonthlyCost: row["totalMonthlyCost"],
          firstYearCost: row["firstYearRateCost"],
          quantity: row["volumeCount"],
          volumeSize: row["volumeSize"],
          iops: row["iops"],
          throughput: row["throughput"],
        });
      }
    }
  });
  return rows;
}
