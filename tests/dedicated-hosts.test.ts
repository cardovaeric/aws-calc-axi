import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DedicatedHostJobClient,
  type DedicatedHostDescribeResponse,
  type DedicatedHostInputServer,
  type DedicatedHostJobTransport,
  type DedicatedHostLicenseInformation,
} from "../src/data/dedicated-host-job.ts";
import {
  buildDedicatedHostRequest,
  dedicatedHostCapacity,
  dedicatedHostCostRows,
  dedicatedHostFirst12Months,
  dedicatedHostInstanceFeeIncluded,
  dedicatedHostLicences,
  dedicatedHostPlan,
  dedicatedHostSqlSummary,
  dedicatedHostWindowsSummary,
  dedicatedHostWorkflow,
  mapDedicatedHostRecommendations,
  parseDedicatedHostUpload,
  sumDedicatedHostLicences,
  type DedicatedHostJobHost,
  type DedicatedHostPlan,
  type DedicatedHostPriceSet,
  type DedicatedHostRate,
  type DedicatedHostUploadRow,
  type DedicatedHostWorkflowValue,
} from "../src/engine/dedicated-hosts.ts";
import {
  prepareDedicatedHosts,
  type DedicatedHostJobRunner,
} from "../src/engine/dedicated-host-loader.ts";
import { evaluateInput } from "../src/engine/inputs.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import { sumDedicatedHostCosts, type WindowsLicenseState } from "../src/engine/windows-workloads.ts";
import type { WindowsPrefetch } from "../src/engine/windows-loader.ts";
import type { Component, ServiceDefinition, Template } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

/* ------------------------------------------------------------------ *
 * the recorded probe, used as the oracle
 * ------------------------------------------------------------------ */

interface RawCase {
  rows: Array<{
    name: string;
    os: string;
    sql: string;
    vcpu: number;
    mem: number;
    qty: number;
  }>;
  createRequest: {
    licenseInformation: DedicatedHostLicenseInformation[];
    dedicatedHostPreferences: { PreferredRegion: string };
    sessionID: string;
  };
  createResponse: { DedicatedHostJobId: string };
  batchRequest: {
    InputServers: DedicatedHostInputServer[];
    DedicatedHostJobId: string;
    sessionID: string;
  };
  batchResponse: { FailedServers: unknown[] };
  startRequest: { TotalServerCount: number; DedicatedHostJobId: string; sessionID: string };
  startResponse: { JobStatus: string };
  describeRequest: { DedicatedHostJobId: string; sessionID: string };
  describeResponse: DedicatedHostDescribeResponse;
  listRequest: { DedicatedHostJobId: string; sessionID: string };
  listResponse: {
    DedicatedHostRecommendationSummaryList: DedicatedHostJobHost[];
    NextToken?: string;
  };
}

interface HostFamilyRecord {
  vcpu: number;
  cores: number;
  onDemand: number;
  "1yrNoUpfront": number;
  "3yrNoUpfront": number;
  "1yrAllUpfront": number;
  "3yrAllUpfront": number;
}

interface Probe {
  hostFamilies: Record<string, HostFamilyRecord>;
  rawCases: Record<string, RawCase>;
  singleMachineMapping: Array<{
    requestVcpu: number;
    requestMemoryGB: number;
    hostFamily: string;
    matchedInstanceTypes: string[];
    matchedVcpu: number;
    unallocated: number;
    unallocatedPct: number;
    sqlStandard: number;
    windowsStandard: number;
  }>;
  grouping: Array<{
    case: string;
    hosts: Array<{
      family: string;
      instances: string[];
      unallocated: number;
      sqlStandard?: number;
      windowsStandard?: number;
    }>;
  }>;
  summaryRows: Array<{
    case: string;
    sqlSummary: { enterprise: number; standard: number; web: number };
    windowsSummary: { standard: number; datacenter: number };
  }>;
  costRows: Array<{
    case: string;
    hostFamily?: string;
    hostHourly?: number;
    hostUpfront?: number;
    instanceHourly?: number;
    hourly?: number;
    displayHourly?: number;
    monthly?: number;
    first12?: number;
    upfront?: number;
    hostMonthly?: number[];
    totalMonthly?: number;
    totalUpfront?: number;
  }>;
}

const probe = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "receipts", "w18-dedicated-hosts-probe.json"),
    "utf8"
  )
) as Probe;

function uploadRows(raw: RawCase): DedicatedHostUploadRow[] {
  return raw.rows.map((row) => ({
    machineSpecification: row.name,
    operatingSystem: row.os,
    sqlEdition: row.sql,
    vCPU: row.vcpu,
    memoryGiB: row.mem,
    quantity: row.qty,
  }));
}

function workflowFor(raw: RawCase): DedicatedHostWorkflowValue {
  const request = buildDedicatedHostRequest(uploadRows(raw));
  return dedicatedHostWorkflow(
    mapDedicatedHostRecommendations(
      raw.listResponse.DedicatedHostRecommendationSummaryList,
      request.machineSpecs
    )
  );
}

const RESERVED_1YR_NO_UPFRONT: DedicatedHostPlan = {
  model: "reserved",
  term: "1yr",
  payment: "NoUpfront",
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const instanceVcpu = new Map<string, number>([
  ["c5d.large", 2],
  ["c5d.xlarge", 4],
  ["c5d.2xlarge", 8],
  ["c5d.4xlarge", 16],
  ["c5d.9xlarge", 36],
  ["c5d.18xlarge", 72],
  ["c5n.large", 2],
  ["c5n.2xlarge", 8],
  ["c5n.18xlarge", 72],
  ["z1d.12xlarge", 48],
  ["m5d.large", 2],
  ["m5d.2xlarge", 8],
  ["m5d.16xlarge", 64],
  ["m5d.24xlarge", 96],
  ["m5n.large", 2],
  ["m5n.16xlarge", 64],
  ["c6a.large", 2],
  ["m6a.32xlarge", 128],
  ["m6a.48xlarge", 192],
  ["m6id.16xlarge", 64],
  ["m6id.32xlarge", 128],
  ["r6a.12xlarge", 48],
  ["r6id.8xlarge", 32],
  ["r5d.16xlarge", 64],
]);

const INSTANCE_RATES = new Map<string, number>([
  ["c5d.large", 0.092],
  ["c5d.2xlarge", 0.368],
  ["z1d.12xlarge", 2.208],
  ["m6a.48xlarge", 8.832],
]);

function hostRate(family: string, plan: DedicatedHostPlan): DedicatedHostRate {
  const record = probe.hostFamilies[family];
  assert.ok(record, `the probe records host family ${family}`);
  if (plan.model === "ondemand") return { hourly: record.onDemand, upfront: 0 };
  if (plan.payment === "AllUpfront") {
    return {
      hourly: 0,
      upfront: plan.term === "3yr" ? record["3yrAllUpfront"] : record["1yrAllUpfront"],
    };
  }
  return {
    hourly: plan.term === "3yr" ? record["3yrNoUpfront"] : record["1yrNoUpfront"],
    upfront: 0,
  };
}

function pricesFor(
  families: string[],
  plan: DedicatedHostPlan,
  rates: Map<string, number> = INSTANCE_RATES
): DedicatedHostPriceSet {
  return {
    hostRates: new Map(families.map((family) => [family, hostRate(family, plan)])),
    instanceRates: rates,
  };
}

/* ------------------------------------------------------------------ *
 * the client against the recorded request/response pairs
 * ------------------------------------------------------------------ */

test("buildDedicatedHostRequest reproduces every recorded create and batch payload", () => {
  for (const [name, raw] of Object.entries(probe.rawCases)) {
    const request = buildDedicatedHostRequest(uploadRows(raw));
    assert.deepEqual(
      request.licenseInformation,
      raw.createRequest.licenseInformation,
      `${name}: licenseInformation`
    );
    assert.deepEqual(request.inputServers, raw.batchRequest.InputServers, `${name}: inputServers`);
    assert.equal(
      request.inputServers.length,
      raw.startRequest.TotalServerCount,
      `${name}: expanded server count`
    );
    assert.deepEqual(
      Object.keys(request.machineSpecs),
      request.inputServers.map((server) => server.ServerId),
      `${name}: machineSpecs keys`
    );
  }
});

test("the client replays the recorded five-operation pairs unchanged", async () => {
  const raw = probe.rawCases["c5d_5x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const calls: Array<{ url: string; body: unknown }> = [];
  const transport: DedicatedHostJobTransport = async (url, body) => {
    calls.push({ url, body });
    if (url === "primary") return raw.createResponse;
    if (url.endsWith("/batch")) return raw.batchResponse;
    if (url.endsWith("/start")) return raw.startResponse;
    if (url.endsWith("/describe")) return raw.describeResponse;
    if (url.endsWith("/list")) return raw.listResponse;
    throw new Error(`unexpected call ${url}`);
  };
  const client = new DedicatedHostJobClient({
    endpoints: { primary: "primary", failover: "failover" },
    transport,
    sessionId: () => "session-1",
    sleep: async () => {},
    pollIntervalMs: 0,
  });
  const result = await client.run({
    licenseInformation: request.licenseInformation,
    inputServers: request.inputServers,
    preferredRegion: raw.createRequest.dedicatedHostPreferences.PreferredRegion,
  });

  assert.equal(calls.length, 5);
  assert.equal(calls[0]!.url, "primary");
  assert.deepEqual(calls[0]!.body, {
    licenseInformation: raw.createRequest.licenseInformation,
    dedicatedHostPreferences: raw.createRequest.dedicatedHostPreferences,
    sessionID: "session-1",
  });
  assert.deepEqual((calls[1]!.body as { InputServers: unknown }).InputServers, raw.batchRequest.InputServers);
  assert.deepEqual(calls[2]!.body, {
    TotalServerCount: raw.startRequest.TotalServerCount,
    DedicatedHostJobId: raw.createResponse.DedicatedHostJobId,
    sessionID: "session-1",
  });
  assert.deepEqual(calls[3]!.body, {
    DedicatedHostJobId: raw.createResponse.DedicatedHostJobId,
    sessionID: "session-1",
  });
  assert.deepEqual(calls[4]!.body, {
    DedicatedHostJobId: raw.createResponse.DedicatedHostJobId,
    sessionID: "session-1",
  });
  assert.deepEqual(
    result.hosts,
    raw.listResponse.DedicatedHostRecommendationSummaryList
  );
  assert.equal(result.endpoint, "primary");
});

test("the client follows NextToken pages", async () => {
  const raw = probe.rawCases["c5d_1x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const listBodies: unknown[] = [];
  const transport: DedicatedHostJobTransport = async (url, body) => {
    if (url === "primary") return raw.createResponse;
    if (url.endsWith("/batch")) return raw.batchResponse;
    if (url.endsWith("/start")) return raw.startResponse;
    if (url.endsWith("/describe")) return raw.describeResponse;
    if (url.endsWith("/list")) {
      listBodies.push(body);
      return listBodies.length === 1
        ? {
            DedicatedHostRecommendationSummaryList: [],
            NextToken: "page-2",
          }
        : raw.listResponse;
    }
    throw new Error(`unexpected call ${url}`);
  };
  const client = new DedicatedHostJobClient({
    endpoints: { primary: "primary", failover: "failover" },
    transport,
    sessionId: () => "session-1",
    sleep: async () => {},
    pollIntervalMs: 0,
  });
  const result = await client.run({
    licenseInformation: request.licenseInformation,
    inputServers: request.inputServers,
    preferredRegion: "us-east-2",
  });
  assert.equal(listBodies.length, 2);
  assert.equal((listBodies[1] as { NextToken?: string }).NextToken, "page-2");
  assert.deepEqual(
    result.hosts,
    raw.listResponse.DedicatedHostRecommendationSummaryList
  );
});

test("the client fails over to the other endpoint on any error", async () => {
  const raw = probe.rawCases["c5d_1x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const endpointsSeen: string[] = [];
  const transport: DedicatedHostJobTransport = async (url, body) => {
    const endpoint = url.startsWith("https://primary.test") ? "primary" : "failover";
    endpointsSeen.push(endpoint);
    if (endpoint === "primary") throw new Error("HTTP 503 from the primary endpoint");
    void body;
    if (url.startsWith("https://failover.test/DedicatedHostCostCalculator/")) {
      if (url.endsWith("/batch")) return raw.batchResponse;
      if (url.endsWith("/start")) return raw.startResponse;
      if (url.endsWith("/describe")) return raw.describeResponse;
      if (url.endsWith("/list")) return raw.listResponse;
    }
    return raw.createResponse;
  };
  const client = new DedicatedHostJobClient({
    endpoints: {
      primary: "https://primary.test/DedicatedHostCostCalculator",
      failover: "https://failover.test/DedicatedHostCostCalculator",
    },
    transport,
    sessionId: () => "session-1",
    sleep: async () => {},
    pollIntervalMs: 0,
  });
  const result = await client.run({
    licenseInformation: request.licenseInformation,
    inputServers: request.inputServers,
    preferredRegion: "us-east-2",
  });
  assert.deepEqual(endpointsSeen, ["primary", "failover", "failover", "failover", "failover", "failover"]);
  assert.equal(result.endpoint, "https://failover.test/DedicatedHostCostCalculator");
});

test("the client refuses when both endpoints fail", async () => {
  const raw = probe.rawCases["c5d_1x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const client = new DedicatedHostJobClient({
    endpoints: { primary: "https://primary.test", failover: "https://failover.test" },
    transport: async () => {
      throw new Error("network down");
    },
    sessionId: () => "session-1",
    sleep: async () => {},
  });
  await assert.rejects(
    client.run({
      licenseInformation: request.licenseInformation,
      inputServers: request.inputServers,
      preferredRegion: "us-east-2",
    }),
    /unreachable on both\s+endpoints.*network down.*refusing to price dedicated hosts/s
  );
});

test("the client times out instead of returning a layout that never finished", async () => {
  const raw = probe.rawCases["c5d_1x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const client = new DedicatedHostJobClient({
    endpoints: { primary: "primary", failover: "failover" },
    transport: async (url) => {
      if (url === "primary" || url === "failover") return raw.createResponse;
      if (url.endsWith("/batch")) return raw.batchResponse;
      if (url.endsWith("/start")) return raw.startResponse;
      if (url.endsWith("/describe")) return { JobStatus: "CREATED" };
      throw new Error("list must not run");
    },
    sessionId: () => "session-1",
    sleep: async () => {},
    pollIntervalMs: 0,
    maxPolls: 2,
  });
  await assert.rejects(
    client.run({
      licenseInformation: request.licenseInformation,
      inputServers: request.inputServers,
      preferredRegion: "us-east-2",
    }),
    /did not finish after 2 polls/
  );
});

test("the client refuses a batch the job did not fully accept", async () => {
  const raw = probe.rawCases["c5d_1x_2vCPU_4GB"]!;
  const request = buildDedicatedHostRequest(uploadRows(raw));
  const client = new DedicatedHostJobClient({
    endpoints: { primary: "primary", failover: "failover" },
    transport: async (url) => {
      if (url === "primary" || url === "failover") return raw.createResponse;
      if (url.endsWith("/batch")) return { FailedServers: ["server-0"] };
      throw new Error("start must not run");
    },
    sessionId: () => "session-1",
    sleep: async () => {},
  });
  await assert.rejects(
    client.run({
      licenseInformation: request.licenseInformation,
      inputServers: request.inputServers,
      preferredRegion: "us-east-2",
    }),
    /rejected 1 server/
  );
});

/* ------------------------------------------------------------------ *
 * the response mapping (recorded job responses)
 * ------------------------------------------------------------------ */

test("maps every recorded job response the way Sa does", () => {
  const expected: Record<
    string,
    Array<{ family: string; licenseCount: number; instances: number; unused: number; used: number }>
  > = {
    c5d_1x_2vCPU_4GB: [{ family: "c5d", licenseCount: 38, instances: 1, unused: 70, used: 2 }],
    c5d_1x_4vCPU_16GB: [{ family: "c5d", licenseCount: 44, instances: 1, unused: 64, used: 4 }],
    z1d_1x_4vCPU_256GB: [{ family: "z1d", licenseCount: 72, instances: 1, unused: 0, used: 4 }],
    c5d_5x_2vCPU_4GB: [{ family: "c5d", licenseCount: 118, instances: 5, unused: 62, used: 10 }],
    mix_c5d_m6a: [
      { family: "m6a", licenseCount: 288, instances: 1, unused: 0, used: 192 },
      { family: "c5d", licenseCount: 38, instances: 1, unused: 70, used: 2 },
    ],
    sql_ent_3x_2vCPU_4GB: [{ family: "c5d", licenseCount: 108, instances: 3, unused: 66, used: 6 }],
    win_dc_3x_2vCPU_4GB: [{ family: "c5d", licenseCount: 42, instances: 3, unused: 66, used: 6 }],
  };
  for (const [name, raw] of Object.entries(probe.rawCases)) {
    const request = buildDedicatedHostRequest(uploadRows(raw));
    const mapped = mapDedicatedHostRecommendations(
      raw.listResponse.DedicatedHostRecommendationSummaryList,
      request.machineSpecs
    );
    const rows = expected[name];
    assert.ok(rows, `${name}: expected rows`);
    assert.equal(mapped.dedicatedHostReviewTableItems.length, rows.length, name);
    for (const [index, row] of rows.entries()) {
      const mappedRow = mapped.dedicatedHostReviewTableItems[index]!;
      assert.equal(mappedRow.id, index);
      assert.equal(mappedRow.description, `Host ${index + 1}`);
      assert.equal(mappedRow.hostFamily, row.family);
      assert.equal(mappedRow.licenseCount, row.licenseCount);
      assert.equal(mappedRow.instances, row.instances);
      assert.equal(mappedRow.unusedVCPUs, row.unused);
      assert.equal(mappedRow.usedVCPUs, row.used);
      assert.equal(mapped.hostToServersMapping[String(index)]!.length, row.instances);
    }
  }

  const five = workflowFor(probe.rawCases["c5d_5x_2vCPU_4GB"]!);
  assert.deepEqual(five.hostToServersMapping, {
    "0": ["server-0", "server-1", "server-2", "server-3", "server-4"],
  });
  assert.deepEqual(five.hostToLicensesMapping["0"], [
    { licenseType: "SQL SERVER STANDARD", licenseVersion: "SQL_SERVER_STANDARD_2019", licenseCount: 10 },
    {
      licenseType: "WINDOWS SERVER STANDARD",
      licenseVersion: "WINDOWS_SERVER_STANDARD_2019",
      licenseCount: 108,
    },
  ]);
  assert.equal(five.machineSpecs["server-0"]!.instanceType, "c5d.large");
  assert.equal(five.machineSpecs["server-0"]!.vCPU, 2);
});

test("the mapped review rows keep live's usedVCPUs / usedCapacity oddities", () => {
  // 4 vCPU / 16 GB matches c5d.2xlarge (8 vCPU) on a 72 vCPU host, but the
  // review row prints the requested 4 vCPU and 100 - 88.89.
  const four = workflowFor(probe.rawCases["c5d_1x_4vCPU_16GB"]!);
  const row = four.recommendationResult[0]!;
  assert.equal(row.usedVCPUs, 4);
  assert.equal(row.unusedVCPUs, 64);
  assert.equal(row.usedCapacity, 100 - 88.89);
});

/* ------------------------------------------------------------------ *
 * capacity arithmetic from the recorded fixtures
 * ------------------------------------------------------------------ */

test("the proved capacity rule reproduces every recorded single-machine row", () => {
  let checked = 0;
  for (const row of probe.singleMachineMapping) {
    const record = probe.hostFamilies[row.hostFamily];
    if (!record || row.matchedInstanceTypes.length === 0) continue;
    const capacity = dedicatedHostCapacity(record.vcpu, [row.matchedVcpu]);
    assert.equal(
      capacity.unallocatedVirtualCores,
      row.unallocated,
      `${row.requestVcpu}/${row.requestMemoryGB} ${row.hostFamily}`
    );
    assert.equal(round2(capacity.unallocatedVirtualCoresPercentage), row.unallocatedPct);
    checked += 1;
  }
  assert.equal(checked, 31);
});

test("the capacity and licence arithmetic reproduce every grouping fixture", () => {
  for (const grouping of probe.grouping) {
    for (const host of grouping.hosts) {
      const record = probe.hostFamilies[host.family];
      assert.ok(record, `${grouping.case}: host family ${host.family}`);
      const matched = host.instances.map((type) => {
        const vcpu = instanceVcpu.get(type);
        assert.ok(vcpu !== undefined, `${grouping.case}: vCPU for ${type}`);
        return vcpu;
      });
      const capacity = dedicatedHostCapacity(record.vcpu, matched);
      assert.equal(
        capacity.unallocatedVirtualCores,
        host.unallocated,
        `${grouping.case} ${host.family}`
      );
      if (host.sqlStandard !== undefined || host.windowsStandard !== undefined) {
        const licences = dedicatedHostLicences(
          record.cores,
          host.instances.map((type) => ({
            virtualCores: instanceVcpu.get(type)!,
            operatingSystem: "Windows Server Standard 2019",
            sqlEdition: "SQL Server Standard 2019",
          }))
        );
        assert.equal(licences.sqlStandard, host.sqlStandard, `${grouping.case} SQL Standard`);
        assert.equal(
          licences.windowsStandard,
          host.windowsStandard,
          `${grouping.case} Windows Standard`
        );
        assert.equal(licences.total, (host.sqlStandard ?? 0) + (host.windowsStandard ?? 0));
      }
    }
  }
});

/* ------------------------------------------------------------------ *
 * licence arithmetic from the recorded examples
 * ------------------------------------------------------------------ */

test("the proved licence rules reproduce the recorded examples", () => {
  const server = (
    count: number,
    virtualCores: number,
    operatingSystem = "Windows Server Standard 2019",
    sqlEdition = "SQL Server Standard 2019"
  ) =>
    Array.from({ length: count }, () => ({ virtualCores, operatingSystem, sqlEdition }));
  const cores = (family: string): number => probe.hostFamilies[family]!.cores;

  const cases: Array<{
    name: string;
    family: string;
    servers: ReturnType<typeof server>;
    expected: {
      sqlStandard?: number;
      sqlEnterprise?: number;
      windowsStandard?: number;
      windowsDatacenter?: number;
      total: number;
    };
  }> = [
    {
      name: "1 server c5d 2vCPU/4GB",
      family: "c5d",
      servers: server(1, 2),
      expected: { sqlStandard: 2, windowsStandard: 36, total: 38 },
    },
    {
      name: "1 server c5d 4vCPU/16GB",
      family: "c5d",
      servers: server(1, 8),
      expected: { sqlStandard: 8, windowsStandard: 36, total: 44 },
    },
    {
      name: "5 servers c5d 2vCPU/4GB",
      family: "c5d",
      servers: server(5, 2),
      expected: { sqlStandard: 10, windowsStandard: 108, total: 118 },
    },
    {
      name: "36 servers c5d 2vCPU/4GB",
      family: "c5d",
      servers: server(36, 2),
      expected: { sqlStandard: 72, windowsStandard: 648, total: 720 },
    },
    {
      name: "1 server z1d 4vCPU/256GB",
      family: "z1d",
      servers: server(1, 48),
      expected: { sqlStandard: 48, windowsStandard: 24, total: 72 },
    },
    {
      name: "3 servers SQL Enterprise",
      family: "c5d",
      servers: server(3, 2, "Windows Server Standard 2019", "SQL Server Enterprise 2019"),
      expected: { sqlEnterprise: 36, windowsStandard: 72, total: 108 },
    },
    {
      name: "3 servers Windows Datacenter",
      family: "c5d",
      servers: server(3, 2, "Windows Server Datacenter 2019"),
      expected: { sqlStandard: 6, windowsDatacenter: 36, total: 42 },
    },
    {
      name: "2 Windows Standard + 2 Windows Datacenter",
      family: "c5d",
      servers: [
        ...server(2, 2),
        ...server(2, 2, "Windows Server Datacenter 2019"),
      ],
      expected: { sqlStandard: 8, windowsStandard: 0, windowsDatacenter: 36, total: 44 },
    },
    {
      name: "2 SQL Standard + 2 SQL Enterprise",
      family: "c5d",
      servers: [
        ...server(2, 2),
        ...server(2, 2, "Windows Server Standard 2019", "SQL Server Enterprise 2019"),
      ],
      expected: { sqlStandard: 0, sqlEnterprise: 36, windowsStandard: 72, total: 108 },
    },
    {
      name: "2 Linux + 1 Windows Standard",
      family: "c5d",
      servers: [
        ...server(2, 2, "Linux", "--"),
        ...server(1, 2),
      ],
      expected: { sqlStandard: 2, windowsStandard: 36, total: 38 },
    },
  ];

  for (const entry of cases) {
    const licences = dedicatedHostLicences(cores(entry.family), entry.servers);
    assert.equal(licences.sqlStandard, entry.expected.sqlStandard ?? 0, `${entry.name} SQL Standard`);
    assert.equal(
      licences.sqlEnterprise,
      entry.expected.sqlEnterprise ?? 0,
      `${entry.name} SQL Enterprise`
    );
    assert.equal(licences.sqlWeb, 0, `${entry.name} SQL Web`);
    assert.equal(
      licences.windowsStandard,
      entry.expected.windowsStandard ?? 0,
      `${entry.name} Windows Standard`
    );
    assert.equal(
      licences.windowsDatacenter,
      entry.expected.windowsDatacenter ?? 0,
      `${entry.name} Windows Datacenter`
    );
    assert.equal(licences.total, entry.expected.total, `${entry.name} total`);
  }
});

test("the licence summaries sum the mapped job response", () => {
  const five = workflowFor(probe.rawCases["c5d_5x_2vCPU_4GB"]!);
  assert.deepEqual(dedicatedHostSqlSummary(five.hostToLicensesMapping), {
    enterprise: 0,
    standard: 10,
    web: 0,
  });
  assert.deepEqual(dedicatedHostWindowsSummary(five.hostToLicensesMapping), {
    standard: 108,
    datacenter: 0,
  });

  const mix = workflowFor(probe.rawCases["mix_c5d_m6a"]!);
  assert.equal(dedicatedHostSqlSummary(mix.hostToLicensesMapping).standard, 194);
  assert.equal(dedicatedHostWindowsSummary(mix.hostToLicensesMapping).standard, 132);

  const enterprise = workflowFor(probe.rawCases["sql_ent_3x_2vCPU_4GB"]!);
  assert.deepEqual(dedicatedHostSqlSummary(enterprise.hostToLicensesMapping), {
    enterprise: 36,
    standard: 0,
    web: 0,
  });
  assert.equal(dedicatedHostWindowsSummary(enterprise.hostToLicensesMapping).standard, 72);

  const datacenter = workflowFor(probe.rawCases["win_dc_3x_2vCPU_4GB"]!);
  assert.deepEqual(dedicatedHostSqlSummary(datacenter.hostToLicensesMapping), {
    enterprise: 0,
    standard: 6,
    web: 0,
  });
  assert.deepEqual(dedicatedHostWindowsSummary(datacenter.hostToLicensesMapping), {
    standard: 0,
    datacenter: 36,
  });

  assert.equal(sumDedicatedHostLicences(undefined, "SQL SERVER STANDARD"), 0);
  assert.equal(sumDedicatedHostLicences({}, "SQL SERVER STANDARD"), 0);
});

/* ------------------------------------------------------------------ *
 * cost rows from the recorded prices
 * ------------------------------------------------------------------ */

function manualWorkflow(family: string, instanceType: string, requestedVcpu: number): DedicatedHostWorkflowValue {
  return dedicatedHostWorkflow(
    mapDedicatedHostRecommendations(
      [
        {
          DedicatedHostInstanceFamily: family,
          DedicatedHostLicenseInformation: [
            { LicenseCount: 64, LicenseProvider: "CUSTOMER", LicensedSoftware: "SQL_SERVER_STANDARD_2019" },
            { LicenseCount: 48, LicenseProvider: "CUSTOMER", LicensedSoftware: "WINDOWS_SERVER_STANDARD_2019" },
          ],
          ServerMatches: [{ InstanceType: instanceType, ServerId: "server-0" }],
          UnallocatedVirtualCores: 32,
          UnallocatedVirtualCoresPercentage: 33.33,
        },
      ],
      {
        "server-0": {
          id: 0,
          machineSpecification: "srv",
          operatingSystem: "Windows Server Standard 2019",
          sqlEdition: "SQL Server Standard 2019",
          vCPU: requestedVcpu,
          memoryGiB: 256,
          quantity: 1,
        },
      }
    )
  );
}

test("the cost rows reproduce the recorded live prices", () => {
  const cases: Array<{
    name: string;
    workflow: DedicatedHostWorkflowValue;
    families: string[];
    plan: DedicatedHostPlan;
    includeInstanceFee: boolean;
    monthly: number;
    first12: number;
    hourly?: number;
    upfront?: number;
  }> = [
    {
      name: probe.costRows[0]!.case,
      workflow: workflowFor(probe.rawCases["c5d_1x_2vCPU_4GB"]!),
      families: ["c5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 1815.51,
      first12: 21786.12,
      hourly: 2.49,
    },
    {
      name: probe.costRows[1]!.case,
      workflow: workflowFor(probe.rawCases["c5d_1x_4vCPU_16GB"]!),
      families: ["c5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 2016.99,
      first12: 24203.88,
      hourly: 2.76,
    },
    {
      name: probe.costRows[2]!.case,
      workflow: workflowFor(probe.rawCases["c5d_5x_2vCPU_4GB"]!),
      families: ["c5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 2084.15,
      first12: 25009.8,
      hourly: 2.86,
    },
    {
      name: probe.costRows[3]!.case,
      workflow: workflowFor(probe.rawCases["z1d_1x_4vCPU_256GB"]!),
      families: ["z1d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 3870.46,
      first12: 46445.52,
      hourly: 5.3,
    },
    {
      name: probe.costRows[4]!.case,
      workflow: workflowFor(probe.rawCases["z1d_1x_4vCPU_256GB"]!),
      families: ["z1d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: false,
      monthly: 2258.62,
      first12: 27103.44,
      hourly: 3.09,
    },
    {
      name: probe.costRows[5]!.case,
      workflow: workflowFor(probe.rawCases["z1d_1x_4vCPU_256GB"]!),
      families: ["z1d"],
      plan: { model: "reserved", term: "3yr", payment: "AllUpfront" },
      includeInstanceFee: true,
      monthly: 0,
      first12: 104343.24,
      hourly: 0,
      upfront: 104343.24,
    },
    {
      name: probe.costRows[6]!.case,
      workflow: workflowFor(probe.rawCases["mix_c5d_m6a"]!),
      families: ["m6a", "c5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 12668.42,
      first12: 130234.92 + 21786.12,
      hourly: 14.87,
    },
    {
      name: probe.costRows[7]!.case,
      workflow: manualWorkflow("m5d", "m5d.16xlarge", 64),
      families: ["m5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 2744.07,
      first12: 32928.84,
      hourly: 3.76,
    },
    {
      name: probe.costRows[8]!.case,
      workflow: manualWorkflow("r5d", "r5d.16xlarge", 64),
      families: ["r5d"],
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
      monthly: 3496.7,
      first12: 41960.4,
      hourly: 4.79,
    },
  ];

  for (const entry of cases) {
    const prices = pricesFor(entry.families, entry.plan);
    const { rows } = dedicatedHostCostRows({
      workflow: entry.workflow,
      plan: entry.plan,
      prices,
      includeInstanceFee: entry.includeInstanceFee,
    });
    assert.equal(rows.length, entry.workflow.recommendationResult.length, `${entry.name} rows`);
    const totals = sumDedicatedHostCosts(rows);
    assert.equal(totals.totalCostMonthly, entry.monthly, `${entry.name} monthly`);
    assert.equal(totals.totalCostUpfront, entry.upfront ?? 0, `${entry.name} upfront`);
    assert.equal(
      round2(rows.reduce((sum, row) => sum + dedicatedHostFirst12Months(row), 0)),
      round2(entry.first12),
      `${entry.name} first 12`
    );
    if (entry.hourly !== undefined) {
      assert.equal(round2(rows[0]!.HourlyCost), entry.hourly, `${entry.name} hourly`);
    }
    if (entry.upfront !== undefined) {
      assert.equal(rows[0]!.UpfrontCost, entry.upfront, `${entry.name} row upfront`);
      assert.equal(rows[0]!.MonthlyCost, 0, `${entry.name} row monthly`);
    }
  }
});

test("a missing host price refuses instead of zeroing the host line", () => {
  const workflow = workflowFor(probe.rawCases["c5d_1x_2vCPU_4GB"]!);
  assert.throws(
    () =>
      dedicatedHostCostRows({
        workflow,
        plan: RESERVED_1YR_NO_UPFRONT,
        prices: { hostRates: new Map(), instanceRates: INSTANCE_RATES },
        includeInstanceFee: true,
      }),
    /no dedicatedhost-calc price for host family "c5d".*refusing to price the host at zero/s
  );
});

test("Partial Upfront uses the file's hourly and upfront as given", () => {
  const workflow = workflowFor(probe.rawCases["c5d_1x_2vCPU_4GB"]!);
  const plan: DedicatedHostPlan = { model: "reserved", term: "1yr", payment: "PartialUpfront" };
  const { rows } = dedicatedHostCostRows({
    workflow,
    plan,
    prices: {
      hostRates: new Map([["c5d", { hourly: 1.14, upfront: 9991 }]]),
      instanceRates: INSTANCE_RATES,
    },
    includeInstanceFee: true,
  });
  assert.equal(rows[0]!.HourlyCost, 1.14 + 0.092);
  assert.equal(rows[0]!.UpfrontCost, 9991);
  assert.equal(rows[0]!.MonthlyCost, 730 * (1.14 + 0.092));
});

test("the Windows licence-included instance fee gate matches live Ma", () => {
  assert.equal(dedicatedHostInstanceFeeIncluded(false, true, "before"), true);
  assert.equal(dedicatedHostInstanceFeeIncluded(false, true, null), true);
  assert.equal(dedicatedHostInstanceFeeIncluded(true, true, "before"), false);
  assert.equal(dedicatedHostInstanceFeeIncluded(true, true, "after"), true);
  assert.equal(dedicatedHostInstanceFeeIncluded(true, true, "unsure"), true);
  assert.equal(dedicatedHostInstanceFeeIncluded(true, false, "after"), false);
  assert.equal(dedicatedHostInstanceFeeIncluded(false, false, "after"), false);
});

test("the dedicated plan refuses Savings Plans and keeps On-Demand No Upfront", () => {
  assert.deepEqual(dedicatedHostPlan({ model: "reserved", term: "3yr", payment: "AllUpfront" }), {
    model: "reserved",
    term: "3yr",
    payment: "AllUpfront",
  });
  assert.deepEqual(dedicatedHostPlan({ model: "ondemand", term: "3yr", payment: "AllUpfront" }), {
    model: "ondemand",
    term: "3yr",
    payment: "NoUpfront",
  });
  for (const model of ["computeSavings", "instanceSavings"]) {
    assert.throws(
      () => dedicatedHostPlan({ model, term: "1yr", payment: "NoUpfront" }),
      /does not price .* plans/
    );
  }
});

/* ------------------------------------------------------------------ *
 * upload parsing
 * ------------------------------------------------------------------ */

test("the CSV upload parses the probe's template, including a trailing newline", () => {
  const csv =
    "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
    "srv,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1\n";
  const rows = parseDedicatedHostUpload(csv);
  assert.deepEqual(rows, [
    {
      machineSpecification: "srv",
      operatingSystem: "Windows Server Standard 2019",
      sqlEdition: "SQL Server Standard 2019",
      vCPU: 2,
      memoryGiB: 4,
      quantity: 1,
    },
  ]);
});

test("the upload rejects SQL Server Web and unsupported editions", () => {
  for (const sql of ["SQL Server Web 2019", "SQL Server Developer 2019"]) {
    assert.throws(
      () =>
        parseDedicatedHostUpload([
          {
            machineSpecification: "srv",
            operatingSystem: "Windows Server Standard 2019",
            sqlEdition: sql,
            vCPU: 2,
            memoryGiB: 4,
            quantity: 1,
          },
        ]),
      /unsupported SQL edition/
    );
  }
  assert.throws(
    () =>
      parseDedicatedHostUpload(
        "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
          "srv,Solaris,--,2,4,1"
      ),
    /unsupported OS edition/
  );
});

test("the upload refuses more than 3000 expanded servers", () => {
  assert.throws(
    () =>
      parseDedicatedHostUpload([
        {
          machineSpecification: "srv",
          operatingSystem: "Linux",
          sqlEdition: "--",
          vCPU: 2,
          memoryGiB: 4,
          quantity: 3000,
        },
        {
          machineSpecification: "srv2",
          operatingSystem: "Linux",
          sqlEdition: "--",
          vCPU: 2,
          memoryGiB: 4,
          quantity: 1,
        },
      ]),
    /at most 3000/
  );
});

/* ------------------------------------------------------------------ *
 * prefetch orchestration, offline through the test seams
 * ------------------------------------------------------------------ */

const DEDICATED_LICENSE: WindowsLicenseState = {
  checkedStates: { bringWindowsLicense: false, bringSQLLicense: true, haveSoftwareAssurance: false },
  bringWindowsLicense: false,
  bringSQLLicense: true,
  haveSoftwareAssurance: false,
  windowsLicensePurchaseDate: null,
  sqlLicensePurchaseDate: "before",
};

test("prepareDedicatedHosts runs the job once and prices the recorded rows", async () => {
  const raw = probe.rawCases["c5d_5x_2vCPU_4GB"]!;
  const seen: string[] = [];
  const jobClient: DedicatedHostJobRunner = {
    async run(input) {
      seen.push(`servers=${input.inputServers.length} region=${input.preferredRegion}`);
      return {
        hosts: raw.listResponse.DedicatedHostRecommendationSummaryList,
        describe: raw.describeResponse,
        jobId: raw.createResponse.DedicatedHostJobId,
        endpoint: "recorded",
      };
    },
  };
  const prefetch = await prepareDedicatedHosts({
    overrides: {
      bulkUploadTable:
        "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
        "srv,Windows Server Standard 2019,SQL Server Standard 2019,2,4,5",
    },
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    plan: RESERVED_1YR_NO_UPFRONT,
    license: DEDICATED_LICENSE,
    jobClient,
    priceLoader: async ({ families }) => pricesFor(families, RESERVED_1YR_NO_UPFRONT),
  });

  assert.deepEqual(seen, ["servers=5 region=us-east-2"]);
  assert.equal(prefetch.workflow.recommendationResult.length, 1);
  assert.equal(prefetch.workflow.recommendationResult[0]!.licenseCount, 118);
  assert.equal(prefetch.workflow.recommendationResult[0]!.hostFamily, "c5d");
  assert.equal(prefetch.costTableItems.length, 1);
  assert.equal(sumDedicatedHostCosts(prefetch.costTableItems).totalCostMonthly, 2084.15);
  assert.equal(prefetch.includeInstanceFee, true);
  assert.deepEqual(prefetch.workflow.hostToLicensesMapping["0"], [
    { licenseType: "SQL SERVER STANDARD", licenseVersion: "SQL_SERVER_STANDARD_2019", licenseCount: 10 },
    {
      licenseType: "WINDOWS SERVER STANDARD",
      licenseVersion: "WINDOWS_SERVER_STANDARD_2019",
      licenseCount: 108,
    },
  ]);
});

test("the saved allText is the upload without a trailing newline", async () => {
  // Live stores the file text in `allText` and re-parses it on rehydration; its
  // parser splits on "\n" and dies on the blank final row, which is why a CSV
  // with a trailing newline crashes the page (probe uploadShape.liveUiTrap) and
  // why the saved text must not keep one.
  const csv =
    "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
    "srv,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1\n";
  const raw = probe.rawCases["c5d_5x_2vCPU_4GB"]!;
  const prefetch = await prepareDedicatedHosts({
    overrides: { bulkUploadTable: csv },
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    plan: RESERVED_1YR_NO_UPFRONT,
    license: DEDICATED_LICENSE,
    jobClient: {
      async run() {
        return {
          hosts: raw.listResponse.DedicatedHostRecommendationSummaryList,
          describe: raw.describeResponse,
          jobId: raw.createResponse.DedicatedHostJobId,
          endpoint: "recorded",
        };
      },
    },
    priceLoader: async ({ families }) => pricesFor(families, RESERVED_1YR_NO_UPFRONT),
  });
  assert.equal(
    prefetch.allText,
    "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
      "srv,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1"
  );
  assert.ok(!prefetch.allText!.endsWith("\n"));
});

test("a structured upload is saved as the equivalent CSV text", async () => {
  const raw = probe.rawCases["c5d_5x_2vCPU_4GB"]!;
  const prefetch = await prepareDedicatedHosts({
    overrides: {
      bulkUploadTable: [
        {
          machineSpecification: "srv",
          operatingSystem: "Windows Server Standard 2019",
          sqlEdition: "SQL Server Standard 2019",
          vCPU: 2,
          memoryGiB: 4,
          quantity: 1,
        },
      ],
    },
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    plan: RESERVED_1YR_NO_UPFRONT,
    license: DEDICATED_LICENSE,
    jobClient: {
      async run() {
        return {
          hosts: raw.listResponse.DedicatedHostRecommendationSummaryList,
          describe: raw.describeResponse,
          jobId: raw.createResponse.DedicatedHostJobId,
          endpoint: "recorded",
        };
      },
    },
    priceLoader: async ({ families }) => pricesFor(families, RESERVED_1YR_NO_UPFRONT),
  });
  assert.equal(
    prefetch.allText,
    "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
      "srv,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1"
  );
});

test("an empty upload never starts the job and prices nothing", async () => {
  const prefetch = await prepareDedicatedHosts({
    overrides: {},
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    plan: RESERVED_1YR_NO_UPFRONT,
    license: DEDICATED_LICENSE,
    jobClient: {
      async run() {
        throw new Error("the job must not run without an upload");
      },
    },
  });
  assert.deepEqual(prefetch.workflow.recommendationResult, []);
  assert.deepEqual(prefetch.costTableItems, []);
  assert.deepEqual(prefetch.pricingMap, {});
});

test("prepareDedicatedHosts propagates a job failure instead of returning an empty layout", async () => {
  await assert.rejects(
    prepareDedicatedHosts({
      overrides: {
        bulkUploadTable: [
          {
            machineSpecification: "srv",
            operatingSystem: "Windows Server Standard 2019",
            sqlEdition: "SQL Server Standard 2019",
            vCPU: 2,
            memoryGiB: 4,
            quantity: 1,
          },
        ],
      },
      regionCode: "us-east-2",
      regionName: "US East (Ohio)",
      plan: RESERVED_1YR_NO_UPFRONT,
      license: DEDICATED_LICENSE,
      jobClient: {
        async run() {
          throw new Error("the job is unreachable");
        },
      },
    }),
    /the job is unreachable/
  );
});

/* ------------------------------------------------------------------ *
 * the five components through the engine
 * ------------------------------------------------------------------ */

const STRATEGY: Component = {
  type: "input",
  subType: "pricingStrategy",
  id: "pricingStrategyDedicatedHosts",
  radioGroups: [
    {
      label: "Pricing model",
      value: "model",
      defaultOption: "reserved",
      options: [
        { label: "Standard Reserved Instances", value: "reserved" },
        { label: "On-Demand Instances", value: "ondemand" },
      ],
    },
    {
      label: "Reservation term",
      value: "term",
      defaultOption: "1yr",
      options: [
        { label: "1 Year", value: "1yr" },
        { label: "3 Year", value: "3yr" },
      ],
    },
    {
      label: "Payment options",
      value: "options",
      defaultOption: "NoUpfront",
      options: [
        { label: "No Upfront", value: "NoUpfront" },
        { label: "Full Upfront", value: "AllUpfront" },
      ],
    },
  ],
};

const REVIEW: Component = {
  type: "input",
  subType: "dedicatedHostsReviewTable",
  id: "dedicatedHostsReviewTable",
};

const COST: Component = {
  type: "input",
  subType: "dedicatedHostsCostTable",
  id: "DedicatedHostsCostTable",
};

const MATHS: Component = {
  type: "maths",
  subType: "dedicatedHostsMath",
  id: "dedicatedHostsMath",
};

const MONTHLY_DISPLAY: Component = {
  type: "display",
  subType: "priceDisplay",
  id: "totalMonthlyDedicatedHostsPriceDisplay",
  subTotalRefer: "totalMonthlyDedicatedHostsPrice",
  costType: "Monthly",
  label: "Dedicated Hosts",
  decimalPlaces: 2,
};

const UPFRONT_DISPLAY: Component = {
  type: "display",
  subType: "priceDisplay",
  id: "totalUpfrontDedicatedHostsPriceDisplay",
  subTotalRefer: "totalUpfrontDedicatedHostsPrice",
  costType: "Upfront",
  label: "Dedicated Hosts",
  decimalPlaces: 2,
};

const SQL_SUMMARY: Component = { type: "input", subType: "sqlSummary", id: "sqlSummary" };
const WINDOWS_SUMMARY: Component = { type: "input", subType: "windowsSummary", id: "windowsSummary" };

const TEMPLATE: Template = {
  id: "sharedTenancy",
  cards: [
    {
      title: "Dedicated Hosts Review",
      inputSection: { components: [REVIEW] },
    },
    {
      title: "Pricing strategy",
      inputSection: { components: [STRATEGY] },
    },
    {
      title: "Dedicated Host Costs",
      inputSection: { components: [COST] },
      mathsSection: [
        { components: [MATHS, MONTHLY_DISPLAY, UPFRONT_DISPLAY] },
      ],
    },
    {
      title: "License(s) Summary",
      inputSection: { components: [SQL_SUMMARY, WINDOWS_SUMMARY] },
    },
  ],
};

const DEFINITION = {
  serviceCode: "windowsWorkloads",
  version: "1.0.35",
  templates: [],
  mappingDefinitions: [],
} as unknown as ServiceDefinition;

function dedicatedPrefetch(): WindowsPrefetch {
  const workflow = workflowFor(probe.rawCases["c5d_5x_2vCPU_4GB"]!);
  const { rows, pricingMap } = dedicatedHostCostRows({
    workflow,
    plan: RESERVED_1YR_NO_UPFRONT,
    prices: pricesFor(["c5d"], RESERVED_1YR_NO_UPFRONT),
    includeInstanceFee: true,
  });
  return {
    workflow: "dedicated",
    machineIds: ["m1"],
    machines: new Map(),
    priceByOs: new Map(),
    navigator: new Map(),
    strategy: {
      attributeId: "standard:1yr:NoUpfront",
      model: "reserved",
      term: "1yr",
      payment: "NoUpfront",
    },
    license: DEDICATED_LICENSE,
    filteredInstances: [],
    template: TEMPLATE,
    overrides: {},
    dedicated: {
      workflow,
      costTableItems: rows,
      pricingMap,
      plan: RESERVED_1YR_NO_UPFRONT,
      includeInstanceFee: true,
    },
  };
}

function evaluateDedicated(prefetch: WindowsPrefetch) {
  return evaluateTemplate({
    definition: DEFINITION,
    template: TEMPLATE,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({}),
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
    windows: prefetch,
  });
}

test("the five dedicated components evaluate from the prefetched job layout", () => {
  const evaluated = evaluateDedicated(dedicatedPrefetch());
  const workflow = evaluated.values.get("dhRecommendationWorkflow") as DedicatedHostWorkflowValue;
  assert.equal(workflow.recommendationResult[0]!.hostFamily, "c5d");
  assert.equal(workflow.recommendationResult[0]!.licenseCount, 118);
  assert.deepEqual(evaluated.values.get("sqlSummary"), {
    enterprise: 0,
    standard: 10,
    web: 0,
  });
  assert.deepEqual(evaluated.values.get("windowsSummary"), {
    standard: 108,
    datacenter: 0,
  });
  assert.deepEqual(evaluated.values.get("dedicatedHostsMath"), {
    totalCostMonthly: 2084.15,
    totalCostUpfront: 0,
  });
  assert.equal(evaluated.values.get("totalMonthlyDedicatedHostsPrice"), 2084.15);
  assert.equal(evaluated.serviceCost.monthly, 2084.15);
  const costRows = evaluated.calculationComponents["dhCostTableAllItems"]!
    .value as unknown as Array<Record<string, number | string>>;
  assert.equal(costRows.length, 1);
  assert.equal(costRows[0]!["HostFamily"], "c5d");
  assert.equal(costRows[0]!["DH"], "Host 1");
  assert.equal(round2(Number(costRows[0]!["InstanceHourlyCost"])), 0.46);
  assert.equal(costRows[0]!["HostHourlyCost"], 2.395);
  assert.equal(round2(Number(costRows[0]!["HourlyCost"])), 2.86);
  assert.equal(round2(Number(costRows[0]!["MonthlyCost"])), 2084.15);
  assert.equal(
    (evaluated.calculationComponents["dhRecommendationWorkflow"]!.value as DedicatedHostWorkflowValue)
      .recommendationResult[0]!.licenseCount,
    118
  );
});

test("a dedicated component without the job layout fails closed", () => {
  const prefetch = { ...dedicatedPrefetch(), dedicated: undefined };
  for (const subType of [
    "dedicatedHostsReviewTable",
    "dedicatedHostsCostTable",
    "sqlSummary",
    "windowsSummary",
  ]) {
    assert.throws(
      () =>
        evaluateInput(
          { type: "input", subType, id: subType },
          {
            serviceCode: "windowsWorkloads",
            templateId: "sharedTenancy",
            overrides: {},
            regionName: "US East (Ohio)",
            prices: resolverFor({}),
            ...regionMaps(),
            columnForms: new Map(),
            windows: prefetch,
          }
        ),
      /needs the WSPCDedicatedHost recommendation job/
    );
  }
  // The review table is the first card, so it refuses before the maths runs.
  assert.throws(
    () => evaluateDedicated(prefetch),
    /needs the WSPCDedicatedHost recommendation job/
  );
});

/* ------------------------------------------------------------------ *
 * live check (skipped unless deliberately enabled)
 * ------------------------------------------------------------------ */

test(
  "live: the public job still answers and maps the recorded 5 x 2/4 layout",
  { skip: process.env.DEDICATED_HOST_LIVE !== "1" },
  async () => {
    const raw = probe.rawCases["c5d_5x_2vCPU_4GB"]!;
    const request = buildDedicatedHostRequest(uploadRows(raw));
    const client = new DedicatedHostJobClient();
    const result = await client.run({
      licenseInformation: request.licenseInformation,
      inputServers: request.inputServers,
      preferredRegion: "us-east-2",
    });
    const mapped = mapDedicatedHostRecommendations(result.hosts, request.machineSpecs);
    assert.equal(mapped.dedicatedHostReviewTableItems.length, 1);
    const row = mapped.dedicatedHostReviewTableItems[0]!;
    assert.equal(row.hostFamily, "c5d");
    assert.equal(row.instances, 5);
    assert.equal(row.licenseCount, 118);
    assert.equal(row.usedVCPUs, 10);
    assert.equal(row.unusedVCPUs, 62);

    // The price files answer too: the same case live renders at 2,084.15.
    const { loadDedicatedHostPrices } = await import("../src/data/dedicated-host-pricing.ts");
    const prices = await loadDedicatedHostPrices({
      regionName: "US East (Ohio)",
      families: ["c5d"],
      instanceTypes: ["c5d.large"],
      plan: RESERVED_1YR_NO_UPFRONT,
    });
    assert.equal(prices.hostRates.get("c5d")!.hourly, 2.395);
    assert.equal(prices.instanceRates.get("c5d.large"), 0.092);
    const workflow = dedicatedHostWorkflow(mapped);
    const cost = dedicatedHostCostRows({
      workflow,
      plan: RESERVED_1YR_NO_UPFRONT,
      prices,
      includeInstanceFee: true,
    });
    assert.equal(sumDedicatedHostCosts(cost.rows).totalCostMonthly, 2084.15);
  }
);
