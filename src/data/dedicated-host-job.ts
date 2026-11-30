/**
 * Client for the `WSPCDedicatedHost` recommendation job behind the
 * `windowsWorkloads` dedicated-host cards.
 *
 * Live creates the client with the dummy credentials
 * `{accessKeyId: "key", secretAccessKey: "creds"}` in `us-east-1`, signs with
 * SigV4 (signing name `execute-api`), picks one of the two production
 * CloudFront endpoints at random, and fails over to the other on any error
 * (`Sa` at bundle byte 740000, endpoint module `Ea` at 1128600). The probe
 * replayed every operation with unsigned POSTs and both endpoints answered
 * HTTP 200 (`receipts/w18-dedicated-hosts-probe.json`), so this client sends
 * unsigned JSON and keeps the endpoint failover.
 *
 * Five operations, all `POST`, all JSON:
 *
 *   POST /                         {licenseInformation, dedicatedHostPreferences, sessionID}
 *                                  -> {DedicatedHostJobId}
 *   POST /{jobId}/batch            {InputServers, DedicatedHostJobId, sessionID}
 *                                  -> {FailedServers}
 *   POST /{jobId}/start            {TotalServerCount, DedicatedHostJobId, sessionID}
 *                                  -> {JobStatus}
 *   POST /{jobId}/describe         {DedicatedHostJobId, sessionID}
 *                                  -> {JobStatus, InputServerCount, licenseInformation, ...}
 *   POST /{jobId}/list             {DedicatedHostJobId, sessionID, NextToken?}
 *                                  -> {DedicatedHostRecommendationSummaryList, NextToken?}
 *
 * Batch chunks are 999 servers (`Sa`, 742995). `describe` is polled every 5
 * seconds up to 18 times after the first response (`Sa`, 743790). `list` pages
 * until `NextToken` is absent (`Sa`, 744160).
 *
 * Evidence: analysis/W18_DEDICATED_HOSTS_PROBE.md sections 2 and 9.
 */
import { randomUUID } from "node:crypto";
import { EngineError } from "../engine/errors.ts";

/** The two production endpoints (`Ea.a.production`, bundle 1128600). */
export const DEDICATED_HOST_JOB_ENDPOINTS = {
  primary: "https://d3pv0p0lgn4sbz.cloudfront.net/DedicatedHostCostCalculator",
  failover: "https://d1cec4jo95y6k9.cloudfront.net/DedicatedHostCostCalculator",
} as const;

export interface DedicatedHostLicenseInformation {
  LicenseId: string;
  LicensedSoftware: string;
  CustomerLicenseTerm: {
    LicenseEntitlement: string;
    LicenseEffectiveDate: string;
  };
}

export interface DedicatedHostInputServer {
  ServerId: string;
  NumCpus: number;
  MemoryInGB: number;
  ApplicableLicenses: string[];
  Hypervisor: string;
}

export interface DedicatedHostServerMatch {
  InstanceType?: string;
  OptimizedVCPUCount?: number;
  ServerId?: string;
}

export interface DedicatedHostLicenseCount {
  LicenseCount: number;
  LicenseProvider: string;
  LicensedSoftware: string;
}

/** One row of `DedicatedHostRecommendationSummaryList`. */
export interface DedicatedHostRecommendation {
  DedicatedHostInstanceFamily?: string;
  DedicatedHostLicenseInformation?: DedicatedHostLicenseCount[];
  OfferCode?: string;
  ServerMatches?: DedicatedHostServerMatch[];
  UnallocatedVirtualCores?: number;
  UnallocatedVirtualCoresPercentage?: number;
}

export interface DedicatedHostDescribeResponse {
  JobStatus?: string;
  InputServerCount?: number;
  licenseInformation?: DedicatedHostLicenseInformation[];
  DedicatedHostPreferences?: { PreferredRegion?: string };
  [key: string]: unknown;
}

export interface DedicatedHostJobRunInput {
  licenseInformation: DedicatedHostLicenseInformation[];
  inputServers: DedicatedHostInputServer[];
  /** Region code, already reduced to its first three hyphen parts. */
  preferredRegion: string;
}

export interface DedicatedHostJobRun {
  hosts: DedicatedHostRecommendation[];
  describe: DedicatedHostDescribeResponse;
  jobId: string;
  /** Which endpoint answered the job. */
  endpoint: string;
}

export interface DedicatedHostJobEndpoints {
  primary: string;
  failover: string;
}

/**
 * One JSON POST. Injectable so the recorded request/response pairs in the probe
 * can drive the client without a network call.
 */
export type DedicatedHostJobTransport = (
  url: string,
  body: unknown
) => Promise<unknown>;

export interface DedicatedHostJobOptions {
  endpoints?: DedicatedHostJobEndpoints;
  transport?: DedicatedHostJobTransport;
  /** New UUID per job, like the live page's `_sessionId`. */
  sessionId?: () => string;
  /** Sleep between `describe` polls. Injectable for the timeout path. */
  sleep?: (ms: number) => Promise<void>;
  /** Live polls at 5 seconds (`Sa`, 743800). */
  pollIntervalMs?: number;
  /** Live tries 18 more times after the first `describe` (`Sa`, 743810). */
  maxPolls?: number;
  /** Per-request timeout for the default transport. */
  timeoutMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_MAX_POLLS = 18;
const DEFAULT_TIMEOUT_MS = 30_000;
const BATCH_SIZE = 999;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function requireRecord(value: unknown, what: string, url: string): Record<string, unknown> {
  const record = asRecord(value);
  if (!record) {
    throw new EngineError(
      `the dedicated-host job returned no JSON object for ${what} (${url})`,
      "JOB_UNAVAILABLE",
      { url, operation: what }
    );
  }
  return record;
}

function defaultTransport(timeoutMs: number): DedicatedHostJobTransport {
  return async (url, body) => {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new EngineError(
        `the dedicated-host job request failed (${url}): ${messageOf(error)}`,
        "JOB_UNAVAILABLE",
        { url }
      );
    }
    const text = await response.text();
    if (!response.ok) {
      throw new EngineError(
        `the dedicated-host job answered HTTP ${response.status} ` +
          `${response.statusText} (${url})${text.trim() ? `: ${text.slice(0, 300)}` : ""}`,
        "JOB_UNAVAILABLE",
        { url, status: response.status }
      );
    }
    if (text.trim() === "") return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new EngineError(
        `the dedicated-host job returned invalid JSON (${url})`,
        "JOB_UNAVAILABLE",
        { url, body: text.slice(0, 300) }
      );
    }
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

export function dedicatedHostPreferredRegion(regionCode: string): string {
  const parts = regionCode.split("-");
  return parts.length > 3 ? parts.slice(0, 3).join("-") : regionCode;
}

/**
 * Run the five operations against one endpoint.
 *
 * A failure at any step propagates so `run` can replay the whole job on the
 * failover endpoint, exactly as live re-runs `Sa` with the other client.
 */
async function runOnEndpoint(
  endpoint: string,
  input: DedicatedHostJobRunInput,
  options: {
    transport: DedicatedHostJobTransport;
    sessionId: string;
    sleep: (ms: number) => Promise<void>;
    pollIntervalMs: number;
    maxPolls: number;
  }
): Promise<DedicatedHostJobRun> {
  const { transport, sessionId } = options;
  const created = requireRecord(
    await transport(endpoint, {
      licenseInformation: input.licenseInformation,
      dedicatedHostPreferences: { PreferredRegion: input.preferredRegion },
      sessionID: sessionId,
    }),
    "createDedicatedHostRecommendations",
    endpoint
  );
  const jobId = created["DedicatedHostJobId"];
  if (typeof jobId !== "string" || jobId === "") {
    throw new EngineError(
      "the dedicated-host job did not return a DedicatedHostJobId",
      "JOB_UNAVAILABLE",
      { endpoint }
    );
  }

  const batches = chunk(input.inputServers, BATCH_SIZE);
  const batchResponses = await Promise.all(
    batches.map(async (batch) =>
      requireRecord(
        await transport(`${endpoint}/${jobId}/batch`, {
          InputServers: batch,
          DedicatedHostJobId: jobId,
          sessionID: sessionId,
        }),
        "batchAssociateServer",
        endpoint
      )
    )
  );
  // Live only reads the first chunk's FailedServers (`t[0]`, `Sa`, 743100).
  // That silently drops servers when a later chunk fails, so the engine
  // refuses instead of pricing a partial layout.
  const failed = batchResponses.flatMap((response) =>
    Array.isArray(response["FailedServers"]) ? response["FailedServers"] : []
  );
  if (failed.length > 0) {
    throw new EngineError(
      `the dedicated-host job rejected ${failed.length} server(s): ` +
        `${JSON.stringify(failed.slice(0, 10))}`,
      "VALIDATION_ERROR",
      { endpoint, failedServers: failed }
    );
  }

  await transport(`${endpoint}/${jobId}/start`, {
    TotalServerCount: input.inputServers.length,
    DedicatedHostJobId: jobId,
    sessionID: sessionId,
  });

  let describe = requireRecord(
    await transport(`${endpoint}/${jobId}/describe`, {
      DedicatedHostJobId: jobId,
      sessionID: sessionId,
    }),
    "describeDedicatedHostRecommendations",
    endpoint
  ) as DedicatedHostDescribeResponse;
  if (describe.JobStatus !== "COMPLETE") {
    let remaining = options.maxPolls;
    for (;;) {
      if (remaining <= 0) {
        throw new EngineError(
          `the dedicated-host job did not finish after ${options.maxPolls} polls ` +
            `(last status "${String(describe.JobStatus)}")`,
          "JOB_UNAVAILABLE",
          { endpoint, jobId, status: describe.JobStatus }
        );
      }
      await options.sleep(options.pollIntervalMs);
      describe = requireRecord(
        await transport(`${endpoint}/${jobId}/describe`, {
          DedicatedHostJobId: jobId,
          sessionID: sessionId,
        }),
        "describeDedicatedHostRecommendations",
        endpoint
      ) as DedicatedHostDescribeResponse;
      if (describe.JobStatus === "COMPLETE") break;
      remaining -= 1;
    }
  }

  const hosts: DedicatedHostRecommendation[] = [];
  let nextToken: unknown;
  do {
    const body: Record<string, unknown> = {
      DedicatedHostJobId: jobId,
      sessionID: sessionId,
    };
    if (nextToken !== undefined) body["NextToken"] = nextToken;
    const listed = requireRecord(
      await transport(`${endpoint}/${jobId}/list`, body),
      "listDedicatedHostJobRecommendations",
      endpoint
    );
    const page = listed["DedicatedHostRecommendationSummaryList"];
    if (!Array.isArray(page)) {
      throw new EngineError(
        "the dedicated-host job returned no DedicatedHostRecommendationSummaryList",
        "JOB_UNAVAILABLE",
        { endpoint, jobId }
      );
    }
    hosts.push(...(page as DedicatedHostRecommendation[]));
    nextToken = listed["NextToken"];
  } while (nextToken);

  return { hosts, describe, jobId, endpoint };
}

/**
 * The job client: primary endpoint first, the other endpoint on any failure.
 *
 * Both endpoints failing raises instead of returning an empty layout: a
 * dedicated-host estimate without a layout must refuse, not price zero.
 */
export class DedicatedHostJobClient {
  private readonly endpoints: DedicatedHostJobEndpoints;
  private readonly transport: DedicatedHostJobTransport;
  private readonly newSessionId: () => string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly pollIntervalMs: number;
  private readonly maxPolls: number;

  constructor(options: DedicatedHostJobOptions = {}) {
    this.endpoints = options.endpoints ?? DEDICATED_HOST_JOB_ENDPOINTS;
    this.transport = options.transport ?? defaultTransport(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.newSessionId = options.sessionId ?? randomUUID;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.maxPolls = options.maxPolls ?? DEFAULT_MAX_POLLS;
  }

  async run(input: DedicatedHostJobRunInput): Promise<DedicatedHostJobRun> {
    const endpoints = [this.endpoints.primary, this.endpoints.failover];
    const failures: string[] = [];
    // Live keeps one page session across the failover (`Sa`, 743000).
    const sessionId = this.newSessionId();
    let lastError: unknown;
    for (const endpoint of endpoints) {
      try {
        return await runOnEndpoint(endpoint, input, {
          transport: this.transport,
          sessionId,
          sleep: this.sleep,
          pollIntervalMs: this.pollIntervalMs,
          maxPolls: this.maxPolls,
        });
      } catch (error) {
        lastError = error;
        failures.push(`${endpoint}: ${messageOf(error)}`);
      }
    }
    // A rejected request is not an unreachable endpoint: surface the job's
    // own refusal instead of blaming the network.
    if (lastError instanceof EngineError && lastError.code === "VALIDATION_ERROR") {
      throw lastError;
    }
    throw new EngineError(
      "the WSPCDedicatedHost recommendation job is unreachable on both " +
        `endpoints (${failures.join("; ")}); refusing to price dedicated hosts ` +
        "without the job's layout instead of reporting zero",
      "JOB_UNAVAILABLE",
      { endpoints, failures }
    );
  }
}
