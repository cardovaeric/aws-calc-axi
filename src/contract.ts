/**
 * The calculator.aws estimate contract (wire format accepted by `saveAs` and
 * returned by the GET endpoint). Field quirks observed in analysis/FINDINGS.md
 * are preserved: `serviceCost` and `groupSubtotal` omit a zero `upfront`, while
 * `totalCost` always carries both.
 */

import { createHash } from "node:crypto";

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
 * Version of `pricedConfiguration` below.
 *
 * A receipt records this beside the hash so a reader can tell a hash it may
 * compare from a hash minted under an older projection. Version 1 was the whole
 * saved payload with its display text; version 2 is the priced configuration.
 * Bump this whenever the projection changes shape: a receipt that records an
 * older version cannot be compared, and saying so is the difference between
 * "cannot be re-read" and a silence that reads as a pass.
 */
export const PRICED_CONFIGURATION_VERSION = 2;

/**
 * The parts of an estimate payload that decide what live bills.
 *
 * A saved estimate is not byte-identical to the payload that produced it: the
 * save assigns a random key to every service and group, and the stored copy
 * carries a server `createdOn` and an `estimateId`. Those are removed, every
 * record of services and groups becomes a list ordered by its own content, and
 * object keys are sorted, so a spec and the stored copy of its own save hash
 * the same.
 *
 * What is deliberately *not* here: the estimate name, the service display name,
 * the region label, the config summary, the description, and a group's name.
 * They are text, and text cannot change what live bills. Keeping them cost the
 * ledger 28 rows that could no longer be re-read after a fixture rename and
 * bought no evidence, because a re-read still diffs every rendered label against
 * the link. What stays is the configuration that produces the price (service
 * code, template, region, definition version, every `calculationComponent`), the
 * money it produces (`serviceCost`, `groupSubtotal`, `totalCost`), the support
 * plan, and the metadata that says which currency those numbers are in.
 *
 * Link reuse compares this shape; it is not a rendering or cost comparison and
 * it does not stand in for one. A re-read still has to render and recompute.
 */
export function pricedConfiguration(estimate: Estimate): unknown {
  const service = (entry: EstimateService): unknown => ({
    serviceCode: entry.serviceCode,
    estimateFor: entry.estimateFor,
    region: entry.region,
    version: entry.version,
    calculationComponents: sortComponents(entry.calculationComponents),
    serviceCost: money(entry.serviceCost),
    subServices: entry.subServices
      ? [...entry.subServices]
          .map((child) => service(child as EstimateService))
          .sort((left, right) => stableText(left).localeCompare(stableText(right)))
      : null,
  });
  const group = (entry: EstimateGroup): unknown => ({
    services: sortRecords(entry.services, (child) => stableText(service(child))).map(service),
    groups: sortRecords(entry.groups, (child) => stableText(group(child))).map(group),
    groupSubtotal: money(entry.groupSubtotal),
    totalCost: money(entry.totalCost),
  });
  const metaData = { ...estimate.metaData };
  delete metaData.createdOn;
  delete metaData.estimateId;
  const support = estimate.support as Partial<EstimateSupport>;
  return {
    services: sortRecords(estimate.services, (entry) => stableText(service(entry))).map(service),
    groups: sortRecords(estimate.groups, (entry) => stableText(group(entry))).map(group),
    groupSubtotal: money(estimate.groupSubtotal),
    totalCost: money(estimate.totalCost),
    support: sortComponents(support.calculationComponents ?? {}),
    supportTitle: support.supportTitle ?? null,
    metaData,
  };
}

/** The hash a receipt records: sha256 of `pricedConfiguration`, 16 hex digits. */
export function pricedConfigurationHash(estimate: Estimate): string {
  return createHash("sha256")
    .update(JSON.stringify(pricedConfiguration(estimate)))
    .digest("hex")
    .slice(0, 16);
}

/** A cost with both amounts present: the wire omits a zero `upfront`. */
function money(cost: Cost | TotalCost | undefined): { monthly: number; upfront: number } {
  return { monthly: cost?.monthly ?? 0, upfront: cost?.upfront ?? 0 };
}

/** Components are keyed by input id, and live does not promise their order. */
function sortComponents(components: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(components).sort()) sorted[key] = components[key];
  return sorted;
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
