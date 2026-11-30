/**
 * Prefetch for the `windowsWorkloads` dedicated-host path.
 *
 * Live runs the `WSPCDedicatedHost` job from the bulk-upload table's
 * `onChange`, then the cost table prices the returned rows from
 * `dedicatedhost-calc` and `ec2-winsql-calc`. The engine resolves that whole
 * chain before template evaluation because the components are synchronous:
 *
 * 1. parse the uploaded machine rows (`bulkUploadTable`)
 * 2. build the create/batch payloads exactly as live does
 * 3. run the five job operations (with endpoint failover)
 * 4. map the `DedicatedHostRecommendationSummaryList` into the four live values
 * 5. load the host and instance licence rates for the selected plan
 * 6. price the cost rows
 *
 * If the job cannot be reached, this throws. It never returns an empty layout
 * for a non-empty upload: a dedicated-host estimate without the job's layout
 * must refuse rather than price the host line at zero.
 *
 * An empty upload is a real live state (nothing to recommend) and returns the
 * empty workflow, which prices zero because there is nothing to price.
 */
import type { CacheOptions } from "../cache.ts";
import { loadDedicatedHostPrices, type DedicatedHostPriceLoader } from "../data/dedicated-host-pricing.ts";
import {
  DedicatedHostJobClient,
  dedicatedHostPreferredRegion,
  type DedicatedHostJobRun,
  type DedicatedHostJobRunInput,
} from "../data/dedicated-host-job.ts";
import {
  buildDedicatedHostRequest,
  dedicatedHostCostRows,
  dedicatedHostInstanceFeeIncluded,
  dedicatedHostUploadText,
  dedicatedHostWorkflow,
  mapDedicatedHostRecommendations,
  parseDedicatedHostUpload,
  type DedicatedHostCostRow,
  type DedicatedHostPlan,
  type DedicatedHostPricingMap,
  type DedicatedHostWorkflowValue,
} from "./dedicated-hosts.ts";
import type { WindowsLicenseState } from "./windows-workloads.ts";

/** Everything the dedicated cards read after the job has answered. */
export interface DedicatedHostPrefetch {
  workflow: DedicatedHostWorkflowValue;
  costTableItems: DedicatedHostCostRow[];
  pricingMap: DedicatedHostPricingMap;
  plan: DedicatedHostPlan;
  includeInstanceFee: boolean;
  /**
   * The upload text live keeps in `allText`. Empty when nothing was uploaded.
   * No trailing newline: live re-parses it on rehydration and its parser dies
   * on the blank row (probe uploadShape.liveUiTrap).
   */
  allText?: string | undefined;
}

/** A job runner the tests can replace with the recorded probe pairs. */
export interface DedicatedHostJobRunner {
  run(input: DedicatedHostJobRunInput): Promise<DedicatedHostJobRun>;
}

export interface PrepareDedicatedHostsOptions {
  overrides: Record<string, unknown>;
  regionCode: string;
  regionName: string;
  plan: DedicatedHostPlan;
  license: WindowsLicenseState;
  currency?: string;
  cache?: CacheOptions;
  jobClient?: DedicatedHostJobRunner;
  priceLoader?: DedicatedHostPriceLoader;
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

/** The bulk upload the definition declares (`bulkUploadTable`). */
function uploadOverride(overrides: Record<string, unknown>): unknown {
  return scalar(overrides["bulkUploadTable"] ?? overrides["uploadTable"]);
}

function emptyWorkflow(): DedicatedHostWorkflowValue {
  return {
    recommendationResult: [],
    recommendationInProgress: false,
    hostToServersMapping: {},
    hostToLicensesMapping: {},
    machineSpecs: {},
  };
}

function emptyPrefetch(plan: DedicatedHostPlan, includeInstanceFee: boolean): DedicatedHostPrefetch {
  return {
    workflow: emptyWorkflow(),
    costTableItems: [],
    pricingMap: {},
    plan,
    includeInstanceFee,
    allText: "",
  };
}

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

export async function prepareDedicatedHosts(
  options: PrepareDedicatedHostsOptions
): Promise<DedicatedHostPrefetch> {
  const upload = uploadOverride(options.overrides);
  const rows = parseDedicatedHostUpload(upload);
  // Live stores the upload text verbatim in `allText` and re-parses it on
  // rehydration, so keep the CSV the user gave (minus trailing blank lines) and
  // build the same text for a structured row list.
  const allText =
    rows.length === 0
      ? ""
      : typeof upload === "string"
        ? upload.replace(/\r\n/g, "\n").replace(/\n+$/, "")
        : dedicatedHostUploadText(rows);
  const includeInstanceFee = dedicatedHostInstanceFeeIncluded(
    options.license.bringWindowsLicense,
    options.license.bringSQLLicense,
    options.license.windowsLicensePurchaseDate
  );
  if (rows.length === 0) {
    // Live does not start the job with no upload; the cards render their empty
    // states and the totals are zero because there is nothing to price.
    return emptyPrefetch(options.plan, includeInstanceFee);
  }

  const request = buildDedicatedHostRequest(rows);
  const job = options.jobClient ?? new DedicatedHostJobClient();
  const result = await job.run({
    licenseInformation: request.licenseInformation,
    inputServers: request.inputServers,
    preferredRegion: dedicatedHostPreferredRegion(options.regionCode),
  });
  const mapped = mapDedicatedHostRecommendations(result.hosts, request.machineSpecs);
  const workflow = dedicatedHostWorkflow(mapped);

  const families = unique(workflow.recommendationResult.map((row) => row.hostFamily));
  const instanceTypes = includeInstanceFee
    ? unique(
        Object.values(workflow.machineSpecs)
          .map((spec) => spec.instanceType)
          .filter((type): type is string => typeof type === "string" && type !== "")
      )
    : [];

  const priceLoader = options.priceLoader ?? loadDedicatedHostPrices;
  const prices = await priceLoader({
    regionName: options.regionName,
    families,
    instanceTypes,
    plan: options.plan,
    ...(options.currency ? { currency: options.currency } : {}),
    ...(options.cache ? { cache: options.cache } : {}),
  });

  const priced = dedicatedHostCostRows({
    workflow,
    plan: options.plan,
    prices,
    includeInstanceFee,
  });

  return {
    workflow,
    costTableItems: priced.rows,
    pricingMap: priced.pricingMap,
    plan: options.plan,
    includeInstanceFee,
    allText,
  };
}
