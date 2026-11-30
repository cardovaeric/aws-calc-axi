import { Decimal } from "decimal.js";
import {
  templateComponents,
  type Card,
  type Component,
  type ServiceDefinition,
  type Template,
} from "../data/definitions.ts";
import { MissingPriceError, type PriceResolver } from "../data/pricing.ts";
import type { ColumnFormPricingData } from "../data/column-form.ts";
import type { CalculationComponents } from "../contract.ts";
import { toCents } from "../contract.ts";
import { evaluateDisplayIf, type EngineValue, type ExprContext, type Operand } from "./expression.ts";
import { evaluateInput } from "./inputs.ts";
import { evaluateMaths, applyMathsDecimals, resolveOperandValue } from "./maths.ts";
import {
  magicPrice,
  resolveTiers,
  singlePricePoint,
  tieredCost,
  type PricingContext,
  type Tier,
} from "./pricing-engine.ts";
import { EngineError, UnsupportedComponentError } from "./errors.ts";
import { componentLabel, type EvaluatedTemplate, type Subtotal } from "./types.ts";
import {
  advancePricingFromState,
  ec2Tenancy,
  strategyPathValue,
  type Ec2StrategyState,
} from "./ec2.ts";
import type { Ec2Prefetch } from "./ec2-loader.ts";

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
}

interface Runtime {
  values: Map<string, unknown>;
  saved: CalculationComponents;
  summary: string[];
  subtotals: Subtotal[];
  tiers: Map<string, Tier[]>;
  cards: string[];
  hasUpfront: boolean;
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
  };

  const pricingContext: PricingContext = {
    regionCode,
    regionName,
    prices,
    get: (id) => runtime.values.get(id),
    serviceCode: definition.serviceCode,
  };

  for (const { card, inputs, maths } of templateComponents(template).cards) {
    const cardVisible = evaluateDisplayIf(card.displayIf, exprContext(runtime, prices));
    if (cardVisible) runtime.cards.push(card.title ?? template.id);

    for (const component of [...inputs, ...maths]) {
      if (!cardVisible) {
        setHidden(runtime, component);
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

function setHidden(runtime: Runtime, component: Component): void {
  runtime.values.set(component.id, 0);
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
      get: (id) => runtime.values.get(id) as EngineValue,
    });
    runtime.values.set(component.id, result.value);
    for (const [id, value] of Object.entries(result.extraValues ?? {})) {
      runtime.values.set(id, value);
    }
    if (result.saved) runtime.saved[component.id] = result.saved;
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
      return;
    }
    case "concatenate": {
      const operands = (component["operands"] as Array<Record<string, unknown>> | undefined) ?? [];
      const parts = operands.map((operand) => {
        if (typeof operand["constant"] === "string") return String(operand["constant"]);
        const id = String(operand["variableId"] ?? "");
        const value = runtime.values.get(id);
        if (value === undefined || value === null || value === "") {
          throw new EngineError(
            `concatenate "${component.id}" needs component "${id}"`,
            "MISSING_INPUT",
            { componentId: component.id, referencedId: id }
          );
        }
        return String(value);
      });
      runtime.values.set(component.id, parts.join(""));
      return;
    }
    case "pricingComboV2": {
      const refers = (component["refers"] as Array<Record<string, unknown>> | undefined) ?? [];
      const first = refers[0];
      const variableId = first ? String(first["variableId"] ?? "") : "";
      const label = variableId ? runtime.values.get(variableId) : undefined;
      if (typeof label !== "string" || label === "") {
        throw new EngineError(
          `pricingComboV2 "${component.id}" needs component "${variableId}" to select a meter`,
          "MISSING_INPUT",
          { componentId: component.id, referencedId: variableId }
        );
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
        // The live engine reads a composed meter name out of the regional map
        // and falls back to 0 when it is absent (the "None" reservation option
        // in MediaConnect, for example). A mapping that never loaded its
        // region is a data gap, not a live zero, so that still fails closed.
        if (pricingContext.prices.meters(mapping) === undefined) {
          throw new MissingPriceError(label, pricingContext.regionName, mapping);
        }
        runtime.values.set(component.id, 0);
        return;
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
