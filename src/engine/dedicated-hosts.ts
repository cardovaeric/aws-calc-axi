/**
 * `windowsWorkloads` dedicated hosts: upload preprocessing, the job response
 * mapping, the proven capacity/licence arithmetic, and the cost rows.
 *
 * The host layout is produced by the server-side `WSPCDedicatedHost` job
 * (`src/data/dedicated-host-job.ts`); this module never guesses one. It
 * reproduces the client side of the bundle exactly:
 *
 * - upload preprocessing `Aa` (bundle 748190): `licenseInformation`,
 *   `inputServers`, `machineSpecs`
 * - job post-processing `Sa` (bundle 740000 -> 746300): the four mapped values
 * - cost table `Ua` (bundle 764473): the per-host row and the totals arithmetic
 * - the pricing strategy / licence gates: `Ma` at 764473
 *
 * The capacity and licence rules are also exported as arithmetic so they can
 * be proved against the probe fixtures independently of the job
 * (`analysis/W18_DEDICATED_HOSTS_PROBE.md` sections 5 and 6).
 */
import type { DedicatedHostRecommendation } from "../data/dedicated-host-job.ts";
import { EngineError } from "./errors.ts";

/** Accepted OS editions, exactly as live validates them (bundle 741300). */
export const DEDICATED_HOST_OS_EDITIONS = [
  "WINDOWS_SERVER_DATACENTER_2019",
  "WINDOWS_SERVER_DATACENTER_2016",
  "WINDOWS_SERVER_DATACENTER_2012",
  "WINDOWS_SERVER_DATACENTER_2008",
  "WINDOWS_SERVER_STANDARD_2019",
  "WINDOWS_SERVER_STANDARD_2016",
  "WINDOWS_SERVER_STANDARD_2012",
  "WINDOWS_SERVER_STANDARD_2008",
  "LINUX",
] as const;

/** Accepted SQL editions. SQL Server Web is rejected, as live rejects it. */
export const DEDICATED_HOST_SQL_EDITIONS = [
  "SQL_SERVER_STANDARD_2019",
  "SQL_SERVER_STANDARD_2017",
  "SQL_SERVER_STANDARD_2016",
  "SQL_SERVER_STANDARD_2014",
  "SQL_SERVER_STANDARD_2012",
  "SQL_SERVER_ENTERPRISE_2019",
  "SQL_SERVER_ENTERPRISE_2017",
  "SQL_SERVER_ENTERPRISE_2016",
  "SQL_SERVER_ENTERPRISE_2014",
  "SQL_SERVER_ENTERPRISE_2012",
  "SQL_SERVER_STANDARD_2008",
  "SQL_SERVER_ENTERPRISE_2008",
  "--",
] as const;

/** The live default licence term (`Aa`, 751500). */
export const DEDICATED_HOST_LICENCE_TERM = {
  LicenseEntitlement: "MICROSOFT_SOFTWARE_ASSURANCE",
  LicenseEffectiveDate: "2019/05/20",
} as const;

const UPLOAD_HEADERS = [
  "Machine Specification",
  "OS Edition",
  "SQL Edition",
  "VCPU",
  "Memory (GB)",
  "Quantity",
] as const;

const HOURS_IN_MONTH = 730;
const MONTHS_IN_YEAR = 12;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Live `t.toUpperCase().replace(/ /g, "_")`. */
export function normalizeDedicatedHostEdition(value: string): string {
  return value.toUpperCase().replace(/ /g, "_");
}

export interface DedicatedHostUploadRow {
  machineSpecification: string;
  operatingSystem: string;
  sqlEdition: string;
  vCPU: number;
  memoryGiB: number;
  quantity: number;
}

function uploadError(problem: string, details: Record<string, unknown> = {}): never {
  throw new EngineError(
    `bulkUploadTable: ${problem}`,
    "VALIDATION_ERROR",
    { componentId: "bulkUploadTable", ...details }
  );
}

function validateRow(row: DedicatedHostUploadRow, position: number): DedicatedHostUploadRow {
  const where = `row ${position}`;
  const machineSpecification = row.machineSpecification.trim();
  if (machineSpecification.length < 1 || machineSpecification.length > 128) {
    uploadError(`${where}: machine specification must be 1 to 128 characters`, { where });
  }
  const operatingSystem = row.operatingSystem.trim();
  const osEdition = normalizeDedicatedHostEdition(operatingSystem);
  if (!(DEDICATED_HOST_OS_EDITIONS as readonly string[]).includes(osEdition)) {
    uploadError(
      `${where}: unsupported OS edition "${row.operatingSystem}" ` +
        `(offered: ${DEDICATED_HOST_OS_EDITIONS.join(", ")})`,
      { where, value: row.operatingSystem }
    );
  }
  const sqlEdition = row.sqlEdition.trim();
  const normalizedSql = normalizeDedicatedHostEdition(sqlEdition);
  if (!(DEDICATED_HOST_SQL_EDITIONS as readonly string[]).includes(normalizedSql)) {
    uploadError(
      `${where}: unsupported SQL edition "${row.sqlEdition}" ` +
        `(offered: ${DEDICATED_HOST_SQL_EDITIONS.join(", ")})`,
      { where, value: row.sqlEdition }
    );
  }
  if (!Number.isInteger(row.vCPU) || row.vCPU < 1 || row.vCPU > 1028) {
    uploadError(`${where}: VCPU must be an integer from 1 to 1028`, { where, value: row.vCPU });
  }
  if (!Number.isFinite(row.memoryGiB) || row.memoryGiB < 0.001 || row.memoryGiB > 1_000_000) {
    uploadError(`${where}: Memory (GB) must be from 0.001 to 1000000`, {
      where,
      value: row.memoryGiB,
    });
  }
  if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 3000) {
    uploadError(`${where}: Quantity must be an integer from 1 to 3000`, {
      where,
      value: row.quantity,
    });
  }
  return {
    machineSpecification,
    operatingSystem,
    sqlEdition,
    vCPU: row.vCPU,
    memoryGiB: row.memoryGiB,
    quantity: row.quantity,
  };
}

/** Split one CSV line, honouring double-quoted fields with `""` escapes. */
function csvFields(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!;
    if (quoted) {
      if (character === '"' && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      fields.push(field);
      field = "";
    } else {
      field += character;
    }
  }
  fields.push(field);
  return fields;
}

function parseCsvUpload(text: string): DedicatedHostUploadRow[] {
  // Live splits on `\n` and keeps the empty final row, which then crashes the
  // page on `OSEdition.toUpperCase()` (W18 section 3, a live defect). The
  // engine drops trailing empty lines instead of reproducing the crash.
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  if (lines.length === 0) return [];
  const headers = csvFields(lines[0]!).map((header) => header.trim());
  if (
    headers.length !== UPLOAD_HEADERS.length ||
    headers.some((header, index) => header !== UPLOAD_HEADERS[index])
  ) {
    uploadError(
      `the CSV header must be "${UPLOAD_HEADERS.join(",")}" (got "${headers.join(",")}")`
    );
  }
  const rows: DedicatedHostUploadRow[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") {
      uploadError(`the CSV has an empty row at line ${index + 1}`);
    }
    const fields = csvFields(line);
    if (fields.length !== UPLOAD_HEADERS.length) {
      uploadError(`line ${index + 1} has ${fields.length} fields, expected 6`);
    }
    const [machine, os, sql, vcpu, memory, quantity] = fields.map((field) => field.trim());
    rows.push({
      machineSpecification: machine ?? "",
      operatingSystem: os ?? "",
      sqlEdition: sql ?? "",
      // Live validates these with parseInt/parseFloat, so "2.9" is accepted as 2.
      vCPU: Number.parseInt(vcpu ?? "", 10),
      memoryGiB: Number.parseFloat(memory ?? ""),
      quantity: Number.parseInt(quantity ?? "", 10),
    });
  }
  return rows;
}

function structuredUpload(value: unknown): DedicatedHostUploadRow[] {
  if (!Array.isArray(value)) {
    uploadError("must be a CSV string or a list of machine rows");
  }
  return value.map((entry, index) => {
    const record = asRecord(entry);
    if (!record) uploadError(`row ${index + 1} must be a mapping`);
    const pick = (...keys: string[]): unknown => {
      for (const key of keys) {
        if (record[key] !== undefined) return record[key];
      }
      return undefined;
    };
    const asString = (raw: unknown): string =>
      typeof raw === "string" ? raw : raw === undefined || raw === null ? "" : String(raw);
    const asNumber = (raw: unknown): number =>
      typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
    return {
      machineSpecification: asString(pick("machineSpecification", "machine", "name")),
      operatingSystem: asString(pick("operatingSystem", "os", "osEdition", "OSEdition")),
      sqlEdition: asString(pick("sqlEdition", "sql", "SQLEdition")),
      vCPU: asNumber(pick("vCPU", "vcpu", "VCPU", "cpu")),
      memoryGiB: asNumber(pick("memoryGiB", "memory", "memoryGB", "memoryGb", "Memory (GB)")),
      quantity: asNumber(pick("quantity", "qty", "Quantity")),
    };
  });
}

/**
 * The bulk upload input: the live CSV text or an equivalent structured list.
 * Every live validation is applied here, including the Web-loses rule.
 */
export function parseDedicatedHostUpload(value: unknown): DedicatedHostUploadRow[] {
  if (value === undefined || value === null) return [];
  const rows = typeof value === "string" ? parseCsvUpload(value) : structuredUpload(value);
  const validated = rows.map((row, index) => validateRow(row, index + 1));
  const total = validated.reduce((sum, row) => sum + row.quantity, 0);
  if (total > 3000) {
    uploadError(`the upload expands to ${total} servers; live allows at most 3000`);
  }
  return validated;
}

/**
 * The CSV text live keeps in `dhRecommendationWorkflow.value.allText`: the
 * upload as the table holds it, header included and with no trailing newline.
 * Live's parser splits on `\n` and validates every row, so a trailing blank
 * row crashes the page on rehydration (probe uploadShape.liveUiTrap); the text
 * this returns is what live can parse again.
 */
export function dedicatedHostUploadText(rows: DedicatedHostUploadRow[]): string {
  const lines = [UPLOAD_HEADERS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.machineSpecification,
        row.operatingSystem,
        row.sqlEdition,
        String(row.vCPU),
        String(row.memoryGiB),
        String(row.quantity),
      ].join(",")
    );
  }
  return lines.join("\n");
}

export interface DedicatedHostMachineSpec {
  id: number;
  machineSpecification: string;
  operatingSystem: string;
  sqlEdition: string;
  vCPU: number;
  memoryGiB: number;
  quantity: number;
  /** Set from the job's `ServerMatches` after the job returns (`Sa`). */
  instanceType?: string;
}

export interface DedicatedHostRequest {
  licenseInformation: Array<{
    LicenseId: string;
    LicensedSoftware: string;
    CustomerLicenseTerm: typeof DEDICATED_HOST_LICENCE_TERM;
  }>;
  inputServers: Array<{
    ServerId: string;
    NumCpus: number;
    MemoryInGB: number;
    ApplicableLicenses: string[];
    Hypervisor: string;
  }>;
  machineSpecs: Record<string, DedicatedHostMachineSpec>;
}

/**
 * Live upload preprocessing (`Aa`, bundle 748190): one licence per distinct
 * edition in first-seen order, one server per expanded quantity, and the
 * `machineSpecs` map keyed `server-N`.
 */
export function buildDedicatedHostRequest(rows: DedicatedHostUploadRow[]): DedicatedHostRequest {
  const licenceIds = new Map<string, string>();
  const inputServers: DedicatedHostRequest["inputServers"] = [];
  const machineSpecs: DedicatedHostRequest["machineSpecs"] = {};
  let serverIndex = 0;

  for (const row of rows) {
    const osEdition = normalizeDedicatedHostEdition(row.operatingSystem);
    const sqlEdition = normalizeDedicatedHostEdition(row.sqlEdition);
    const applicable: string[] = [];
    if (osEdition !== "LINUX") {
      if (!licenceIds.has(osEdition)) licenceIds.set(osEdition, `license-${licenceIds.size}`);
      applicable.push(licenceIds.get(osEdition)!);
    }
    if (sqlEdition !== "--") {
      if (!licenceIds.has(sqlEdition)) licenceIds.set(sqlEdition, `license-${licenceIds.size}`);
      applicable.push(licenceIds.get(sqlEdition)!);
    }
    for (let unit = 0; unit < row.quantity; unit += 1) {
      const serverId = `server-${serverIndex}`;
      machineSpecs[serverId] = {
        id: serverIndex,
        machineSpecification: row.machineSpecification,
        operatingSystem: row.operatingSystem,
        sqlEdition: sqlEdition === "--" ? "-" : row.sqlEdition,
        vCPU: row.vCPU,
        memoryGiB: row.memoryGiB,
        quantity: 1,
      };
      inputServers.push({
        ServerId: serverId,
        NumCpus: row.vCPU,
        MemoryInGB: row.memoryGiB,
        ApplicableLicenses: applicable,
        Hypervisor: "ESXi",
      });
      serverIndex += 1;
    }
  }

  const licenseInformation: DedicatedHostRequest["licenseInformation"] = [];
  for (const [software, id] of licenceIds) {
    licenseInformation.push({
      LicenseId: id,
      LicensedSoftware: software,
      CustomerLicenseTerm: { ...DEDICATED_HOST_LICENCE_TERM },
    });
  }
  return { licenseInformation, inputServers, machineSpecs };
}

export interface DedicatedHostReviewRow {
  id: number;
  hostFamily: string;
  description: string;
  instances: number | undefined;
  licenseCount: number;
  unusedVCPUs: number;
  unusedVCPUsPercentage: number;
  usedVCPUs: number;
  usedCapacity: number;
}

export interface DedicatedHostLicence {
  licenseType: string;
  licenseVersion: string;
  licenseCount: number;
}

export interface DedicatedHostMappedRecommendation {
  /** Live's `dedicatedHostReviewTableItems`; stored as `recommendationResult`. */
  dedicatedHostReviewTableItems: DedicatedHostReviewRow[];
  hostToServersMapping: Record<string, string[]>;
  hostToLicensesMapping: Record<string, DedicatedHostLicence[]>;
  machineSpecs: Record<string, DedicatedHostMachineSpec>;
}

/** The shape the review table's `onChange` stores (`Sa`, 746200). */
export interface DedicatedHostWorkflowValue {
  recommendationResult: DedicatedHostReviewRow[];
  recommendationInProgress: false;
  hostToServersMapping: Record<string, string[]>;
  hostToLicensesMapping: Record<string, DedicatedHostLicence[]>;
  machineSpecs: Record<string, DedicatedHostMachineSpec>;
}

/** One `DedicatedHostRecommendationSummaryList` entry, as the job returns it. */
export type DedicatedHostJobHost = DedicatedHostRecommendation;

/**
 * Live post-processing (`Sa`, bundle 746200): exactly the four mapped values.
 *
 * `usedVCPUs` sums the requested vCPU of the servers on the host
 * (`machineSpecs[serverId].vCPU`), while `usedCapacity` is `100 - percentage`
 * from the job. Both oddities are live behaviour and are reproduced.
 */
export function mapDedicatedHostRecommendations(
  hosts: DedicatedHostJobHost[],
  requestMachineSpecs: Record<string, DedicatedHostMachineSpec>
): DedicatedHostMappedRecommendation {
  // Live mutates the machineSpecs object in place to add each matched
  // instance type. Clone so the request object stays pure.
  const machineSpecs: Record<string, DedicatedHostMachineSpec> = {};
  for (const [serverId, spec] of Object.entries(requestMachineSpecs)) {
    machineSpecs[serverId] = { ...spec };
  }

  const reviewRows: DedicatedHostReviewRow[] = [];
  const hostToServersMapping: Record<string, string[]> = {};
  const hostToLicensesMapping: Record<string, DedicatedHostLicence[]> = {};

  for (const [hostIndex, host] of hosts.entries()) {
    let licenseCount = 0;
    for (const licence of host.DedicatedHostLicenseInformation ?? []) {
      licenseCount += Number(licence.LicenseCount ?? 0);
    }
    const serverIds: string[] = [];
    for (const match of host.ServerMatches ?? []) {
      if (typeof match.ServerId !== "string") continue;
      serverIds.push(match.ServerId);
      const spec = machineSpecs[match.ServerId];
      if (spec && typeof match.InstanceType === "string") {
        spec.instanceType = match.InstanceType;
      }
    }
    hostToServersMapping[String(hostIndex)] = serverIds;
    hostToLicensesMapping[String(hostIndex)] = (host.DedicatedHostLicenseInformation ?? []).map(
      (licence) => {
        const software = String(licence.LicensedSoftware ?? "");
        return {
          licenseType: software.slice(0, Math.max(0, software.length - 5)).replace(/_/g, " "),
          licenseVersion: software,
          licenseCount: Number(licence.LicenseCount ?? 0),
        };
      }
    );

    let usedVCPUs = 0;
    for (const serverId of serverIds) {
      const spec = machineSpecs[serverId];
      const vCPU = spec ? spec.vCPU : undefined;
      if (typeof vCPU === "number" && Number.isFinite(vCPU) && vCPU !== 0) {
        usedVCPUs += Math.trunc(vCPU);
      }
    }

    const percentage = Number(host.UnallocatedVirtualCoresPercentage ?? 0);
    reviewRows.push({
      id: hostIndex,
      hostFamily: String(host.DedicatedHostInstanceFamily ?? ""),
      description: `Host ${hostIndex + 1}`,
      instances: host.ServerMatches?.length,
      licenseCount,
      unusedVCPUs: Number(host.UnallocatedVirtualCores ?? 0),
      unusedVCPUsPercentage: percentage,
      usedVCPUs,
      usedCapacity: 100 - percentage,
    });
  }

  return {
    dedicatedHostReviewTableItems: reviewRows,
    hostToServersMapping,
    hostToLicensesMapping,
    machineSpecs,
  };
}

export function dedicatedHostWorkflow(
  mapped: DedicatedHostMappedRecommendation
): DedicatedHostWorkflowValue {
  return {
    recommendationResult: mapped.dedicatedHostReviewTableItems,
    recommendationInProgress: false,
    hostToServersMapping: mapped.hostToServersMapping,
    hostToLicensesMapping: mapped.hostToLicensesMapping,
    machineSpecs: mapped.machineSpecs,
  };
}

/* ------------------------------------------------------------------ *
 * Capacity and licence arithmetic (probe sections 5 and 6)
 * ------------------------------------------------------------------ */

export interface DedicatedHostCapacity {
  /** Sum of the matched instance vCPUs the host holds. */
  usedVirtualCores: number;
  unallocatedVirtualCores: number;
  unallocatedVirtualCoresPercentage: number;
  usedCapacity: number;
}

/**
 * Proved packing arithmetic: each server consumes the full vCPU count of its
 * matched instance type, and the host reports
 * `unallocated = host vCPU - sum(matched vCPU)`.
 */
export function dedicatedHostCapacity(
  hostVirtualCores: number,
  matchedInstanceVirtualCores: number[]
): DedicatedHostCapacity {
  if (!Number.isFinite(hostVirtualCores) || hostVirtualCores <= 0) {
    throw new EngineError(
      `dedicated host capacity needs a positive host vCPU count, got ${String(hostVirtualCores)}`,
      "BAD_DEFINITION",
      { hostVirtualCores }
    );
  }
  const usedVirtualCores = matchedInstanceVirtualCores.reduce((sum, value) => sum + value, 0);
  const unallocatedVirtualCores = hostVirtualCores - usedVirtualCores;
  const unallocatedVirtualCoresPercentage =
    (unallocatedVirtualCores / hostVirtualCores) * 100;
  return {
    usedVirtualCores,
    unallocatedVirtualCores,
    unallocatedVirtualCoresPercentage,
    usedCapacity: 100 - unallocatedVirtualCoresPercentage,
  };
}

export interface DedicatedHostLicensedServer {
  /** The matched instance type's vCPU count, not the requested count. */
  virtualCores: number;
  /** OS edition, display string or normalized (`Windows Server Standard 2019`). */
  operatingSystem: string;
  /** SQL edition, display string or normalized (`SQL Server Standard 2019`, `--`). */
  sqlEdition: string;
}

export interface DedicatedHostLicences {
  sqlStandard: number;
  sqlEnterprise: number;
  sqlWeb: number;
  windowsStandard: number;
  windowsDatacenter: number;
  /** Review-row total: the emitted licence counts summed. */
  total: number;
}

/**
 * The proved per-host licence rules (probe section 6):
 *
 * - SQL Server Enterprise = host physical cores and supersedes Standard/Web.
 * - SQL Server Standard (and Web) = sum of the matched instance vCPUs.
 * - Windows Server Datacenter = host physical cores, once, and supersedes
 *   Standard.
 * - Windows Server Standard = host physical cores * ceil(servers / 2).
 * - Linux contributes no Windows or SQL licence.
 */
export function dedicatedHostLicences(
  hostPhysicalCores: number,
  servers: DedicatedHostLicensedServer[]
): DedicatedHostLicences {
  if (!Number.isFinite(hostPhysicalCores) || hostPhysicalCores < 0) {
    throw new EngineError(
      `dedicated host licences need a non-negative physical core count, ` +
        `got ${String(hostPhysicalCores)}`,
      "BAD_DEFINITION",
      { hostPhysicalCores }
    );
  }
  let sqlStandard = 0;
  let sqlEnterprise = 0;
  let sqlWeb = 0;
  let windowsStandardServers = 0;
  let windowsDatacenterServers = 0;

  for (const server of servers) {
    const os = normalizeDedicatedHostEdition(server.operatingSystem);
    const sql = normalizeDedicatedHostEdition(server.sqlEdition);
    if (sql.startsWith("SQL_SERVER_ENTERPRISE_")) sqlEnterprise += 1;
    if (sql.startsWith("SQL_SERVER_STANDARD_")) sqlStandard += server.virtualCores;
    if (sql.startsWith("SQL_SERVER_WEB_")) sqlWeb += server.virtualCores;
    if (os.startsWith("WINDOWS_SERVER_STANDARD_")) windowsStandardServers += 1;
    if (os.startsWith("WINDOWS_SERVER_DATACENTER_")) windowsDatacenterServers += 1;
  }

  const sqlEnterpriseCount = sqlEnterprise > 0 ? hostPhysicalCores : 0;
  const sqlStandardCount = sqlEnterprise > 0 ? 0 : sqlStandard;
  const sqlWebCount = sqlEnterprise > 0 ? 0 : sqlWeb;
  const windowsDatacenterCount =
    windowsDatacenterServers > 0 ? hostPhysicalCores : 0;
  const windowsStandardCount =
    windowsDatacenterServers > 0
      ? 0
      : hostPhysicalCores * Math.ceil(windowsStandardServers / 2);

  return {
    sqlStandard: sqlStandardCount,
    sqlEnterprise: sqlEnterpriseCount,
    sqlWeb: sqlWebCount,
    windowsStandard: windowsStandardCount,
    windowsDatacenter: windowsDatacenterCount,
    total:
      sqlStandardCount +
      sqlEnterpriseCount +
      sqlWebCount +
      windowsStandardCount +
      windowsDatacenterCount,
  };
}

/** Live `Fa` (bundle 770400): sum `licenseCount` for one `licenseType`. */
export function sumDedicatedHostLicences(
  mapping: Record<string, DedicatedHostLicence[]> | undefined,
  licenseType: string
): number {
  if (!mapping) return 0;
  let total = 0;
  for (const entries of Object.values(mapping)) {
    for (const entry of entries) {
      if (entry.licenseType === licenseType) total += entry.licenseCount;
    }
  }
  return total;
}

export interface DedicatedHostSqlSummary {
  enterprise: number;
  standard: number;
  web: number;
}

export interface DedicatedHostWindowsSummary {
  standard: number;
  datacenter: number;
}

/** Live `za` (bundle 771509) rendered through `Fa`. */
export function dedicatedHostSqlSummary(
  mapping: Record<string, DedicatedHostLicence[]> | undefined
): DedicatedHostSqlSummary {
  return {
    enterprise: sumDedicatedHostLicences(mapping, "SQL SERVER ENTERPRISE"),
    standard: sumDedicatedHostLicences(mapping, "SQL SERVER STANDARD"),
    web: sumDedicatedHostLicences(mapping, "SQL SERVER WEB"),
  };
}

/** Live `qa` (bundle 772538) rendered through `Fa`. */
export function dedicatedHostWindowsSummary(
  mapping: Record<string, DedicatedHostLicence[]> | undefined
): DedicatedHostWindowsSummary {
  return {
    standard: sumDedicatedHostLicences(mapping, "WINDOWS SERVER STANDARD"),
    datacenter: sumDedicatedHostLicences(mapping, "WINDOWS SERVER DATACENTER"),
  };
}

/* ------------------------------------------------------------------ *
 * Cost rows (probe section 7, `Ua` at bundle 764473)
 * ------------------------------------------------------------------ */

export interface DedicatedHostPlan {
  model: "reserved" | "ondemand";
  term: "1yr" | "3yr";
  payment: "NoUpfront" | "PartialUpfront" | "AllUpfront";
}

/**
 * The dedicated pricing strategy's plan. The probe proves Reserved and
 * On-Demand host rates; Savings Plans live in the `computesavingsplan` tree,
 * which this wave does not price, so those models fail closed.
 */
export function dedicatedHostPlan(strategy: {
  model: string;
  term: string;
  payment: string;
}): DedicatedHostPlan {
  if (strategy.model === "computeSavings" || strategy.model === "instanceSavings") {
    throw new EngineError(
      `the dedicated-host cost table does not price ${strategy.model} plans: ` +
        "the probe proves the dedicatedhost-calc Reserved and OnDemand rates only. " +
        "Select Standard Reserved Instances or On-Demand.",
      "UNSUPPORTED_COMPONENT",
      { strategy: strategy.model }
    );
  }
  if (strategy.model !== "reserved" && strategy.model !== "ondemand") {
    throw new EngineError(
      `the dedicated-host cost table cannot price model "${strategy.model}"`,
      "UNSUPPORTED_COMPONENT",
      { strategy: strategy.model }
    );
  }
  const term = strategy.term === "3yr" ? "3yr" : "1yr";
  // Live forces No Upfront for On-Demand (`_ = "NoUpfront"` in `Ua`, 768200):
  // the On-Demand price file has one hourly rate and no upfront option.
  const payment =
    strategy.model === "ondemand"
      ? "NoUpfront"
      : strategy.payment === "AllUpfront"
        ? "AllUpfront"
        : strategy.payment === "PartialUpfront"
          ? "PartialUpfront"
          : "NoUpfront";
  return { model: strategy.model, term, payment };
}

/** Live `Ma` (bundle 764300): the Windows licence-included instance fee. */
export function dedicatedHostInstanceFeeIncluded(
  bringWindowsLicense: boolean,
  bringSQLLicense: boolean,
  windowsLicensePurchaseDate: string | null
): boolean {
  return Boolean(
    (!bringWindowsLicense && bringSQLLicense) ||
      (bringWindowsLicense && windowsLicensePurchaseDate === "after" && bringSQLLicense) ||
      (bringWindowsLicense && windowsLicensePurchaseDate === "unsure" && bringSQLLicense)
  );
}

export interface DedicatedHostRate {
  hourly: number;
  upfront: number;
}

export interface DedicatedHostPriceSet {
  /** Host family -> `dedicatedhost-calc` rate for the selected plan. */
  hostRates: Map<string, DedicatedHostRate>;
  /** Matched instance type -> `ec2-winsql-calc` OnDemand Windows Host hourly. */
  instanceRates: Map<string, number>;
}

export interface DedicatedHostCostRow {
  HostFamily: string;
  DH: string;
  InstanceHourlyCost: number;
  HostHourlyCost: number;
  HourlyCost: number;
  UpfrontCost: number;
  MonthlyCost: number;
}

/**
 * The live `dhPricingMap`: a flat map keyed by host family and by instance
 * type. This is the serialisable form of the live `Map` (`Ua`, 768300); no
 * component reads it, but live writes it on every cost-table update.
 */
export type DedicatedHostPricingMap = Record<string, DedicatedHostRate>;

export interface DedicatedHostCostResult {
  rows: DedicatedHostCostRow[];
  pricingMap: DedicatedHostPricingMap;
}

/**
 * Price the job's rows exactly as `Ua` (bundle 764473) does:
 *
 *   hourly  = host rate + (instance fee when `Ma` is true, summed per server)
 *   monthly = 730 * hourly
 *   All Upfront: upfront = (730 * hourly * 12 * years + host upfront) * 1,
 *                hourly = 0
 *   Partial Upfront: the file's hourly and upfront are used as given
 *   No Upfront: upfront 0, hourly unchanged
 *
 * A host family without a rate refuses instead of pricing the host at zero.
 * A matched instance type absent from `ec2-winsql-calc` contributes 0, which
 * is live behaviour and a live data defect (m5d.16xlarge, r5d.16xlarge).
 */
export function dedicatedHostCostRows(options: {
  workflow: DedicatedHostWorkflowValue;
  plan: DedicatedHostPlan;
  prices: DedicatedHostPriceSet;
  includeInstanceFee: boolean;
}): DedicatedHostCostResult {
  const { workflow, plan, prices, includeInstanceFee } = options;
  const pricingMap: DedicatedHostPricingMap = {};
  const rows: DedicatedHostCostRow[] = [];

  for (const row of workflow.recommendationResult) {
    const hostRate = prices.hostRates.get(row.hostFamily);
    if (!hostRate) {
      throw new EngineError(
        `no dedicatedhost-calc price for host family "${row.hostFamily}" ` +
          `(${plan.model}/${plan.term}/${plan.payment}); refusing to price the host at zero`,
        "MISSING_PRICE",
        { mappingDefinitionName: "dedicatedhost-calc", hostFamily: row.hostFamily }
      );
    }
    pricingMap[row.hostFamily] = hostRate;

    const servers = workflow.hostToServersMapping[String(row.id)] ?? [];
    let instanceHourlyCost = 0;
    if (includeInstanceFee) {
      for (const serverId of servers) {
        const instanceType = workflow.machineSpecs[serverId]?.instanceType;
        if (!instanceType) continue;
        const rate = prices.instanceRates.get(instanceType);
        if (rate === undefined) {
          // Live omits the fee when the type is missing from the index.
          continue;
        }
        instanceHourlyCost += rate;
        pricingMap[instanceType] = { hourly: rate, upfront: 0 };
      }
    }

    const hostHourlyCost = hostRate.hourly;
    let hourlyCost = hostHourlyCost + instanceHourlyCost;
    let upfrontCost = hostRate.upfront;

    if (upfrontCost > 0 && plan.payment !== "AllUpfront") {
      // Live's early return: Partial Upfront uses the file's figures as given.
    } else {
      const fraction =
        plan.payment === "AllUpfront" ? 1 : plan.payment === "PartialUpfront" ? 0.5 : 0;
      const years = plan.term === "3yr" ? 3 : 1;
      upfrontCost = (HOURS_IN_MONTH * hourlyCost * MONTHS_IN_YEAR * years + upfrontCost) * fraction;
      hourlyCost *= 1 - fraction;
    }

    rows.push({
      HostFamily: row.hostFamily,
      DH: row.description,
      InstanceHourlyCost: instanceHourlyCost,
      HostHourlyCost: hostHourlyCost,
      HourlyCost: hourlyCost,
      UpfrontCost: upfrontCost,
      MonthlyCost: HOURS_IN_MONTH * hourlyCost,
    });
  }

  return { rows, pricingMap };
}

/** The "First 12 months" cell (`Na`, bundle 764900). */
export function dedicatedHostFirst12Months(row: DedicatedHostCostRow): number {
  return HOURS_IN_MONTH * row.HourlyCost * MONTHS_IN_YEAR + row.UpfrontCost;
}
