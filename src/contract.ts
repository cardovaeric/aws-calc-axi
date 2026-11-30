/**
 * The calculator.aws estimate contract (wire format accepted by `saveAs` and
 * returned by the GET endpoint). Field quirks observed in analysis/FINDINGS.md
 * are preserved: `serviceCost` and `groupSubtotal` omit a zero `upfront`, while
 * `totalCost` always carries both.
 */

export interface Cost {
  monthly?: number;
  upfront?: number;
}

export interface TotalCost {
  monthly: number;
  upfront: number;
}

export interface CalculationComponentValue {
  value: unknown;
  unit?: string;
}

export type CalculationComponents = Record<string, CalculationComponentValue>;

export interface SubService {
  calculationComponents: CalculationComponents;
  serviceCode: string;
  region: string;
  estimateFor: string;
  version: string;
  description: string | null;
  serviceCost: Cost;
}

export interface EstimateService {
  calculationComponents: CalculationComponents;
  serviceCode: string;
  region: string;
  estimateFor: string;
  version: string;
  description: string | null;
  serviceCost: Cost;
  serviceName: string;
  regionName: string;
  configSummary: string;
  subServices?: SubService[];
}

export interface EstimateGroup {
  name: string;
  services: Record<string, EstimateService>;
  groups: Record<string, EstimateGroup>;
  groupSubtotal: Cost;
  totalCost: TotalCost;
}

export interface SupportComponent {
  value: unknown;
}

export interface EstimateSupport {
  calculationComponents: Record<string, SupportComponent | null>;
  description: string;
  supportTitle: string;
}

export interface EstimateMetaData {
  locale: string;
  currency: string;
  createdOn?: string;
  source?: string;
  estimateId?: string;
}

export interface Estimate {
  name: string;
  services: Record<string, EstimateService>;
  groups: Record<string, EstimateGroup>;
  groupSubtotal: Cost;
  totalCost: TotalCost;
  support: EstimateSupport | Record<string, never>;
  metaData: EstimateMetaData;
}

export const CONTRACT_DEFAULTS = {
  locale: "en_US",
  currency: "USD",
  /**
   * The share page trusts stored service costs for estimates the calculator
   * itself produced and recomputes everything else. We publish the same source
   * value so a link renders exactly like a native estimate; the native UI
   * recomputation stays the oracle for math parity.
   */
  source: "calculator-platform",
} as const;

/** Round to cents without accumulating binary float error. */
export function toCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Cost object that omits `upfront` when zero, matching the web app's services. */
export function costOf(monthly: number, upfront: number): Cost {
  const rounded = toCents(monthly);
  const roundedUpfront = toCents(upfront);
  if (roundedUpfront === 0) return { monthly: rounded };
  return { monthly: rounded, upfront: roundedUpfront };
}

export function totalCostOf(monthly: number, upfront: number): TotalCost {
  return { monthly: toCents(monthly), upfront: toCents(upfront) };
}

export function sumCosts(costs: Cost[]): TotalCost {
  let monthly = 0;
  let upfront = 0;
  for (const cost of costs) {
    monthly += cost.monthly ?? 0;
    upfront += cost.upfront ?? 0;
  }
  return totalCostOf(monthly, upfront);
}

export function costMonthly(cost: Cost | undefined): number {
  return cost?.monthly ?? 0;
}

export function costUpfront(cost: Cost | undefined): number {
  return cost?.upfront ?? 0;
}

/**
 * The parts of an estimate payload that identify its configuration.
 *
 * A saved estimate is not byte-identical to the payload that produced it: the
 * save assigns a random key to every service and group, and the stored copy
 * carries a server `createdOn` and an `estimateId`. Two payloads that differ in
 * none of those still describe the same configuration, so they are removed and
 * every record of services and groups becomes a list ordered by its own
 * identity. JSON key order is not significant either, so object keys are sorted
 * as well.
 *
 * Link reuse compares this shape; it is not a rendering or cost comparison and
 * it does not stand in for one.
 */
export function canonicalPayload(estimate: Estimate): unknown {
  const service = (entry: EstimateService): unknown => ({
    ...entry,
    subServices: entry.subServices
      ? [...entry.subServices]
          .map((child) => service(child as EstimateService))
          .sort((left, right) =>
            stableText(left).localeCompare(stableText(right))
          )
      : undefined,
  });
  const group = (entry: EstimateGroup): unknown => ({
    name: entry.name,
    services: sortRecords(entry.services, (child) => stableText(service(child))).map(service),
    groups: sortRecords(entry.groups, (child) => child.name).map(group),
    groupSubtotal: { ...entry.groupSubtotal },
    totalCost: { ...entry.totalCost },
  });
  const metaData = { ...estimate.metaData };
  delete metaData.createdOn;
  delete metaData.estimateId;
  return {
    name: estimate.name,
    services: sortRecords(estimate.services, (entry) => stableText(service(entry))).map(service),
    groups: sortRecords(estimate.groups, (entry) => entry.name).map(group),
    groupSubtotal: { ...estimate.groupSubtotal },
    totalCost: { ...estimate.totalCost },
    support: estimate.support,
    metaData,
  };
}

function sortRecords<T>(record: Record<string, T>, key: (value: T) => string): T[] {
  return Object.values(record).sort((left, right) => key(left).localeCompare(key(right)));
}

/** Deterministic text for an unknown value: object keys sorted, no whitespace. */
function stableText(value: unknown): string {
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === "object") {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(input as Record<string, unknown>).sort()) {
        sorted[key] = walk((input as Record<string, unknown>)[key]);
      }
      return sorted;
    }
    return input;
  };
  return JSON.stringify(walk(value)) ?? "";
}
