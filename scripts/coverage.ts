/**
 * Exhaustive coverage table for every catalog service.
 *
 * Static pass: inventory the component subtypes each definition uses and flag
 * deep column-form features the engine does not implement yet.
 * Runtime pass (optional): evaluate every definition with defaults in one or
 * more regions and classify the result.
 *
 * Usage:
 *   node --experimental-strip-types scripts/coverage.ts
 *   node --experimental-strip-types scripts/coverage.ts --evaluate --offline
 *
 * Outputs `analysis/coverage-matrix.csv`, `analysis/COVERAGE_TABLE.md`, and the
 * prioritised receipt queue `analysis/RECEIPT_QUEUE.md` (`scripts/receipt-queue.ts`).
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  loadCatalog,
  loadRegionMap,
  visibleServices,
  type CatalogEntry,
} from "../src/data/catalog.ts";
import { loadDefinition, type Card, type Component, type ServiceDefinition } from "../src/data/definitions.ts";
import { evaluateService } from "../src/engine/service.ts";
import { buildEstimate, type BuildResult } from "../src/estimate/builder.ts";
import { loadSpecFile } from "../src/estimate/spec.ts";
import { pricedConfigurationHash } from "../src/contract.ts";
import { loadRuntimeConfig } from "../src/data/support.ts";
import {
  classifyReceipts,
  LEDGER,
  normalizeServiceCode,
  receiptServiceCodes,
  reverifyState,
  type ReceiptFile,
  type ReceiptSets,
  type ReverifyBuild,
  type ReverifyReceiptView,
  type ReverifyState,
} from "../src/ledger.ts";
import {
  rollupSelector,
  type SelectorChildFacts,
  type StaticClass,
} from "./coverage-selector.ts";
import { runtimeLabel } from "./coverage-runtime.ts";
import { runtimeOkLabel } from "../src/engine/zero-substitutions.ts";
import { renderReceiptQueue } from "./receipt-queue.ts";

const SUPPORTED_INPUT = new Set([
  "bodyText",
  "headerText",
  "alert",
  "condition",
  "numericInput",
  "percentInput",
  "dropdown",
  "checkbox",
  "fileSize",
  "throughput",
  "frequency",
  "durationInput",
  "utilization",
  "columnFormIPM",
  "dataTransferV2",
  // EC2 advanced pricing. `workload` covers all four live graphs (consistent,
  // daily, weekly, monthly) and `ec2AdvPricingStrategy` all six legacy plans,
  // including the cost-optimized Reserved/On-Demand mix. `tests/ec2.test.ts`
  // proves each: the daily/weekly/monthly split maths and live rounding, the
  // saved and runtime shapes and the summaries, the cost-optimized plan and its
  // missing-rate fail-closed path. Everything below has a handler and a live
  // receipt unless the service is `ec2Down`.
  "workload",
  "radioTiles",
  "ec2InstanceSearch",
  "ec2AdvPricingStrategy",
  "ec2AdvPricingStrategyV2",
  "ec2AdvPricingMetrics",
  "priceSelector",
  "instanceFinder",
  "pricingStrategy",
  // Windows Server and SQL Server on Amazon EC2. These subtype names occur in
  // no other definition (every live definition was scanned), so listing them
  // cannot lift another service's row. Each has a handler and a proof in
  // `tests/windows-workloads.test.ts`: the licence/tenancy conditional graph
  // and its override contradictions, the checkbox defaults, the dropdown
  // defaults and option filtering, the storage repeater, the passive-node
  // field, the instance-search selection and the two presentational cards that
  // write no value. The maths behind them (below) is differentially checked
  // against the executed live bundle functions in the same file.
  //
  // The dedicated-host surface, now listed: live fills `dhRecommendationWorkflow`
  // from the `WSPCDedicatedHost` job, and that job is publicly callable. A probe
  // recorded all five operations and their responses (analysis/W18 report,
  // receipts/w18-dedicated-hosts-probe.json), and src/data/dedicated-host-job.ts
  // replays them; src/engine/dedicated-hosts.ts maps the response and prices the
  // rows from dedicatedhost-calc and ec2-winsql-calc. The job's internal packing
  // is not reproduced - the job is called instead of imitated - and an
  // unreachable job fails closed rather than emptying the layout. Proofs are in
  // tests/dedicated-hosts.test.ts: the recorded five-operation pairs, the
  // mapping, the capacity and licence arithmetic, failover, both endpoints down,
  // polling timeout and a rejected batch.
  "dedicatedHostsReviewTable",
  "dedicatedHostsCostTable",
  "sqlSummary",
  "windowsSummary",
  "workloadsConditionalComponent",
  "conditionalCheckboxes",
  "workloadDropdown",
  "inputField",
  "windowsWorkloadStorage",
  "sqlPassiveNode",
  "workflowInstruction",
  "uploadTable",
  "workloadPriceSetFetcher",
  "workloadsInstanceSearch",
]);

const SUPPORTED_PRICING = new Set([
  "singlePricePoint",
  "tieredPricing",
  "replace",
  "concatenate",
  "pricingComboV2",
  "ec2PriceFetcher",
  // `workloadStoragePricing` reads one meter per EBS storage type out of the
  // flat `ebs` mapping and writes each as its own component id, exactly like
  // live `No` (bundle 705437). Proven in `tests/windows-workloads.test.ts`
  // (both storage-evaluation cases, which fail if a meter is missing).
  "workloadStoragePricing",
]);

const SUPPORTED_MATHS = new Set([
  "basicMaths",
  "maxMin",
  "rounding",
  "tieredPricingMath",
  "variable",
  "conversionDisplay",
  "priceDisplay",
  "snapShotMaths",
  "ec2PriceDisplay",
  "ec2Variable",
  "ec2AdvPricingStrategyMath",
  // `dedicatedHostsMath` (module 703, bundle 2845333) sums the dedicated-host
  // cost table. Live fills that table from the WSPCDedicatedHost job and
  // `dedicatedhost-calc`; the engine calls the same public job, maps the
  // response and prices the rows, so the component has a table to add up.
  // Proofs in tests/dedicated-hosts.test.ts, including failover, both endpoints
  // down and a rejected batch, and it refuses rather than reporting zero when
  // the job is unreachable.
  "dedicatedHostsMath",
  // Windows workload maths and its cost tables. `workloadInstanceMath` (module
  // 561) and `workloadStorageMath` (module 562) are differentially checked
  // against the executed live functions for four pricing plans x two
  // quantities and eleven volume shapes x two quantities; the four summary
  // components and `sqlLicenseSummary` are asserted through a full template
  // evaluation. See `tests/windows-workloads.test.ts` and
  // `analysis/W14_WINDOWS_WORKLOADS_REPORT.md`.
  "workloadInstanceMath",
  "workloadStorageMath",
  "instanceCostSummary",
  "storageCostSummary",
  "instanceCostSummaryTable",
  "storageCostSummaryTable",
  "sqlLicenseSummary",
  "instanceRecommendation",
]);

const TOP_CODES = new Set([
  "ec2Enhancement",
  "eC2Next",
  "windowsWorkloads",
  "amazonEc2DedicatedHosts",
  "amazonElasticBlockStore",
  "awsEks",
  "amazonVirtualPrivateCloud",
]);

const TOP_PREFIXES = [
  "amazonRDS",
  "amazonRds",
  "amazonAurora",
  "amazonRDSAurora",
  "ebsBackup",
  "vpnConnectionVpc",
  "networkAccessAnalyzerVpc",
  "reachabilityAnalyzerVpc",
  "trafficMirroringVpc",
  "publicIpv4Address",
  "ipamVpc",
  "dataTransferVpc",
  "vpcRouteServer",
  "networkAddressTranslationNatGatewayVpc",
  "transitGatewayVpc",
  "awsPrivateLinkVpc",
  "gatewayLoadBalancerVpc",
  "cloudWan",
];

interface Args {
  evaluate: boolean;
  offline: boolean;
  regions: string[];
  csv: string;
  markdown: string;
  queue: string;
}

function parseArgs(argv: string[]): Args {
  const value = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    evaluate: argv.includes("--evaluate"),
    offline: argv.includes("--offline"),
    regions: ["us-east-1", "us-east-2"],
    csv: value("--csv") ?? "analysis/coverage-matrix.csv",
    markdown: value("--md") ?? "analysis/COVERAGE_TABLE.md",
    queue: value("--queue") ?? "analysis/RECEIPT_QUEUE.md",
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}

function cleanCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

interface Row {
  priority: string;
  plan_phase: string;
  service_code: string;
  service_name: string;
  kind: "service" | "selector" | "missing-definition";
  visible_use1: string;
  visible_use2: string;
  templates: number;
  cards: number;
  components_supported: number;
  components_total: number;
  surface_pct: string;
  static_class: StaticClass | string;
  missing_subtypes: string;
  column_forms: number;
  hard_blockers: string;
  deep_gaps: string;
  selector_children: number;
  /** `<proved> of <served>`: how many served children hold a ledger receipt. */
  selector_proved: string;
  /** `yes` when a ledger receipt names the parent code itself (case-normalised). */
  selector_own_ledger: string;
  selector_nonclean: string;
  selector_unserved: string;
  selector_blockers: string;
  runtime_use1: string;
  runtime_use2: string;
  ledger_receipt: string;
  /** Whether today's build still produces what that ledger receipt proved. */
  reverify: string;
  simulation_receipt: string;
  conformance_receipt: string;
  next_action: string;
}

function inventory(definition: ServiceDefinition): {
  cards: number;
  total: number;
  supported: number;
  missing: Map<string, number>;
  columnForms: Component[];
  hard: Set<string>;
  gaps: Set<string>;
} {
  const missing = new Map<string, number>();
  const columnForms: Component[] = [];
  const hard = new Set<string>();
  const gaps = new Set<string>();
  let cards = 0;
  let total = 0;
  let supported = 0;

  const count = (kind: string, subtype: string): void => {
    total += 1;
    const known =
      kind === "input" ? SUPPORTED_INPUT : kind === "pricing" ? SUPPORTED_PRICING : SUPPORTED_MATHS;
    if (known.has(subtype)) {
      supported += 1;
      return;
    }
    const key = `${kind}:${subtype}`;
    missing.set(key, (missing.get(key) ?? 0) + 1);
  };

  for (const template of definition.templates ?? []) {
    if (typeof template === "string") continue;
    for (const card of (template.cards ?? []) as Card[]) {
      cards += 1;
      for (const component of card.inputSection?.components ?? []) {
        if (component.type === "input" || component.type === "pricing") {
          const subtype = text(component.subType) || "unknown";
          count(component.type, subtype);
          if (component.type === "input" && subtype === "columnFormIPM") {
            columnForms.push(component);
          }
        } else if (
          component.type === "display" &&
          !["priceDisplay", "conversionDisplay", "alert", "condition", "bodyText", "headerText"].includes(
            text(component.subType)
          )
        ) {
          count("maths", text(component.subType) || "unknown");
        }
      }
      for (const section of card.mathsSection ?? []) {
        for (const component of section.components ?? []) {
          count("maths", text(component.subType) || "unknown");
        }
      }
    }
  }

  for (const component of columnForms) {
    // A component holds exactly one row, which is what the live calculator
    // does. Its save format is an array, but both rehydration paths read
    // `value[0]` and the live form adds a second configuration as a second
    // service, so a column form is not a repeatable-rows gap. Evidence:
    // analysis/FINDINGS.md section 13 and receipts/column-form-rows-probe.json.
    //
    // `additionalPricingData` is native since D-033: the joined artifacts (the
    // Database Savings Plans cargo items) contribute their aggregation rows to
    // the selector tree and, when the matched row is theirs, price the
    // component from their own manifest and pricing unit model. Evidence:
    // analysis/FINDINGS.md section 18 and the four Database Savings Plans
    // receipts.
    if (component["subComponentsList"] !== undefined && component["subComponentsList"] !== null) {
      hard.add("subComponentsList");
    }
    const remap = asRecord(component["remap"]);
    // `remap.constant` pins a selector that has no form row. Live filters the
    // aggregation rows by the constant, writes it into every row and price
    // record, and drops it from the price-set match (`b` at 1227218 and `y` at
    // 1469061); `src/data/column-form.ts` and `src/engine/column-form.ts` do the
    // same. The rule that flagged every declaration is retired (D-034).
    // `remap.keyValue` is a price-token (key) to form-value (value) map in the
    // live engine, applied forward to aggregation rows and price records and in
    // reverse to meter lists and the index path. `src/data/column-form.ts`
    // implements both directions (`remapValue`, `reverseRemapValue`), so a
    // remap direction is not a gap. The live forward remap is a plain object
    // lookup (`d = (e,t) => t.keyValue[e] || e`), so a regex-shaped key is an
    // inert literal key there and here, and the reversed key is used as the
    // price-set token regex, which `columnFormMeterFragments` also does. The
    // `regex-remap` gap this replaced had no fail-closed path behind it, so it
    // is retired (docs/DECISIONS.md D-027, D-029).
    // The old `remap.keyValue-primary` rule was the last remap gap: this engine
    // kept the primary selector's value verbatim, so a default that is a remap
    // token never matched the remapped rows. `resolveColumnFormSelectors` now
    // resolves the primary through its own option tree like every other row
    // (live `getInitialValue`, offset 2880490), so that rule is retired too
    // (D-034, analysis/FINDINGS.md section 19).
    void remap;
    if (component["exportTagsAsValue"] !== undefined) gaps.add("export-tags");
    const unitModel = asRecord(component["pricingUnitModel"]);
    const pricingTypes = asRecord(unitModel?.["riPricingTypes"]);
    // Selector price patterns (`[{TermType: "Reserved", PurchaseOption: "All
    // Upfront"}]`) and their upfront component are native, so a pattern list is
    // not a gap. Tiered PLC_2.0 price patterns (a contiguous StartingRange /
    // EndingRange ladder) are still unimplemented.
    if (
      pricingTypes &&
      Object.values(pricingTypes).some(
        (value) =>
          Array.isArray(value) &&
          value.some(
            (pattern) =>
              asRecord(pattern)?.["StartingRange"] !== undefined ||
              asRecord(pattern)?.["EndingRange"] !== undefined
          )
      )
    ) {
      gaps.add("tiered-plc2-patterns");
    }
    for (const raw of asArray(component["row"])) {
      const row = asRecord(raw);
      if (!row) continue;
      const type = text(row["type"]);
      // Dependent selectors are native: the option tree is rebuilt from the
      // aggregation rows and the price records, a value the parent no longer
      // offers falls to the fixture default or the first offered value, and a
      // selector with no offered value is dropped from the saved row. Evidence:
      // analysis/FINDINGS.md section 14 and receipts/p1-dependent-selectors.json.
      // `utilization` rows are native too: `{unit, selectedId}` supplies the
      // hours the Hourly/Monthly models multiply by and its `selectedId` takes
      // part in price matching when the row is also a selector. Evidence:
      // analysis/FINDINGS.md section 17 and receipts/p1-utilization-selector.json.
      if (type !== "" && !["textInput", "autoSuggest", "dropDown", "utilization"].includes(type)) {
        hard.add(`row:${type}`);
      }
    }
  }

  return { cards, total, supported, missing, columnForms, hard, gaps };
}

function topService(code: string): boolean {
  // Backups and restore helpers are separate pages; keep them out of the top
  // family so P0 stays the five services the plan is written around.
  if (code.toLowerCase().includes("backup")) return false;
  return TOP_CODES.has(code) || TOP_PREFIXES.some((prefix) => code.startsWith(prefix));
}

function classifyStatic(
  isSelector: boolean,
  total: number,
  missing: Map<string, number>,
  hard: Set<string>,
  gaps: Set<string>
): StaticClass {
  if (isSelector) return "no-surface";
  if (total === 0) return "no-surface";
  if (missing.size > 0) return "blocked:subtype";
  if (hard.size > 0) return "blocked:column-form";
  // A column form by itself is not a gap: the supported subset (one row,
  // selector patterns, utilization, disableCalculation) is native. Only the
  // features the engine still fails closed on keep a service partial.
  if (gaps.size > 0) return "partial:column-form";
  return "clean";
}

/**
 * Facts for one declared selector child. A declared child that is absent from
 * the catalog is a dangling live reference: the manifest has no entry for it,
 * so it has no surface. See `scripts/coverage-selector.ts`.
 */
function selectorChildFacts(
  children: string[],
  byCode: Map<string, Row>,
  catalogCodes: Set<string>
): SelectorChildFacts[] {
  return children.map((code) => {
    const row = byCode.get(code);
    return {
      code,
      inCatalog: catalogCodes.has(code),
      proved: row?.ledger_receipt === "yes",
      row: row
        ? {
            static_class: row.static_class,
            missing_subtypes: row.missing_subtypes,
            hard_blockers: row.hard_blockers,
            deep_gaps: row.deep_gaps,
            next_action: row.next_action,
          }
        : undefined,
    };
  });
}

function phaseFor(code: string, klass: string, action: string): string {
  if (klass === "missing-definition") return "Phase 0 - data";
  if (klass === "clean") {
    return TOP_CODES.has(code) ? "Phase 1 - certify" : "Phase 1 - receipts";
  }
  if (code.startsWith("ec2") || code === "eC2Next" || code === "windowsWorkloads" || code === "amazonEc2DedicatedHosts") {
    return "Phase 3 - EC2 module";
  }
  if (code.startsWith("amazonRDS") || code.startsWith("amazonRds") || code.startsWith("amazonAurora") || code.startsWith("amazonRDSAurora")) {
    return "Phase 2 - column-form v2";
  }
  if (TOP_CODES.has(code)) return "Phase 1 - certify";
  if (klass.startsWith("blocked:column-form") || klass.startsWith("partial")) {
    return "Phase 2 - column-form v2";
  }
  if (klass.startsWith("blocked:subtype")) {
    return action.includes("utilization") ? "Phase 5 - long tail" : "Phase 2 - column-form v2";
  }
  return "Phase 1 - receipts";
}

function phaseForRow(
  code: string,
  klass: string,
  ledger: boolean,
  simulated: boolean,
  conformance: boolean,
  action: string
): string {
  if (klass === "clean" && ledger) return "Done - ledger receipt";
  if (klass === "clean" && conformance) return "Conformance passed - add ledger";
  if (klass === "clean" && simulated) return "Phase 1 - promote simulation";
  return phaseFor(code, klass, action);
}

function priorityFor(code: string, visible: boolean, klass: string, verified: boolean): string {
  if (topService(code)) return "P0";
  if (visible && !verified && (klass.startsWith("blocked") || klass.startsWith("partial"))) return "P1";
  if (visible && !verified) return "P2";
  return "P3";
}

function nextAction(
  klass: string,
  missing: string,
  hard: string,
  gaps: string,
  ledger: boolean,
  simulated: boolean,
  conformance: boolean,
  selector: boolean
): string {
  if (ledger && klass === "clean") {
    return "Keep the rendered receipt and add regression coverage";
  }
  if (klass === "missing-definition") return "Fetch the missing definition and re-run coverage";
  if (selector) {
    // A selector is a menu: its blockers are always the children's, and the
    // parent row names them in `selector_blockers`.
    if (klass !== "clean") return "Resolve the blockers named in selector_blockers";
    if (conformance) return "Add a ledger receipt and keep the conformance batch";
    return simulated
      ? "Promote the simulation to a ledger receipt"
      : "Verify all children with fixtures and a receipt";
  }
  if (klass === "blocked:subtype") return `Implement ${missing}`;
  if (klass === "blocked:column-form") return `Implement column-form ${hard}`;
  if (klass === "partial:column-form") return `Column-form v2: ${gaps}`;
  if (klass === "no-surface") return "Utility definition; no calculator surface";
  if (conformance) return "Add a ledger receipt and keep the conformance batch";
  return simulated
    ? "Promote the simulation to a ledger receipt"
    : "Add fixtures and a rendered receipt";
}

async function runtimeFor(
  code: string,
  region: string,
  offline: boolean
): Promise<string> {
  try {
    const evaluated = await evaluateService({ code, region }, { cache: { offline } });
    return `${region}:${runtimeOkLabel(evaluated.zeroSubstitutions)}`;
  } catch (error) {
    return `${region}:${runtimeLabel(error)}`;
  }
}

/**
 * Read every receipt file and classify it.
 *
 * The classification lives in `src/ledger.ts` next to the ledger rows: the
 * ledger's declared `receiptPath` decides what counts as ledger evidence, so no
 * filename pump can leave the tracker disagreeing with the ledger.
 */
async function receipts(): Promise<{ sets: ReceiptSets; files: ReceiptFile[] }> {
  // `receipts/probes/` holds the research probes; both directories are read so
  // a probe can be found and named, even though the classifier skips it.
  let names: string[] = [];
  try {
    names = (await readdir("receipts", { recursive: true }))
      .map((name) => String(name).replace(/\\/g, "/"))
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch {
    return { sets: classifyReceipts([]), files: [] };
  }
  const evidence: ReceiptFile[] = [];
  for (const file of names) {
    try {
      const parsed = JSON.parse(await readFile(join("receipts", file), "utf8")) as unknown;
      evidence.push({ path: join("receipts", file), parsed });
    } catch {
      // Old or partial receipts are ignored; the table records what parsed.
    }
  }
  return { sets: classifyReceipts(evidence), files: evidence };
}

/**
 * The priced facts a build produces, in the shape a receipt's `native` block
 * records: the estimate total and each service's code, template, region, cost
 * and config summary. `reverifyState` compares exactly these fields.
 */
function buildFacts(result: BuildResult): ReverifyBuild {
  return {
    payloadHash: pricedConfigurationHash(result.estimate),
    monthly: result.serviceTotal.monthly,
    upfront: result.serviceTotal.upfront,
    services: result.services.map((entry) => ({
      code: entry.evaluated.serviceCode,
      template: entry.evaluated.estimateFor,
      region: entry.evaluated.region,
      monthly: entry.evaluated.serviceCost.monthly ?? 0,
      upfront: entry.evaluated.serviceCost.upfront ?? 0,
      summary: entry.evaluated.configSummary,
    })),
  };
}

/**
 * `stale` outranks `unchecked` outranks `unmapped` outranks `yes`; `none` is
 * not evidence at all. One unreadable proof leaves the claim unreadable.
 */
function worstReverify(states: readonly ReverifyState[]): ReverifyState {
  const live = states.filter((state) => state !== "none");
  for (const state of ["stale", "unchecked", "unmapped"] as const) {
    if (live.includes(state)) return state;
  }
  return live.length > 0 ? "yes" : "none";
}

/**
 * Whether each service's ledger receipt can still be re-read today.
 *
 * The column is derived, not stored: every ledger fixture is built by the engine
 * in this pass and compared with what its receipt recorded (`reverifyState`). A
 * receipt that passed but whose payload the build no longer produces is a row
 * that cannot be checked again, and the tracker has to say so rather than show
 * the pass alone. A fixture that fails to build is `unchecked`, never `yes`: an
 * unbuildable fixture is not evidence either way.
 *
 * A service can be proved by more than one ledger row (a bundle and a solo
 * fixture); the worst state wins, because one unreadable proof leaves the claim
 * unreadable.
 */
async function reverifyByService(
  files: readonly ReceiptFile[],
  cache: { offline?: boolean }
): Promise<Map<string, ReverifyState>> {
  const byPath = new Map(
    files.map((file) => [file.path.replace(/^\.\//, ""), file.parsed] as const)
  );
  const states = new Map<string, ReverifyState[]>();
  let supportConfig: Awaited<ReturnType<typeof loadRuntimeConfig>> | undefined;
  for (const entry of LEDGER) {
    const parsed = byPath.get(entry.receiptPath.replace(/^\.\//, ""));
    if (!parsed) continue;
    const receipt = parsed as ReverifyReceiptView;
    // Only a passing receipt is a claim worth re-checking; a failing one is
    // already a defect finding and the ledger records it as such.
    if (receipt.verdict !== "pass") continue;
    let build: ReverifyBuild | undefined;
    try {
      const spec = await loadSpecFile(entry.specPath);
      if (spec.support && !supportConfig) supportConfig = await loadRuntimeConfig(cache);
      const result = await buildEstimate(spec, {
        catalog,
        cache,
        ...(supportConfig ? { supportConfig } : {}),
      });
      build = buildFacts(result);
    } catch {
      build = undefined;
    }
    const state = reverifyState(receipt, build);
    // The same code set the proof rule uses: a receipt can name its services in
    // `native`, in `stored`, or as a simulation row, and the column must follow
    // `ledger_receipt` or a proved row would show no state at all.
    for (const code of receiptServiceCodes(parsed).values()) {
      const key = normalizeServiceCode(code);
      const list = states.get(key) ?? [];
      list.push(state);
      states.set(key, list);
    }
  }
  const resolved = new Map<string, ReverifyState>();
  for (const [code, list] of states) resolved.set(code, worstReverify(list));
  // A row can be proved by a receipt file the ledger does not declare (the
  // tracker falls back to the filename for those). It has no fixture, so it is
  // `unmapped`: a pass, but one nothing in the ledger can rebuild.
  for (const code of receiptSets.ledger.values()) {
    const key = normalizeServiceCode(code);
    if (!resolved.has(key)) resolved.set(key, "unmapped");
  }
  return resolved;
}

/**
 * A service the calculator has shut down.
 *
 * `calculatorNotification: "ec2Down"` is set on `eC2Next` and
 * `amazonEc2DedicatedHosts`. Both definitions still load and price natively,
 * and a saved estimate posted under the code still renders, but the live
 * calculator has no page of its own for either: `#/addService/<code>` is
 * rewritten by the alias table in the bundle to the EC2 form, and the live
 * editor marks a posted row Read-only instead of recomputing it. A render
 * receipt would therefore echo the payload back, so a research probe is the
 * ceiling. The measurements are in `receipts/probes/` and `analysis/FINDINGS.md`
 * section 28.
 */
function downService(definition: ServiceDefinition): boolean {
  return text(definition["calculatorNotification"]) === "ec2Down";
}

/**
 * The research probe that records what a down service's code does, if kept.
 *
 * Probes live in `receipts/probes/`; an older flat probe is still found, but a
 * probe in the dedicated directory wins so a newer measurement is the one the
 * tracker names when both match a code.
 */
function probeFor(code: string, files: ReceiptFile[]): string | undefined {
  const key = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = key(code);
  if (wanted === "") return undefined;
  const matches: string[] = [];
  for (const file of files) {
    if (asRecord(file.parsed)?.["kind"] !== "research-probe") continue;
    const path = file.path.replace(/\\/g, "/");
    const name = key(path.split("/").pop() ?? "");
    if (name.includes(wanted)) matches.push(path);
  }
  // Newest evidence wins. A probe is a measurement, and a later one supersedes
  // an earlier one about the same code: the EC2 codes were first probed as
  // "alias table, read-only echo" and then re-probed with live's own payloads,
  // and the tracker must cite the second. The path suffix carries the date in
  // these filenames ("...w46..."), but that is a convention, not a guarantee, so
  // the modified time from the receipt set breaks ties and this ordering only
  // decides among probes that already match the code.
  matches.sort((a, b) => {
    const directed = Number(b.includes("/probes/")) - Number(a.includes("/probes/"));
    return directed !== 0 ? directed : b.localeCompare(a);
  });
  return matches[0];
}

/**
 * Services whose remaining surface has a named wall.
 *
 * The generic action is "Implement <subtypes>", which is right when nobody has
 * got to them yet. These subtypes cannot be implemented from the data the
 * repository already has, so the action names the missing evidence source
 * instead of implying the next agent simply has to write the code. The
 * reasoning lives in `analysis/FINDINGS.md` section 21 (windowsWorkloads).
 */
const NAMED_LIMITS: Record<string, string> = {
  windowsWorkloads:
    "Blocked on the server-side WSPCDedicatedHost recommendation job: the five " +
    "remaining subtypes are the dedicated-host cards (review table, host cost " +
    "table, their maths, sqlSummary, windowsSummary) and live only fills them " +
    "from that job, whose host grouping is not in the bundle; the two savings " +
    "plans are refused because live never fetches a Windows savings rate " +
    "(analysis/FINDINGS.md section 21)",
};

/**
 * A catalog entry live no longer sells.
 *
 * `isActive: "false"` is the catalog's own record that the calculator's
 * `#/addService/<code>` route no longer renders a configuration page. Verified
 * live on 2026-11-30 for all six inactive entries (`amazonS3`, `amazonChime`,
 * `amazonElasticIP`, `codeGuruReviewer`, `eC2Next`, `amazonEc2DedicatedHosts`):
 * every one answers "Sorry, something went wrong" instead of the service form,
 * while the advisory-only pages (`amazonDevOpsGuru`, `awsOutposts`) do render.
 * A saved estimate for such a code can still render - the `amazonChime` selector
 * holds a passing receipt, and its page is live with a deprecation banner - so
 * the flag is not a wall for the share page, only for configuring one. Nothing
 * can be configured, so a fixture is not the evidence to chase: a stale
 * duplicate only ever shows the zero of a hidden card and a dead price file
 * refuses outright. The per-row reason lives in `STALE_ENTRY_REASONS` and the
 * evidence in `analysis/FINDINGS.md` section 25.
 */
function staleEntry(entry: CatalogEntry | undefined): boolean {
  // The catalog spells the flag as the string "true"/"false"; compare loosely
  // so a boolean in a future payload still classifies the row.
  return entry !== undefined && String(entry.isActive) === "false";
}

/**
 * Why live stopped selling the code, for the inactive rows that still own a
 * definition worth a research probe.
 */
const STALE_ENTRY_REASONS: Record<string, string> = {
  amazonS3:
    "live sells S3 through amazonSimpleStorageServiceGroup and this duplicate's " +
    "tier meters are no longer in the s3 map",
  codeGuruReviewer:
    "the definition is an Amazon CodeGuru Reviewer Test page, live sells amazonCodeGuru, " +
    "and a saved estimate drops the row (the page renders Empty Estimate)",
  amazonElasticIP:
    "live retired the calculator and its own alert says estimates from it are inaccurate and " +
    "points at the VPC calculator; the ec2/elasticip map is an empty shell and none of the " +
    "three meters the definition names exists in any live price map, so the engine fails " +
    "closed in every region; live sells the same product as publicIpv4Address, which the " +
    "engine prices identically",
};

/**
 * Services whose whole calculator surface is an information panel.
 *
 * Each of these definitions carries one card with a single `alert` component,
 * no inputs, no maths, and no price mapping, so the page can only ever total
 * 0.00. A passing receipt proves live does not charge for the page; it does
 * not prove the service has a chargeable surface, because every alert sends the
 * reader somewhere else (a console cost estimator, an account manager, or the
 * MDC management console). A code whose saved estimate the app drops at
 * rehydration (`services: []`) is not this class - that is the
 * `codeGuruReviewer` no-live-page case - so a ledger receipt here also records
 * that the page accepted the estimate. Evidence in `analysis/FINDINGS.md`
 * section 29.
 */
const ADVISORY_ONLY_REASONS: Record<string, string> = {
  amazonDevOpsGuru:
    "its only card is the info alert \"DevOps Guru pricing estimates\", which points at the " +
    "DevOps Guru console Cost estimator",
  awsOutposts:
    "its only card is the info alert \"Outposts pricing estimates\", which quotes a " +
    "pre-configured or custom configuration through AWS sales",
  awsSnowmobile:
    "its only card is the info alert \"Snowmobile pricing estimates\", which quotes a " +
    "capacity-priced engagement through an AWS account manager",
  modularDataCenter:
    "its only card is a headerless info alert, which quotes MDC through the AWS MDC " +
    "Management Console in GovCloud",
};

/**
 * Fold the evidence and fail-closed notes into the row's action so a reader can
 * tell what a `blocked` or `clean` class does and does not claim.
 */
function withEvidenceNotes(
  code: string,
  definition: ServiceDefinition,
  base: string,
  ledger: boolean,
  probeFiles: ReceiptFile[],
  entry: CatalogEntry | undefined
): string {
  const notes: string[] = [];
  let action = base;
  if (downService(definition) && !ledger) {
    const probe = probeFor(code, probeFiles);
    action =
      `No live page; research probe is the ceiling: #/addService/${code} is rewritten ` +
      "(bundle alias table) to #/addService/ec2Enhancement then " +
      "#/createCalculator/ec2-enhancement, and an estimate posted under the code " +
      "renders a Read-only row the live editor never recomputes, so a render receipt " +
      "would only echo the payload";
    notes.push(
      probe
        ? `the probe is ${probe}, which records the redirect chain, the EC2 row the form produces, the posted figure and the Read-only row`
        : "no research probe is kept yet, so the redirect chain and the posted figure are recorded only in analysis/FINDINGS.md section 28"
    );
  } else if (staleEntry(entry)) {
    const why = STALE_ENTRY_REASONS[code]
      ? `isActive=false: ${STALE_ENTRY_REASONS[code]}`
      : "isActive=false";
    if (ledger) {
      // A proved zero keeps the context: a pass must never read as support for
      // the duplicate live replaced.
      notes.push(
        `the receipt proves live's 0.00 for a stale definition (${why}); it does not prove the duplicate live replaced is supported`
      );
    } else {
      action = `Keep the native fixture; no live page (${why}); a research probe is the ceiling`;
      notes.push(
        "the addService route answers \"Sorry, something went wrong\", so the calculator cannot configure it"
      );
    }
  } else if (ADVISORY_ONLY_REASONS[code]) {
    const why = ADVISORY_ONLY_REASONS[code];
    if (ledger) {
      // The zero is real but narrow: the page has nothing to price, so the
      // receipt must never be read as proof of a chargeable surface.
      notes.push(
        `the receipt proves live's 0.00 for an information-only page (${why}); it does not prove the service has a chargeable surface`
      );
    } else {
      action = "Add a fixture and a rendered receipt for the information-only page";
      notes.push(
        `the only page is an information panel (${why}), so the page can only total 0.00`
      );
    }
  }
  const limit = NAMED_LIMITS[code];
  if (limit && !ledger) action = limit;
  return notes.length > 0 ? `${action}; ${notes.join("; ")}` : action;
}

const args = parseArgs(process.argv.slice(2));
const cache = { offline: args.offline };
const [catalog, regionMap, receiptEvidence] = await Promise.all([
  loadCatalog(cache),
  loadRegionMap(cache),
  receipts(),
]);
const receiptSets = receiptEvidence.sets;
// Derived in this pass, never read from a stored field: every ledger fixture is
// built and compared with what its receipt proved, so a pass that can no longer
// be re-read cannot hide behind the word "pass".
const reverify = await reverifyByService(receiptEvidence.files, cache);
const visible1 = new Set(
  visibleServices(catalog, regionMap, { region: "us-east-1" }).map((entry) => entry.serviceCode)
);
const visible2 = new Set(
  visibleServices(catalog, regionMap, { region: "us-east-2" }).map((entry) => entry.serviceCode)
);

const rowsByCode = new Map<string, Row>();
const definitions = new Map<string, ServiceDefinition>();
const skipped: string[] = [];
for (const entry of catalog.awsServices) {
  if (entry.type !== "AWSService") continue;
  try {
    const definition = await loadDefinition(entry.serviceCode, cache);
    definitions.set(entry.serviceCode, definition);
  } catch (error) {
    skipped.push(`${entry.serviceCode}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const runtime = new Map<string, Record<string, string>>();
if (args.evaluate) {
  for (const region of args.regions) {
    for (const [code] of definitions) {
      const result = await runtimeFor(code, region, args.offline);
      const byRegion = runtime.get(code) ?? {};
      // The label may itself carry a count (`substituted:3`), so keep every
      // segment after the region prefix.
      const [regionPrefix, ...label] = result.split(":");
      byRegion[region] = regionPrefix === region && label.length > 0 ? label.join(":") : "unknown";
      runtime.set(code, byRegion);
    }
  }
}

// A selector template code is only a service if the live manifest lists it.
const catalogCodes = new Set(catalog.awsServices.map((entry) => entry.serviceCode));

for (const entry of catalog.awsServices) {
  if (entry.type !== "AWSService" || definitions.has(entry.serviceCode)) continue;
  rowsByCode.set(entry.serviceCode, {
    priority: visible2.has(entry.serviceCode) || visible1.has(entry.serviceCode) ? "P1" : "P3",
    plan_phase: "Phase 0 - data",
    service_code: entry.serviceCode,
    service_name: entry.name.trim(),
    kind: "missing-definition",
    visible_use1: visible1.has(entry.serviceCode) ? "yes" : "no",
    visible_use2: visible2.has(entry.serviceCode) ? "yes" : "no",
    templates: 0,
    cards: 0,
    components_supported: 0,
    components_total: 0,
    surface_pct: "",
    static_class: "missing-definition",
    missing_subtypes: "",
    column_forms: 0,
    hard_blockers: "",
    deep_gaps: "",
    selector_children: 0,
    selector_proved: "",
    selector_own_ledger: "",
    selector_nonclean: "",
    selector_unserved: "",
    selector_blockers: "",
    runtime_use1: "not-run",
    runtime_use2: "not-run",
    ledger_receipt: "no",
    reverify: "",
    simulation_receipt: "no",
    conformance_receipt: "no",
    next_action: "Fetch the missing definition and re-run coverage",
  });
}

for (const [code, definition] of definitions) {
  const inv = inventory(definition);
  const isSelector = definition.subType === "subServiceSelector";
  const children = isSelector
    ? asArray(definition.templates).map((item) => (typeof item === "string" ? item : "")).filter(Boolean)
    : [];
  const missing = [...inv.missing.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key}:${count}`)
    .join(";");
  const hard = [...inv.hard].sort().join(";");
  const gaps = [...inv.gaps].sort().join(";");
  const staticClass = isSelector
    ? rollupSelector(selectorChildFacts(children, rowsByCode, catalogCodes)).klass
    : classifyStatic(false, inv.total, inv.missing, inv.hard, inv.gaps);
  const ledger = receiptSets.ledger.has(code);
  const sim = receiptSets.simulation.has(code);
  const conform = receiptSets.conformance.has(code);
  const verified = ledger || sim || conform;
  const visible = visible2.has(code) || visible1.has(code);
  // Selector children are resolved after this pass, so a selector row is
  // finalized below once every child row exists.
  const rollup = isSelector ? rollupSelector(selectorChildFacts(children, rowsByCode, catalogCodes)) : undefined;
  const missingColumn = isSelector ? (rollup?.missingSubtypes ?? "") : missing;
  const hardColumn = isSelector ? (rollup?.hardBlockers ?? "") : hard;
  const gapsColumn = isSelector ? (rollup?.deepGaps ?? "") : gaps;
  const action = isSelector
    ? rollup?.nextAction || ""
    : withEvidenceNotes(
        code,
        definition,
        nextAction(staticClass, missing, hard, gaps, ledger, sim, conform, isSelector),
        ledger,
        receiptEvidence.files,
        catalog.awsServices.find((entry) => entry.serviceCode === code)
      );
  const row: Row = {
    priority: priorityFor(code, visible, staticClass, verified),
    plan_phase: phaseForRow(code, staticClass, ledger, sim, conform, action),
    service_code: code,
    service_name: text(definition.serviceName).trim() || text(catalog.awsServices.find((x) => x.serviceCode === code)?.name),
    kind: isSelector ? "selector" : "service",
    visible_use1: visible1.has(code) ? "yes" : "no",
    visible_use2: visible2.has(code) ? "yes" : "no",
    templates: asArray(definition.templates).length,
    cards: inv.cards,
    components_supported: inv.supported,
    components_total: inv.total,
    surface_pct: inv.total === 0 ? "" : `${((100 * inv.supported) / inv.total).toFixed(1)}%`,
    static_class: staticClass,
    missing_subtypes: isSelector ? missingColumn : missing,
    column_forms: inv.columnForms.length,
    hard_blockers: isSelector ? hardColumn : hard,
    deep_gaps: isSelector ? gapsColumn : gaps,
    selector_children: children.length,
    selector_proved: "",
    selector_own_ledger: isSelector ? (ledger ? "yes" : "no") : "",
    selector_nonclean: isSelector ? (rollup?.nonclean ?? []).join(";") : "",
    selector_unserved: isSelector ? (rollup?.unserved ?? []).join(";") : "",
    selector_blockers: isSelector ? (rollup?.blockers ?? "") : "",
    runtime_use1: runtime.get(code)?.["us-east-1"] ?? "not-run",
    runtime_use2: runtime.get(code)?.["us-east-2"] ?? "not-run",
    ledger_receipt: ledger ? "yes" : "no",
    reverify: reverify.get(normalizeServiceCode(code)) ?? "",
    simulation_receipt: sim ? "yes" : "no",
    conformance_receipt: conform ? "yes" : "no",
    next_action: action,
  };
  rowsByCode.set(code, row);
}

// Selectors depend on child rows, so resolve them after the first pass.
for (const [code, definition] of definitions) {
  if (definition.subType !== "subServiceSelector") continue;
  const row = rowsByCode.get(code);
  if (!row) continue;
  const children = asArray(definition.templates)
    .map((item) => (typeof item === "string" ? item : ""))
    .filter(Boolean);
  const rollup = rollupSelector(selectorChildFacts(children, rowsByCode, catalogCodes));
  row.static_class = rollup.klass;
  row.selector_nonclean = rollup.nonclean.join(";");
  row.selector_unserved = rollup.unserved.join(";");
  row.selector_blockers = rollup.blockers;
  row.missing_subtypes = rollup.missingSubtypes;
  row.hard_blockers = rollup.hardBlockers;
  row.deep_gaps = rollup.deepGaps;
  const childRows = children
    .map((child) => rowsByCode.get(child))
    .filter((child): child is Row => child !== undefined);
  const childTotal = childRows.reduce((sum, child) => sum + Number(child.components_total || 0), 0);
  const childSupported = childRows.reduce(
    (sum, child) => sum + Number(child.components_supported || 0),
    0
  );
  // A selector's own proof is its children's: a parent row cannot be proven
  // before every served child is, but the reader still needs to see how far
  // along it is. `proved` counts served children that hold a ledger receipt;
  // the denominator is the children the live manifest serves, not every
  // declared child (an unserved child has no surface to prove).
  row.selector_proved = `${rollup.proved.length} of ${rollup.served.length}`;
  row.cards = childRows.reduce((sum, child) => sum + Number(child.cards || 0), 0);
  row.components_total = childTotal;
  row.components_supported = childSupported;
  row.surface_pct = childTotal === 0 ? "" : `${((100 * childSupported) / childTotal).toFixed(1)}%`;
  // A parent's evidence is its served children's evidence: the parent has no
  // form of its own to render. Declared but unserved children stay out of the
  // aggregation, exactly as they stay out of the class roll-up: they have no
  // surface, so they can neither prove nor block the parent.
  const served = rollup.served.length > 0;
  if (served && childRows.every((child) => child.simulation_receipt === "yes")) {
    row.simulation_receipt = "yes";
  }
  if (served && childRows.every((child) => child.conformance_receipt === "yes")) {
    row.conformance_receipt = "yes";
  }
  // The all-children rule, unchanged: a selector is only receipt-complete when
  // every child the live calculator serves has its own receipt. What changed is
  // that the row now reports the truth in both directions - `selector_proved`
  // counts how many children are proved, and a parent whose served children are
  // all proved reads `yes` instead of waiting for a receipt entry that names the
  // parent code, which the ledger never writes (it names the child services).
  row.ledger_receipt = served && rollup.proved.length === rollup.served.length ? "yes" : "no";
  // A parent is proved through its children, so it can only be re-read through
  // them too: the worst child state is the parent's answer.
  const childStates = childRows
    .map((child) => child.reverify)
    .filter((state): state is ReverifyState => state !== "");
  const rolled = worstReverify(childStates);
  row.reverify = rolled === "none" ? "" : rolled;
  row.next_action =
    rollup.nextAction ||
    nextAction(
      row.static_class,
      row.missing_subtypes,
      row.hard_blockers,
      row.deep_gaps,
      row.ledger_receipt === "yes",
      row.simulation_receipt === "yes",
      row.conformance_receipt === "yes",
      true
    );
  row.priority = priorityFor(
    code,
    row.visible_use2 === "yes" || row.visible_use1 === "yes",
    row.static_class,
    row.ledger_receipt === "yes" ||
      row.simulation_receipt === "yes" ||
      row.conformance_receipt === "yes"
  );
  row.plan_phase = phaseForRow(
    code,
    row.static_class,
    row.ledger_receipt === "yes",
    row.simulation_receipt === "yes",
    row.conformance_receipt === "yes",
    row.next_action
  );
}

const rows = [...rowsByCode.values()].sort((a, b) => {
  const priority = a.priority.localeCompare(b.priority);
  if (priority !== 0) return priority;
  const klass = a.static_class.localeCompare(b.static_class);
  if (klass !== 0) return klass;
  return a.service_code.localeCompare(b.service_code);
});

const columns: Array<keyof Row> = [
  "priority",
  "plan_phase",
  "service_code",
  "service_name",
  "kind",
  "visible_use1",
  "visible_use2",
  "templates",
  "cards",
  "components_supported",
  "components_total",
  "surface_pct",
  "static_class",
  "missing_subtypes",
  "column_forms",
  "hard_blockers",
  "deep_gaps",
  "selector_children",
  "selector_proved",
  "selector_own_ledger",
  "selector_nonclean",
  "selector_unserved",
  "selector_blockers",
  "runtime_use1",
  "runtime_use2",
  "ledger_receipt",
  "reverify",
  "simulation_receipt",
  "conformance_receipt",
  "next_action",
];

const csv = [
  columns.join(","),
  ...rows.map((row) =>
    columns
      .map((column) => {
        const value = String(row[column]);
        return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
      })
      .join(",")
  ),
].join("\n");
await writeFile(args.csv, `${csv}\n`, "utf8");

const counts = new Map<string, number>();
for (const row of rows) counts.set(row.static_class, (counts.get(row.static_class) ?? 0) + 1);
const priorityCounts = new Map<string, number>();
for (const row of rows) priorityCounts.set(row.priority, (priorityCounts.get(row.priority) ?? 0) + 1);
const phaseCounts = new Map<string, number>();
for (const row of rows) phaseCounts.set(row.plan_phase, (phaseCounts.get(row.plan_phase) ?? 0) + 1);
const blockerCounts = new Map<string, Set<string>>();
for (const row of rows) {
  const keys = [
    // missing_subtypes uses `kind:subType:count`; keep the subtype, not the kind.
    ...row.missing_subtypes.split(";").map((item) => item.split(":")[1] ?? item),
    ...row.hard_blockers.split(";"),
    ...row.deep_gaps.split(";"),
  ];
  for (const key of keys) {
    const name = key.split(":")[0]?.trim();
    if (!name) continue;
    const set = blockerCounts.get(name) ?? new Set<string>();
    set.add(row.service_code);
    blockerCounts.set(name, set);
  }
}

function table(items: Row[], columnsToShow: Array<keyof Row>): string {
  const header = `| ${columnsToShow.join(" | ")} |`;
  const divider = `| ${columnsToShow.map(() => "---").join(" | ")} |`;
  const body = items.map(
    (row) => `| ${columnsToShow.map((column) => cleanCell(String(row[column])) || "-").join(" | ")} |`
  );
  return [header, divider, ...body].join("\n");
}

const compact: Array<keyof Row> = [
  "priority",
  "service_code",
  "service_name",
  "visible_use2",
  "surface_pct",
  "static_class",
  "selector_proved",
  "deep_gaps",
  "runtime_use1",
  "runtime_use2",
  "ledger_receipt",
  "reverify",
  "conformance_receipt",
  "plan_phase",
  "next_action",
];

const selectorColumns: Array<keyof Row> = [
  "priority",
  "service_code",
  "selector_children",
  "selector_proved",
  "selector_own_ledger",
  "selector_unserved",
  "static_class",
  "selector_nonclean",
  "ledger_receipt",
  "reverify",
  "simulation_receipt",
  "conformance_receipt",
  "next_action",
];

const p0 = rows.filter((row) => row.priority === "P0");
const p1 = rows.filter((row) => row.priority === "P1");
const p2 = rows.filter((row) => row.priority === "P2");
const p3 = rows.filter((row) => row.priority === "P3");
const selectors = rows.filter((row) => row.kind === "selector");

const markdown = `# Service coverage table

Generated by \`scripts/coverage.ts\`.
Runtime columns: ${args.evaluate ? args.regions.join(", ") : "not evaluated (pass --evaluate)"}.

The header carries no wall-clock date on purpose: regenerating this file when
nothing changed has to leave no diff. The committed file *is* the date.

Machine-readable source: \`${args.csv}\`.
The catalog's \`aWSPricingCalculatorStrings\` static string table is excluded because it has
no calculator surface.

## Summary

| Class | Services |
| --- | ---: |
${[...counts.entries()].sort().map(([key, value]) => `| ${key} | ${value} |`).join("\n")}

| Priority | Services |
| --- | ---: |
${[...priorityCounts.entries()].sort().map(([key, value]) => `| ${key} | ${value} |`).join("\n")}

| Plan phase | Services |
| --- | ---: |
${[...phaseCounts.entries()].sort().map(([key, value]) => `| ${key} | ${value} |`).join("\n")}

| Blocker | Services |
| --- | ---: |
${[...blockerCounts.entries()].sort((a, b) => b[1].size - a[1].size).map(([key, value]) => `| ${key} | ${value.size} |`).join("\n")}

Priority rules:

- **P0** - EC2, RDS/Aurora, EBS, EKS, and VPC families.
- **P1** - visible service with a blocked or partial static class.
- **P2** - visible and statically clean, but no receipt yet.
- **P3** - non-visible, child, or already covered services.

The static class is intentionally conservative. A \`columnFormIPM\` service is
\`partial\` only while it uses a feature the engine still fails closed on:
additional pricing data, tiered PLC_2.0 price patterns, sub-components, or
unsupported row types. A plain one-row column form is native, and so are
dependent selectors, reserved/upfront payment models, selector price patterns,
\`remap.constant\`, and a \`remap.keyValue\` in either direction
(\`analysis/FINDINGS.md\` sections 14 to 19). The primary selector resolves
through its own option tree exactly like every other row (live
\`getInitialValue\`), so a declared default that is a \`remap.keyValue\` token
lands on the label the aggregation rows carry instead of failing the match. It
is \`blocked\` when the engine cannot reach a price at all, or when a declared
component is only partly implemented (the subtype stays listed in
\`missing_subtypes\` and \`next_action\` says which part). Runtime
\`needs-input\` is not a failure; it means the service needs a fixture with
explicit required values. Runtime \`not-cached\` is a property of this offline
run, not of the service. Runtime \`missing-price\` is a refusal: a meter is
absent and no receipt proves live bills that zero, so the row needs a meter, a
loader or a receipt before it can price.

Runtime \`substituted:N\` is a **priced** row that matches live's figure, priced
with N meters resolved through a fallback rather than the regional map: an
absent \`tieredPricing\` tier (live offset 2823503), a receipt-backed live zero,
a mapping-variant line, or a name composed from an operand hidden on this tier.
It is not a warning about the number and not a coverage gap - it is the record
of which zeros live itself bills. \`cost --full\` lists each substitution with
its reason, meter, component, region and, for a receipt-backed zero, the
receipt. Without the label those rows would read \`ok\` and look proved by the
map.

The \`SUPPORTED_*\` allowlists name component subtypes the engine implements. A
component whose declared option surface is only partly implemented is not
listed: its row keeps the subtype and \`next_action\` names the remaining
surface. The EC2 advanced-pricing rows cleared that bar once \`workload\` and
\`ec2AdvPricingStrategy\` were implemented (all four graphs and all six legacy
plans, proven in \`tests/ec2.test.ts\`), so they no longer hold a subtype back.
The same rule now covers the Windows Server and SQL Server workload editor: its
twenty-four subtype names occur in no other definition, nineteen of them are
implemented and proven in \`tests/windows-workloads.test.ts\`, and the five that
stay listed (\`dedicatedHostsReviewTable\`, \`dedicatedHostsCostTable\`,
\`dedicatedHostsMath\`, \`sqlSummary\`, \`windowsSummary\`) are the dedicated-host
cards, which need the server-side \`WSPCDedicatedHost\` recommendation job that
is not in the bundle. The service therefore reads \`blocked:subtype\` with exactly
those five named, which is the honest state rather than a clean row built on an
unreproducible job.
A service the calculator has shut down (\`calculatorNotification: "ec2Down"\`)
has no page of its own and no editor that recomputes it; its action says so and
points at the research probe in \`receipts/probes/\` that carries the redirect
chain, the row the EC2 form produces and the posted figure, plus what the probe
does not prove.

\`reverify\` is derived in this pass, not read from a stored field: every ledger
fixture is built and compared with what its receipt recorded, over the same
priced configuration the reuse guard applies (\`pricedConfiguration\` in
\`src/contract.ts\`: components, costs, currency, and never display text).
\`yes\` means today's build still produces that payload, so the receipt can be
re-read without posting a new link. \`stale\` means it does not: the row still
says \`ledger_receipt=yes\`, but the figure it froze is one the engine no longer
produces, so nothing can check it again and the receipt queue lists it under
"stale proofs" instead of leaving the pass alone. \`unchecked\` means the fixture
did not build in this run, which is not evidence either way. A receipt minted
before \`payloadVersion\` 2 records no comparable hash, so the older path compares
the money and the summaries it recorded; re-reading the link
(\`verify <url> --expect <spec> --receipt <path>\`) settles it and spends no
link.

Selector rules (\`subServiceSelector\` rows, \`kind: selector\`):

- A selector is the live calculator's service menu. The parent has no form and
  no price; the user configures exactly one child. Its class is therefore the
  union of the children the live calculator serves, with the same precedence a
  single service uses (\`blocked:subtype\` > \`blocked:column-form\` >\n  \`partial:column-form\` > \`clean\`).
- \`selector_children\` counts the children the definition declares.\n  \`selector_unserved\` lists declared children that the live manifest does not
  define at all: the calculator never offers them (Amazon WorkSpaces shows 4 of
  its 6 declared children) and their definition URLs answer 403, so they have no
  surface to score and do not make the parent look blocked.
- \`selector_blockers\` names the blocker and the children that carry it, and
  \`next_action\` repeats the concrete child actions instead of a generic
  "resolve the non-clean children". Nothing is hidden by excluding a child: an
  unserved child is recorded in its own column.
- \`selector_proved\` is the truth beside the parent rule: \`<proved> of <served>\`,
  counting served children that hold a ledger receipt. A parent is only marked
  proven when every served child is; the parent has no form of its own, so the
  children's receipts are its receipts and it reads \`ledger_receipt=yes\` once
  they are all proved. \`2 of 5\` is the difference between "some evidence" and
  "nothing proved". The denominator is served children: an unserved child has
  no surface, so it can neither prove nor block the parent.
- \`selector_own_ledger\` records whether a ledger receipt names the parent code
  itself, matched case-insensitively. It is not proof - \`ledger_receipt\` is the
  all-children rule - but it separates "the parent has its own row of evidence"
  from "only the children do", and it is why the case normalisation matters:
  the WorkSpaces menu is \`amazonWorkSpaces\` while its Personal child and the
  receipt that proves it are \`amazonWorkspaces\`.
- The \`runtime\` columns of a selector are the evaluation of its
  \`defaultTemplates\` children, which is what the calculator configures when the
  service is added with defaults.

## P0 - top services

${table(p0, compact)}

## P1 - visible blocked or partial

${table(p1, compact)}

## P2 - visible clean without a receipt

${table(p2, compact)}

## P3 - remaining services

${table(p3, compact)}

## Selectors

Every \`subServiceSelector\` row, with the children it declares and how many of
the served ones hold a ledger receipt. A parent is only proven when all of its
children are, so read \`selector_proved\` - \`2 of 5\` is not "nothing proved".

${table(selectors, selectorColumns)}

## Rebuild

\`\`\`sh
npm run coverage
npm run coverage -- --evaluate --offline
npm run receipt-queue
\`\`\`
`;
await writeFile(args.markdown, markdown, "utf8");

// The receipt queue is written here too, from the rows this run just built, so
// the published work list can never be a stale copy of the matrix.
await writeFile(args.queue, renderReceiptQueue(rows, { source: args.csv }), "utf8");

if (skipped.length > 0) {
  process.stderr.write(`skipped ${skipped.length} definitions:\n${skipped.join("\n")}\n`);
}
process.stdout.write(`wrote ${rows.length} rows to ${args.csv} and ${args.markdown}\n`);
process.stdout.write(`wrote the receipt queue to ${args.queue}\n`);
process.stdout.write(`classes: ${[...counts.entries()].map(([key, value]) => `${key}=${value}`).join(", ")}\n`);
process.stdout.write(`priorities: ${[...priorityCounts.entries()].map(([key, value]) => `${key}=${value}`).join(", ")}\n`);
