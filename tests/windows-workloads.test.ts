import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  reservedRate,
  type Ec2Instance,
  type Ec2PriceData,
} from "../src/data/ec2-pricing.ts";
import {
  associatedOperatingSystem,
  expandWindowsTemplate,
  groupStorageVolumes,
  instanceOptimizeOptions,
  instanceRateCosts,
  instanceUpfrontCosts,
  matchConditionalOption,
  priceSelectors,
  recommendInstance,
  resolveLicenseState,
  resolveWorkflow,
  sqlLicenseCores,
  savedDedicatedHostWorkflow,
  storageMath,
  sumDedicatedHostCosts,
  windowsConfigSummary,
  type StorageLimits,
  type StoragePriceSet,
  type WindowsMachine,
  type WindowsNavigatorEntry,
  type WindowsStrategy,
  type WindowsVolume,
} from "../src/engine/windows-workloads.ts";
import { prepareWindows, validateVolume, type WindowsPrefetch } from "../src/engine/windows-loader.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import { evaluateInput } from "../src/engine/inputs.ts";
import type { Component, ServiceDefinition, Template } from "../src/data/definitions.ts";
import type { PricingFile } from "../src/data/pricing.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

/* ------------------------------------------------------------------ *
 * live definitions used by the pure tests (copied shapes, not the
 * downloaded definition, so the tests stay offline)
 * ------------------------------------------------------------------ */

const TENANCY: Component = {
  type: "input",
  subType: "workloadsConditionalComponent",
  id: "tenancyWorkflow",
  storeVariable: "workflow",
  refer: [
    "bringWindowsLicense",
    "windowsLicensePurchaseDate",
    "bringSQLLicense",
    "haveSoftwareAssurance",
    "sqlLicensePurchaseDate",
  ],
  options: [
    {
      subType: "alert",
      storeValue: "dedicated",
      conditions: [
        [
          { componentId: "bringWindowsLicense", value: true },
          { componentId: "windowsLicensePurchaseDate", value: "before" },
          { componentId: "bringSQLLicense", value: true },
          { componentId: "haveSoftwareAssurance", value: true },
        ],
      ],
    },
    {
      subType: "alert",
      storeValue: "dedicated",
      conditions: [
        [
          { componentId: "bringWindowsLicense", value: true },
          { componentId: "windowsLicensePurchaseDate", value: "before" },
        ],
      ],
    },
    {
      subType: "alert",
      storeValue: "dedicated",
      conditions: [
        [
          { componentId: "bringSQLLicense", value: true },
          { componentId: "sqlLicensePurchaseDate", value: "before" },
        ],
      ],
    },
    {
      subType: "alert",
      storeValue: "shared",
      conditions: [
        [{ componentId: "bringSQLLicense", value: true }],
        [{ componentId: "bringSQLLicense", value: true }, { componentId: "haveSoftwareAssurance", value: true }],
      ],
    },
    {
      subType: "alert",
      storeValue: "shared",
      conditions: [[]],
    },
  ],
};

const SQL_DATE: Component = {
  type: "input",
  subType: "workloadsConditionalComponent",
  id: "sqlLicensePurchaseDate",
  storeVariable: "sqlLicensePurchaseDate",
  refer: ["bringSQLLicense", "haveSoftwareAssurance"],
  options: [
    {
      subType: "radioGroup",
      items: [
        { value: "before", label: "Before" },
        { value: "after", label: "After" },
        { value: "unsure", label: "Unsure" },
      ],
      conditions: [[{ componentId: "bringSQLLicense", value: true }]],
    },
  ],
};

const SQL_CHECKBOXES: Component = {
  type: "input",
  subType: "conditionalCheckboxes",
  id: "sqlLicenseCheckboxes",
  options: [
    { id: "bringSQLLicense", visible: true, prechecked: true },
    {
      id: "haveSoftwareAssurance",
      visible: false,
      prechecked: true,
      refers: [{ variableId: "bringSQLLicense", condition: true }],
    },
  ],
};

const WINDOWS_CHECKBOXES: Component = {
  type: "input",
  subType: "conditionalCheckboxes",
  id: "windowsLicenseCheckboxes",
  options: [{ id: "bringWindowsLicense", visible: true }],
};

function license(overrides: Record<string, unknown> = {}) {
  return resolveLicenseState(
    [WINDOWS_CHECKBOXES, SQL_CHECKBOXES],
    [SQL_DATE, TENANCY],
    overrides
  );
}

/* ------------------------------------------------------------------ *
 * licence + tenancy graph
 * ------------------------------------------------------------------ */

test("the default licence answers resolve to shared tenancy", () => {
  const state = license();
  assert.equal(state.bringWindowsLicense, false);
  assert.equal(state.bringSQLLicense, true);
  assert.equal(state.haveSoftwareAssurance, true);
  // The purchase-date radio is not shown while Software Assurance is present.
  assert.equal(state.sqlLicensePurchaseDate, null);
  assert.equal(resolveWorkflow(TENANCY, state, {}).workflow, "shared");
});

test("SQL BYOL without Software Assurance forces dedicated hosts", () => {
  const state = license({ haveSoftwareAssurance: false });
  assert.equal(state.sqlLicensePurchaseDate, "before");
  assert.equal(resolveWorkflow(TENANCY, state, {}).workflow, "dedicated");
});

test("Windows BYOL purchased before Oct 2019 forces dedicated hosts", () => {
  const state = license({ bringWindowsLicense: true });
  // windowsLicensePurchaseDate has no option in this fixture, so the answer is
  // pinned to drive the branch.
  state.windowsLicensePurchaseDate = "before";
  assert.equal(resolveWorkflow(TENANCY, state, {}).workflow, "dedicated");
});

test("a workflow override that live cannot offer fails closed", () => {
  const state = license({ haveSoftwareAssurance: false });
  assert.throws(
    () => resolveWorkflow(TENANCY, state, { workflow: "shared" }),
    /not offered for these licence answers/
  );
});

test("a pinned purchase date that the radio does not offer fails closed", () => {
  assert.throws(
    () =>
      resolveLicenseState([WINDOWS_CHECKBOXES, SQL_CHECKBOXES], [SQL_DATE, TENANCY], {
        haveSoftwareAssurance: false,
        sqlLicensePurchaseDate: "2018",
      }),
    /is not offered/
  );
});

test("conditional options compare raw values, not truthiness", () => {
  const option = matchConditionalOption(SQL_DATE, {
    bringSQLLicense: true,
    haveSoftwareAssurance: false,
  });
  assert.ok(option);
  assert.equal(
    matchConditionalOption(SQL_DATE, {
      bringSQLLicense: true,
      haveSoftwareAssurance: true,
    }),
    null
  );
});

test("unchecking SQL BYOL hides Software Assurance and keeps shared tenancy", () => {
  // Live `Vn` (bundle 646167) forces an option that stops being visible to
  // `null` instead of leaving its prechecked answer behind. Keeping `true` here
  // made the tenancy matcher miss every option (a checked, hidden answer is
  // truthy for the shared `[]` condition) and the service failed closed on a
  // configuration the live editor prices.
  const state = license({ bringSQLLicense: false });
  assert.equal(state.bringSQLLicense, false);
  assert.equal(state.checkedStates.haveSoftwareAssurance, null);
  assert.equal(state.haveSoftwareAssurance, false);
  assert.equal(state.sqlLicensePurchaseDate, null);
  assert.equal(resolveWorkflow(TENANCY, state, {}).workflow, "shared");
});

test("a checked answer for an option the licence answers hide fails closed", () => {
  // Live cannot hold that answer: the checkbox is not rendered and its state is
  // `null`. Pricing it would switch the tenancy the user asked for.
  assert.throws(
    () => license({ bringSQLLicense: false, haveSoftwareAssurance: true }),
    /cannot be checked for these licence answers/
  );
});

test("the licence cards save a hidden checkbox as null, like live", () => {
  const definition = {
    serviceCode: "windowsWorkloads",
    version: "1.0.35",
    templates: [],
    mappingDefinitions: [],
  } as unknown as ServiceDefinition;
  const template = {
    id: "licensing",
    cards: [
      {
        title: "Licensing",
        inputSection: { components: [WINDOWS_CHECKBOXES, SQL_CHECKBOXES] },
      },
    ],
  } as unknown as Template;
  const evaluated = evaluateTemplate({
    definition,
    template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({}),
    overrides: { bringSQLLicense: false },
    ...regionMaps(),
    columnForms: new Map(),
    windows: {
      ...prefetch(machine()),
      license: resolveLicenseState(
        [WINDOWS_CHECKBOXES, SQL_CHECKBOXES],
        [SQL_DATE, TENANCY],
        { bringSQLLicense: false }
      ),
    },
  });
  // Live `Wn` saves the container as `{checkedStates}` and each option as its
  // own component (`Gn`, bundle 647020).
  assert.deepEqual(evaluated.calculationComponents["sqlLicenseCheckboxes"], {
    checkedStates: { bringSQLLicense: false, haveSoftwareAssurance: null },
  });
  assert.deepEqual(evaluated.calculationComponents["haveSoftwareAssurance"], {
    value: null,
  });
  assert.deepEqual(evaluated.calculationComponents["bringSQLLicense"], { value: false });
});

/* ------------------------------------------------------------------ *
 * dropdown / OS mapping
 * ------------------------------------------------------------------ */

test("associated operating system drops BYOL, developer and no-SQL suffixes", () => {
  assert.equal(associatedOperatingSystem("windows-li", "std-li"), "windows-std");
  assert.equal(associatedOperatingSystem("windows-li", "std-byol"), "windows");
  assert.equal(associatedOperatingSystem("windows-li", "developer-li"), "windows");
  assert.equal(associatedOperatingSystem("windows-li", "no-sql"), "windows");
  assert.equal(associatedOperatingSystem("linux", "enterprise-li"), "linux-enterprise");
  assert.equal(associatedOperatingSystem("rhel", undefined), "rhel");
});

test("price selectors match the live module 330 table", () => {
  assert.deepEqual(priceSelectors("windows-std"), {
    operatingSystem: "Windows",
    preInstalledSw: "SQL Std",
  });
  assert.deepEqual(priceSelectors("windows-enterprise"), {
    operatingSystem: "Windows",
    preInstalledSw: "SQL Ent",
  });
  assert.deepEqual(priceSelectors("rhel-web"), {
    operatingSystem: "RHEL",
    preInstalledSw: "SQL Web",
  });
});

/* ------------------------------------------------------------------ *
 * instance maths (module 561)
 * ------------------------------------------------------------------ */

function instance(overrides: Partial<Ec2Instance> = {}): Ec2Instance {
  return {
    instanceType: "m5.large",
    attributes: {
      "aws:ec2:instanceType": "m5.large",
      "aws:ec2:vcpu": "2",
      "aws:ec2:memory": "8 GiB",
      "aws:ec2:currentGeneration": "Yes",
      "aws:ec2:physicalProcessor": "Intel Xeon Platinum 8175",
    },
    onDemandRate: 0.188,
    price: {
      "standard:1yr:NoUpfront": reservedRate(0.1404, 0, "1yr")!,
      "standard:1yr:AllUpfront": reservedRate(0, 216.0, "1yr")!,
      "instanceSavings:1yr:NoUpfront": {
        adjustedMonthlyRate: 90,
        effectiveHourlyRate: 0.12328767123287671,
        monthlyRate: 90,
        upfrontRate: 0,
        savingsPlanRate: 0.12328767123287671,
      },
    },
    spotAvgDiscount: 0,
    ...overrides,
  };
}

const RESERVED: WindowsStrategy = {
  attributeId: "standard:1yr:NoUpfront",
  model: "standard",
  term: "1yr",
  payment: "NoUpfront",
};

test("reserved instance maths reproduces the live quantity x rate x 730 arithmetic", () => {
  const costs = instanceRateCosts(instance(), RESERVED, 2)!;
  assert.equal(costs.unitHourlyCost, 0.1404);
  assert.equal(costs.totalHourlyCost, 0.2808);
  assert.equal(costs.totalMonthlyCost, 204.98);
  assert.equal(costs.unitMonthlyCost, 102.49);
  assert.equal(costs.firstYearRateCost, 2459.81);
  const upfront = instanceUpfrontCosts(instance(), RESERVED, 2)!;
  assert.deepEqual(upfront, { totalUpfrontCost: 0, unitUpfrontCost: 0 });
});

test("on-demand instance maths reads the on-demand rate and zero upfront", () => {
  const plan: WindowsStrategy = {
    attributeId: "ondemand:1yr:NoUpfront",
    model: "ondemand",
    term: "1yr",
    payment: "NoUpfront",
  };
  const costs = instanceRateCosts(instance(), plan, 3)!;
  assert.equal(costs.totalMonthlyCost, 411.72);
  assert.equal(costs.unitMonthlyCost, 137.24);
  assert.equal(costs.firstYearRateCost, 4940.64);
  assert.deepEqual(instanceUpfrontCosts(instance(), plan, 3), {
    totalUpfrontCost: 0,
    unitUpfrontCost: 0,
  });
});

test("all-upfront reserved maths moves the quantity into the upfront subtotal", () => {
  const plan: WindowsStrategy = {
    attributeId: "standard:1yr:AllUpfront",
    model: "standard",
    term: "1yr",
    payment: "AllUpfront",
  };
  assert.deepEqual(instanceUpfrontCosts(instance(), plan, 2), {
    totalUpfrontCost: 432,
    unitUpfrontCost: 216,
  });
  assert.equal(instanceRateCosts(instance(), plan, 2)!.totalMonthlyCost, 0);
});

test("a plan the instance does not carry returns null instead of a number", () => {
  const plan: WindowsStrategy = {
    attributeId: "convertible:3yr:PartialUpfront",
    model: "convertible",
    term: "3yr",
    payment: "PartialUpfront",
  };
  assert.equal(instanceRateCosts(instance(), plan, 1), null);
  assert.equal(instanceUpfrontCosts(instance(), plan, 1), null);
});

test("optimize vCPUs offers the vCPU count plus cores x threads products", () => {
  const navigator: WindowsNavigatorEntry = { arch: ["x86_64"], cores: [1, 2], threads: [1, 2] };
  const offered = instanceOptimizeOptions(instance({ attributes: { "aws:ec2:vcpu": "4" } }), 3, navigator);
  assert.deepEqual(offered.options, [1, 2, 4]);
  assert.equal(offered.selected, 4);
  // Below the requested count the last option wins.
  assert.equal(instanceOptimizeOptions(instance({ attributes: { "aws:ec2:vcpu": "4" } }), 8, navigator).selected, 4);
});

/* ------------------------------------------------------------------ *
 * recommendation (live `Io`)
 * ------------------------------------------------------------------ */

function recommendationInstance(
  type: string,
  attributes: Record<string, string>,
  onDemandRate: number,
  reservedMonthly: number
): Ec2Instance {
  return {
    instanceType: type,
    attributes: { "aws:ec2:instanceType": type, ...attributes },
    onDemandRate,
    price: {
      "standard:1yr:NoUpfront": {
        adjustedMonthlyRate: reservedMonthly,
        effectiveHourlyRate: reservedMonthly / 730,
        monthlyRate: reservedMonthly,
        upfrontRate: 0,
      },
    },
    spotAvgDiscount: 0,
  };
}

function recommendationData(): Ec2PriceData {
  const instances = new Map<string, Ec2Instance>();
  const add = (entry: Ec2Instance): void => {
    instances.set(entry.instanceType, entry);
  };
  add(
    recommendationInstance(
      "a1.amd",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "AMD EPYC 7571" },
      0.1,
      10
    )
  );
  add(
    recommendationInstance(
      "a2.arm",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "AWS Graviton2" },
      0.2,
      20
    )
  );
  add(
    recommendationInstance(
      "t2.micro",
      { "aws:ec2:vcpu": "8", "aws:ec2:memory": "32 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.25,
      5
    )
  );
  add(
    recommendationInstance(
      "b0.small",
      { "aws:ec2:vcpu": "2", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.26,
      1
    )
  );
  add(
    recommendationInstance(
      "b0.memory",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "8 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.27,
      1
    )
  );
  add(
    recommendationInstance(
      "b0.old",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "No", "aws:ec2:physicalProcessor": "Intel" },
      0.28,
      1
    )
  );
  add(
    recommendationInstance(
      "b0.comma",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "1,952 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.29,
      1
    )
  );
  add(
    recommendationInstance(
      "b1.onDemandCheap",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.3,
      60
    )
  );
  add(
    recommendationInstance(
      "b2.reservedCheap",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.4,
      30
    )
  );
  add(
    recommendationInstance(
      "b3.reservedTie",
      { "aws:ec2:vcpu": "4", "aws:ec2:memory": "16 GiB", "aws:ec2:currentGeneration": "Yes", "aws:ec2:physicalProcessor": "Intel" },
      0.5,
      30
    )
  );
  return {
    instances,
    order: [
      "a1.amd",
      "a2.arm",
      "t2.micro",
      "b0.small",
      "b0.memory",
      "b0.old",
      "b0.comma",
      "b1.onDemandCheap",
      "b2.reservedCheap",
      "b3.reservedTie",
    ],
    requested: {
      regionName: "US East (Ohio)",
      tenancy: "Shared",
      operatingSystem: "Windows",
      preInstalledSw: "NA",
      plans: ["standard:1yr:NoUpfront"],
    },
  };
}

test("reserved recommendation picks the cheapest matching instance", () => {
  const navigator = new Map<string, WindowsNavigatorEntry>([
    ["a2.arm", { arch: ["arm64"], cores: [], threads: [] }],
  ]);
  const picked = recommendInstance(recommendationData(), navigator, {
    cpu: 4,
    memory: 16,
    filtered: ["t2", "t3", "t3a", "t4g", "r4", "m4", "c4", "d2", "g2"],
    plan: "standard:1yr:NoUpfront",
  });
  assert.equal(picked?.instanceType, "b2.reservedCheap");
});

test("savings-plan recommendation compares on-demand rates, like live", () => {
  const navigator = new Map<string, WindowsNavigatorEntry>([
    ["a2.arm", { arch: ["arm64"], cores: [], threads: [] }],
  ]);
  const picked = recommendInstance(recommendationData(), navigator, {
    cpu: 4,
    memory: 16,
    filtered: ["t2", "t3", "t3a", "t4g", "r4", "m4", "c4", "d2", "g2"],
    plan: "computeSavings:1yr:NoUpfront",
  });
  assert.equal(picked?.instanceType, "b1.onDemandCheap");
});

test("the recommendation reproduces the live comma-memory parse", () => {
  // `parseFloat("1,952 GiB".split(" ")[0])` is 1, so a large instance is not a
  // candidate for a 16 GiB request even though it has enough memory.
  const navigator = new Map<string, WindowsNavigatorEntry>();
  const withoutCandidates = recommendInstance(
    {
      instances: recommendationData().instances,
      order: ["b0.comma"],
      requested: recommendationData().requested,
    },
    navigator,
    { cpu: 4, memory: 16, filtered: [], plan: "standard:1yr:NoUpfront" }
  );
  assert.equal(withoutCandidates, undefined);
});

/* ------------------------------------------------------------------ *
 * storage maths (module 562)
 * ------------------------------------------------------------------ */

const EBS_PRICES: StoragePriceSet = {
  "General Purpose": 0.1,
  "General Purpose (gp3)": 0.08,
  "Provisioned IOPS": 0.125,
  "Provisioned IOPS (io2)": 0.125,
  "Throughput Optimized HDD": 0.045,
  "EBS IOPS": 0.065,
  "EBS IOPS (io2)": 0.065,
  "EBS IOPS (io2) Tier 2": 0.0455,
  "EBS IOPS (io2) Tier 3": 0.03185,
  "EBS IOPS (gp3)": 0.005,
  "Throughput (gp3)": 40.96,
};

const LIMITS: StorageLimits = {
  "Throughput (gp3)": { minValue: 126 },
  "EBS IOPS (gp3)": { minValue: 3001 },
  "EBS IOPS (io2)": { maxValue: 32000 },
  "EBS IOPS (io2) Tier 2": { minValue: 32001, maxValue: 64000 },
  "EBS IOPS (io2) Tier 3": { minValue: 64001 },
};

function volume(overrides: Partial<WindowsVolume>): WindowsVolume {
  return {
    id: "v1",
    volumeType: "General Purpose (gp3)",
    volumeSize: 1000,
    provisionedIops: 0,
    volumeThroughput: 0,
    ...overrides,
  };
}

test("gp3 bills storage plus only the IOPS/throughput above the free tier", () => {
  const grouped = groupStorageVolumes([
    volume({ volumeSize: 1000, provisionedIops: 5000, volumeThroughput: 325 }),
  ]);
  const result = storageMath(grouped, 1, EBS_PRICES, LIMITS);
  // 1000*0.08 + (5000-3000)*0.005 + (325-125)*(40.96/1024)
  assert.equal(result.monthlySubtotal, 98);
  const row = result.storageMath["General Purpose (gp3)"]![0]!;
  assert.equal(row.totalMonthlyCost, 98);
  assert.equal(row.unitMonthlyCost, 98);
  assert.equal(row.firstYearRateCost, 1176);
  assert.equal(row.volumeCount, 1);
});

test("gp3 free tier hides IOPS and throughput below the live thresholds", () => {
  const grouped = groupStorageVolumes([
    volume({ volumeSize: 500, provisionedIops: 3000, volumeThroughput: 125 }),
  ]);
  const result = storageMath(grouped, 3, EBS_PRICES, LIMITS);
  assert.equal(result.monthlySubtotal, 120);
});

test("io2 bills three IOPS tiers and multiplies by the machine quantity", () => {
  const grouped = groupStorageVolumes([
    volume({ volumeType: "Provisioned IOPS (io2)", volumeSize: 200, provisionedIops: 70000 }),
  ]);
  const result = storageMath(grouped, 2, EBS_PRICES, LIMITS);
  // storage 200*0.125*2 = 50
  // tier1 32000*0.065*2 = 4160, tier2 32000*0.0455*2 = 2912,
  // tier3 (70000-64000)*0.03185*2 = 382.2
  assert.equal(result.monthlySubtotal, 7504.2);
  const row = result.storageMath["Provisioned IOPS (io2)"]![0]!;
  assert.equal(row.volumeCount, 2);
  assert.equal(row.iops, 70000);
});

test("io1 uses the single IOPS rate and gp2/st1 bill storage only", () => {
  const grouped = groupStorageVolumes([
    volume({ id: "v1", volumeType: "Provisioned IOPS", volumeSize: 100, provisionedIops: 2000 }),
    volume({ id: "v2", volumeType: "General Purpose", volumeSize: 1000 }),
    volume({ id: "v3", volumeType: "Throughput Optimized HDD", volumeSize: 500 }),
  ]);
  const result = storageMath(grouped, 1, EBS_PRICES, LIMITS);
  // io1: 100*0.125 + 2000*0.065 = 142.5; gp2 100; st1 22.5
  assert.equal(result.monthlySubtotal, 265);
});

test("identical volumes merge and different sizes do not", () => {
  const grouped = groupStorageVolumes([
    volume({ id: "v1", volumeSize: 100 }),
    volume({ id: "v2", volumeSize: 100 }),
    volume({ id: "v3", volumeSize: 200 }),
  ]);
  assert.equal(grouped["General Purpose (gp3)"]!.length, 2);
  assert.equal(grouped["General Purpose (gp3)"]![0]!.quantity, 2);
  assert.equal(grouped["General Purpose (gp3)"]![1]!.quantity, 1);
});

test("a gp3 volume with a different IOPS count is a separate row", () => {
  const grouped = groupStorageVolumes([
    volume({ id: "v1", volumeSize: 100, provisionedIops: 3000 }),
    volume({ id: "v2", volumeSize: 100, provisionedIops: 4000 }),
  ]);
  assert.equal(grouped["General Purpose (gp3)"]!.length, 2);
});

test("a missing EBS price fails closed", () => {
  const grouped = groupStorageVolumes([volume({})]);
  const { ["General Purpose (gp3)"]: _omit, ...without } = EBS_PRICES;
  assert.throws(
    () => storageMath(grouped, 1, without, LIMITS),
    /no EBS price for "General Purpose \(gp3\)"/
  );
});

/* ------------------------------------------------------------------ *
 * SQL licence summary cores
 * ------------------------------------------------------------------ */

test("BYOL SQL cores honour the passive-node deduction", () => {
  assert.deepEqual(
    sqlLicenseCores([
      { sqlServerVersion: "std-byol", cores: 8, quantity: 2, passive: 1 },
      { sqlServerVersion: "enterprise-byol", cores: 4, quantity: 1, passive: 0 },
      { sqlServerVersion: "web-byol", cores: 4, quantity: 3, passive: 2 },
    ]),
    { standard: 8, enterprise: 4, web: 4 }
  );
  assert.deepEqual(
    sqlLicenseCores([{ sqlServerVersion: "std-li", cores: 8, quantity: 2, passive: 1 }]),
    { standard: 0, enterprise: 0, web: 0 }
  );
});

/* ------------------------------------------------------------------ *
 * dynamic card expansion
 * ------------------------------------------------------------------ */

test("machine cards are repeated with suffixed ids and host cards follow the workflow", () => {
  const template: Template = {
    id: "sharedTenancy",
    cards: [
      { title: "Bulk upload", tag: "host", inputSection: { components: [] } },
      {
        title: "Machine specification",
        cardType: "machineSpecification",
        tag: "shared",
        inputSection: {
          components: [
            { type: "input", subType: "inputField", id: "machineSpecificationDescription" },
            {
              type: "input",
              subType: "workloadDropdown",
              id: "machineSpecificationOperatingSystem",
              displayIf: {
                "==": [{ type: "component", id: "instanceSelectionChoice" }, "quickView"],
              },
            },
            { type: "input", subType: "radioTiles", id: "instanceSelectionChoice" },
          ],
        },
      },
    ],
  };
  const expanded = expandWindowsTemplate(template, ["a", "b"], "shared");
  assert.equal(expanded.cards!.length, 2);
  const first = expanded.cards![0]!;
  assert.equal(first.title, "Machine specification 1");
  assert.deepEqual(
    first.inputSection!.components!.map((component) => component.id),
    [
      "machineSpecificationDescription_a",
      "machineSpecificationOperatingSystem_a",
      "instanceSelectionChoice_a",
    ]
  );
  assert.deepEqual(first.inputSection!.components![1]!.displayIf, {
    "==": [{ type: "component", id: "instanceSelectionChoice_a" }, "quickView"],
  });
  const dedicated = expandWindowsTemplate(template, ["a"], "dedicated");
  assert.deepEqual(
    dedicated.cards!.map((card) => card.title),
    ["Bulk upload"]
  );
});

/* ------------------------------------------------------------------ *
 * template evaluation with a stubbed prefetch
 * ------------------------------------------------------------------ */

const EBS_FILE: PricingFile = {
  regions: {
    "US East (Ohio)": {
      "Storage General Purpose gp3 GB Mo": { price: "0.08" },
      "Storage General Purpose gp2 GB Mo": { price: "0.1" },
      "Storage Provisioned IOPS io1 GB Mo": { price: "0.125" },
      "Storage Provisioned IOPS io2 GB month": { price: "0.125" },
      "Storage Throughput Optimized HDD GB Mo": { price: "0.045" },
      "Provisioned EBS IOPS io1 Volumes per IOPS Mo": { price: "0.065" },
      "Provisioned EBS IOPS io2 Volumes per IOPS Mo": { price: "0.065" },
      "Provisioned EBS IOPS Tier 2 io2 Volumes per IOPS Mo": { price: "0.0455" },
      "Provisioned EBS IOPS Tier 3 io2 Volumes per IOPS Mo": { price: "0.03185" },
      "Provisioned EBS IOPS gp3 Volumes per IOPS Mo": { price: "0.005" },
      "Provisioned Throughput gp3 per GiBps mo": { price: "40.96" },
    },
  },
};

function ebsComponent(): Component {
  return {
    type: "pricing",
    subType: "workloadStoragePricing",
    id: "_generated_0",
    mappingDefinitionName: "ebs",
    storageTypes: {
      "General Purpose": "Storage General Purpose gp2 GB Mo",
      "General Purpose (gp3)": "Storage General Purpose gp3 GB Mo",
      "Provisioned IOPS": "Storage Provisioned IOPS io1 GB Mo",
      "Provisioned IOPS (io2)": "Storage Provisioned IOPS io2 GB month",
      "Throughput Optimized HDD": "Storage Throughput Optimized HDD GB Mo",
      "EBS IOPS": "Provisioned EBS IOPS io1 Volumes per IOPS Mo",
      "EBS IOPS (io2)": "Provisioned EBS IOPS io2 Volumes per IOPS Mo",
      "EBS IOPS (io2) Tier 2": "Provisioned EBS IOPS Tier 2 io2 Volumes per IOPS Mo",
      "EBS IOPS (io2) Tier 3": "Provisioned EBS IOPS Tier 3 io2 Volumes per IOPS Mo",
      "EBS IOPS (gp3)": "Provisioned EBS IOPS gp3 Volumes per IOPS Mo",
      "Throughput (gp3)": "Provisioned Throughput gp3 per GiBps mo",
    },
  };
}

function windowsTemplate(): Template {
  return {
    id: "sharedTenancy",
    cards: [
      {
        title: "Licensing and tenancy recommendation",
        inputSection: { components: [ebsComponent()] },
      },
      {
        title: "Pricing strategy",
        inputSection: {
          components: [
            {
              type: "input",
              subType: "pricingStrategy",
              id: "pricingStrategy",
              radioGroups: [
                {
                  value: "model",
                  options: [{ label: "Reserved", value: "reserved" }],
                  defaultOption: "reserved",
                },
                {
                  value: "term",
                  options: [{ label: "1 Year", value: "1yr" }],
                  defaultOption: "1yr",
                },
                {
                  value: "options",
                  options: [{ label: "No Upfront", value: "NoUpfront" }],
                  defaultOption: "NoUpfront",
                },
              ],
            },
          ],
        },
      },
      {
        title: "Machine specification 1",
        cardType: "machineSpecification",
        inputSection: {
          components: [
            { type: "display", subType: "instanceRecommendation", id: "instanceRecommendation_m1" },
          ],
        },
      },
      {
        title: "Show calculations",
        inputSection: { components: [] },
        mathsSection: [
          {
            components: [
              {
                type: "maths",
                subType: "workloadInstanceMath",
                id: "workloadInstanceMath",
                decimalPlaces: 2,
                subTotalIds: {
                  monthly: {
                    instanceSavings: "totalMonthlyInstanceSavingsPrice",
                    computeSavings: "totalMonthlyComputeSavingsPrice",
                    standard: "totalMonthlyStandardReservedPrice",
                    convertible: "totalMonthlyConvertibleReservedPrice",
                    ondemand: "totalOnDemandPrice",
                  },
                  upfront: "totalInstanceUpfrontPrice",
                },
              },
              {
                type: "display",
                subType: "instanceCostSummary",
                id: "instanceCostSummary",
                refer: ["workloadInstanceMath"],
                subTotalRefer: "workloadInstanceMath",
              },
              {
                type: "maths",
                subType: "workloadStorageMath",
                id: "workloadStorageMath",
                decimalPlaces: 2,
                storageTypes: Object.keys(EBS_PRICES),
                storageParametersLimit: LIMITS,
                subTotalId: "totalStorageCost",
              },
              {
                // Live's `storageCostSummary` shares the storage subtotal id.
                type: "display",
                subType: "storageCostSummary",
                id: "totalStorageCost",
                refer: ["workloadStorageMath"],
                subTotalRefer: "workloadStorageMath",
              },
              {
                type: "display",
                subType: "priceDisplay",
                id: "totalStandardReservedDisplay",
                subTotalRefer: "totalMonthlyStandardReservedPrice",
                costType: "Monthly",
                label: "Amazon EC2 Reserved instances",
              },
              {
                type: "display",
                subType: "priceDisplay",
                id: "totalStorageDisplay",
                subTotalRefer: "totalStorageCost",
                costType: "Monthly",
                label: "Amazon EBS",
              },
            ],
          },
        ],
      },
      {
        title: "License(s) Summary",
        inputSection: {
          components: [{ type: "display", subType: "sqlLicenseSummary", id: "sqlLicenseSummary" }],
        },
      },
      {
        title: "Cost details",
        cardType: "costDetails",
        inputSection: { components: [] },
        mathsSection: [
          {
            components: [
              {
                type: "display",
                subType: "instanceCostSummaryTable",
                id: "instanceCostSummaryTable",
                subTotalRefer: "workloadStorageMath",
                columnDefinitions: [
                  { id: "machineSpecification", header: "Machine specification" },
                  { id: "monthlyCost", header: "Monthly cost" },
                ],
              },
              {
                type: "display",
                subType: "storageCostSummaryTable",
                id: "storageCostSummaryTable",
                subTotalRefer: "workloadStorageMath",
                columnDefinitions: [
                  { id: "storageType", header: "Storage volume type" },
                  { id: "totalMonthlyCost", header: "Monthly cost" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function machine(overrides: Partial<WindowsMachine> = {}): WindowsMachine {
  return {
    id: "m1",
    description: "Server 1",
    operatingSystem: "windows-li",
    sqlServerVersion: "std-byol",
    associatedOperatingSystem: "windows",
    operatingSystemName: "Windows",
    preInstalledSw: "NA",
    selectionChoice: "quickView",
    cpu: 4,
    memory: 16,
    quantity: 1,
    passiveNodes: 0,
    optimizeCpus: 4,
    instance: instance(),
    storage: [volume({})],
    ...overrides,
  };
}

function prefetch(resolved: WindowsMachine): WindowsPrefetch {
  return {
    workflow: "shared",
    machineIds: ["m1"],
    machines: new Map([["m1", resolved]]),
    priceByOs: new Map(),
    navigator: new Map(),
    strategy: RESERVED,
    license: {
      checkedStates: {
        bringWindowsLicense: false,
        bringSQLLicense: true,
        haveSoftwareAssurance: true,
      },
      bringWindowsLicense: false,
      bringSQLLicense: true,
      haveSoftwareAssurance: true,
      windowsLicensePurchaseDate: null,
      sqlLicensePurchaseDate: null,
    },
    filteredInstances: [],
    template: windowsTemplate(),
    overrides: {},
  };
}

function evaluate(resolved: WindowsMachine, extra: { dynamicCards?: string[] | undefined } = {}) {
  return evaluatePrefetch(prefetch(resolved), extra);
}

function evaluatePrefetch(
  windows: WindowsPrefetch,
  extra: { dynamicCards?: string[] | undefined } = {}
) {
  const definition = {
    serviceCode: "windowsWorkloads",
    version: "1.0.35",
    templates: [],
    mappingDefinitions: [],
  } as unknown as ServiceDefinition;
  return evaluateTemplate({
    definition,
    template: windows.template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({ ebs: EBS_FILE }),
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
    windows,
    ...(extra.dynamicCards ? { dynamicCards: extra.dynamicCards } : {}),
  });
}

function livePayload(name: "shared" | "dedicated"): {
  calculationComponents: Record<string, Record<string, unknown>>;
  configSummary: string;
  serviceCost: Record<string, number>;
} {
  return JSON.parse(
    readFileSync(`tests/fixtures/windows-workloads-live-${name}.json`, "utf8")
  ).service;
}

test("the pricing strategy is saved in live's words, not in its ids", () => {
  // Live `convertToSaveFormat` (bundle 548773) stores the model as its id but
  // the term as its label and the payment as `None`/`Partial`/`Full`.
  // Rehydration indexes its own tables with those strings (bundle 2998853), so
  // an id in either slot makes the calculator fail the component and mark the
  // whole service read-only. Measured on live 2026-11-30: receipts/probes/
  // w42-windows-save-format.json.
  assert.deepEqual(evaluateInput(STRATEGY, inputContext()).saved, {
    value: { model: "reserved", term: "1 Year", upfrontPayment: "None" },
  });
  assert.deepEqual(
    evaluateInput(
      STRATEGY,
      inputContext({
        pricingStrategy: { model: "convertible", term: "3yr", upfrontPayment: "AllUpfront" },
      })
    ).saved,
    { value: { model: "convertible", term: "3 Year", upfrontPayment: "Full" } }
  );
});

test("the expanded dynamic card list is saved under the template id", () => {
  // Live's card renderer keeps the machine card ids in state under the
  // template id (`sharedTenancy`), and its windows price generator walks that
  // list (`e.sharedTenancy.value`, bundle 9285000). Without it the generator
  // throws and live answers with no price sets.
  const evaluated = evaluate(machine(), { dynamicCards: ["m1"] });
  assert.deepEqual(evaluated.calculationComponents.sharedTenancy, { value: ["m1"] });
  const dedicated = evaluate(machine(), { dynamicCards: [] });
  assert.deepEqual(dedicated.calculationComponents.sharedTenancy, { value: [] });
});

test("live's config summary is reproduced from live's own saved payloads", () => {
  // The calculator builds this sentence from the saved components instead of
  // joining per-component summaries (bundle 404871). Feeding live's own payload
  // back through the engine's generator is the exact check: the strings must be
  // identical for both surfaces.
  for (const name of ["shared", "dedicated"] as const) {
    const live = livePayload(name);
    assert.equal(
      windowsConfigSummary(live.calculationComponents as never),
      live.configSummary,
      `${name} config summary`
    );
  }
});

test("both pricing strategies and the review workflow are saved whichever tenancy is in force", () => {
  // Live's rehydration fails the hidden component when it is absent
  // (`Could not parse parse saved value for a saved component`), so both
  // strategies exist on both paths, and `dhRecommendationWorkflow` is saved on
  // shared tenancy with the instruction card's subType and empty state.
  const shared = evaluate(machine());
  assert.deepEqual(shared.calculationComponents["pricingStrategy"], {
    value: { model: "reserved", term: "1 Year", upfrontPayment: "None" },
  });
  assert.deepEqual(shared.calculationComponents["pricingStrategyDedicatedHosts"], {
    value: { model: "reserved", term: "1 Year", upfrontPayment: "None" },
  });
  const sharedWorkflow = shared.calculationComponents[
    "dhRecommendationWorkflow"
  ] as unknown as Record<string, unknown>;
  assert.equal(sharedWorkflow["subType"], "workflowInstruction");
  assert.deepEqual(sharedWorkflow["value"], {
    uploadedFile: null,
    recommendationResult: [],
    hostToServersMapping: {},
    hostToLicensesMapping: {},
    machineSpecs: {},
    recommendationInProgress: false,
  });
  // Live stores `workflow`, not the definition's own `tenancyWorkflow` id.
  assert.equal(shared.calculationComponents["tenancyWorkflow"], undefined);

  // Dedicated: the machine card is hidden, but live still saves the maths
  // entries (empty) and the upload workflow with the CSV text.
  const dedicated = evaluatePrefetch({
    ...prefetch(machine()),
    workflow: "dedicated",
    machines: new Map(),
    template: {
      id: "sharedTenancy",
      cards: [{ title: "Licensing", inputSection: { components: [] } }],
    },
    strategies: {
      pricingStrategy: { ...RESERVED, model: "reserved" },
      pricingStrategyDedicatedHosts: { ...RESERVED, model: "reserved" },
    },
    license: {
      checkedStates: { bringWindowsLicense: true },
      bringWindowsLicense: true,
      bringSQLLicense: false,
      haveSoftwareAssurance: false,
      windowsLicensePurchaseDate: "before",
      sqlLicensePurchaseDate: null,
    },
    dedicated: {
      workflow: {
        recommendationResult: [
          { id: 0, hostFamily: "m6a", description: "Host 1", instances: 1 } as never,
          { id: 1, hostFamily: "c5d", description: "Host 2", instances: 1 } as never,
        ],
        recommendationInProgress: false,
        hostToServersMapping: { "0": ["server-1"], "1": ["server-0"] },
        hostToLicensesMapping: {},
        machineSpecs: {
          "server-0": {
            id: 0,
            machineSpecification: "web tier",
            operatingSystem: "Windows Server Standard 2019",
            sqlEdition: "SQL Server Standard 2019",
            vCPU: 2,
            memoryGiB: 4,
            quantity: 1,
            instanceType: "c5d.large",
          },
        },
      },
      costTableItems: [],
      pricingMap: {},
      plan: { model: "reserved", term: "1yr", payment: "NoUpfront" },
      includeInstanceFee: false,
      allText:
        "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
        "web tier,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1",
    },
  });
  assert.deepEqual(dedicated.calculationComponents["workloadInstanceMath"], {
    subType: "workloadInstanceMath",
    value: {},
  });
  assert.deepEqual(dedicated.calculationComponents["workloadStorageMath"], {
    subType: "workloadStorageMath",
    value: {},
  });
  const workflow = dedicated.calculationComponents[
    "dhRecommendationWorkflow"
  ] as unknown as Record<string, unknown>;
  assert.equal(workflow["subType"], "uploadTable");
  const value = workflow["value"] as Record<string, unknown>;
  assert.deepEqual(value["uploadedFile"], {});
  assert.equal(
    value["allText"],
    "Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity\n" +
      "web tier,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1"
  );
  assert.deepEqual(
    (value["machineSpecs"] as Record<string, Record<string, unknown>>)["server-0"]![
      "vCPU"
    ],
    "2"
  );
  assert.deepEqual(dedicated.calculationComponents["pricingStrategy"], {
    value: { model: "reserved", term: "1 Year", upfrontPayment: "None" },
  });
});

test("the dedicated-host tables are saved under live's names and shapes", () => {
  const workflow = {
    recommendationResult: [
      { id: 0, hostFamily: "m6a", description: "Host 1", instances: 1 } as never,
    ],
    recommendationInProgress: false as const,
    hostToServersMapping: {},
    hostToLicensesMapping: {},
    machineSpecs: {},
  };
  const saved = savedDedicatedHostWorkflow(workflow, { workflow: "dedicated" });
  assert.equal(saved["subType"], "uploadTable");
  assert.deepEqual(saved["value"], {
    uploadedFile: null,
    recommendationResult: workflow.recommendationResult,
    hostToServersMapping: {},
    hostToLicensesMapping: {},
    machineSpecs: {},
    recommendationInProgress: false,
  });
});

test("shared tenancy template prices the instance and storage subtotals", () => {
  const evaluated = evaluate(machine());
  // m5.large reserved 1yr NoUpfront: 0.1404 * 730 = 102.492; + gp3 1000 GB 80
  assert.equal(evaluated.values.get("totalMonthlyStandardReservedPrice"), 102.49);
  assert.equal(evaluated.values.get("totalStorageCost"), 80);
  assert.equal(evaluated.values.get("totalInstanceUpfrontPrice"), 0);
  assert.equal(evaluated.serviceCost.monthly, 182.49);
  // Live's save builder stores the quantity and vCPU count as the strings its
  // inputs hold and keeps the `subType` key (bundle 8965450).
  assert.deepEqual(evaluated.calculationComponents["workloadInstanceMath"], {
    subType: "workloadInstanceMath",
    value: {
      m1: {
        instanceType: "m5.large",
        quantity: "1",
        sqlServer: "std-byol",
        vcpus: "4",
        windowsServer: "windows-li",
      },
    },
  });
  assert.deepEqual(evaluated.calculationComponents["workloadStorageMath"], {
    subType: "workloadStorageMath",
    value: {
      m1: {
        "General Purpose (gp3)": [
          { iops: 0, throughput: 0, volumeCount: 1, volumeSize: 1000 },
        ],
      },
    },
  });
});

test("quantity, io2 tiers and BYOL cores price together", () => {
  const resolved = machine({
    instance: instance({
      instanceType: "m5.xlarge",
      attributes: {
        "aws:ec2:instanceType": "m5.xlarge",
        "aws:ec2:vcpu": "4",
        "aws:ec2:memory": "16 GiB",
        "aws:ec2:currentGeneration": "Yes",
        "aws:ec2:physicalProcessor": "Intel Xeon",
      },
      price: {
        "standard:1yr:NoUpfront": {
          adjustedMonthlyRate: 146,
          effectiveHourlyRate: 0.2,
          monthlyRate: 146,
          upfrontRate: 0,
        },
      },
    }),
    cpu: 8,
    optimizeCpus: 8,
    quantity: 2,
    passiveNodes: 1,
    storage: [
      volume({
        volumeType: "Provisioned IOPS (io2)",
        volumeSize: 200,
        provisionedIops: 40000,
      }),
    ],
  });
  const evaluated = evaluate(resolved);
  // 2 * 0.2 * 730 = 292; io2 200 GB + 40000 IOPS over two machines = 4938
  assert.equal(evaluated.values.get("totalMonthlyStandardReservedPrice"), 292);
  assert.equal(evaluated.values.get("totalStorageCost"), 4938);
  assert.equal(evaluated.serviceCost.monthly, 5230);
  // The licence summary is rendered, not saved (`sqlLicenseSummary` is absent
  // from both live reference payloads).
  assert.equal(evaluated.calculationComponents["sqlLicenseSummary"], undefined);
  assert.deepEqual(evaluated.values.get("sqlLicenseSummary"), {
    sqlServerStandard: 8,
    sqlServerEnterprise: 0,
    sqlServerWeb: 0,
  });
  const stored = evaluated.calculationComponents["workloadStorageMath"] as {
    value: Record<string, Record<string, Array<Record<string, number>>>>;
  };
  // io2 has no throughput control, so the saved row omits it (live's save
  // builder writes `iops`/`throughput` straight from the cost row).
  assert.deepEqual(stored.value.m1!["Provisioned IOPS (io2)"]![0], {
    iops: 40000,
    volumeCount: 2,
    volumeSize: 200,
  });
});


/* ------------------------------------------------------------------ *
 * loader fail-closed rules
 * ------------------------------------------------------------------ */

const STRATEGY: Component = {
  type: "input",
  subType: "pricingStrategy",
  id: "pricingStrategy",
  radioGroups: [
    {
      value: "model",
      options: [
        { label: "Standard Reserved Instances", value: "reserved" },
        { label: "Amazon EC2 Instance Savings Plans", value: "instanceSavings" },
        { label: "Convertible Reserved Instances", value: "convertible" },
        { label: "Compute Savings Plans", value: "computeSavings" },
        { label: "On-Demand Instances", value: "ondemand" },
      ],
      defaultOption: "reserved",
    },
    {
      value: "term",
      options: [
        { label: "1 Year", value: "1yr" },
        { label: "3 Year", value: "3yr" },
      ],
      defaultOption: "1yr",
    },
    {
      value: "options",
      options: [
        { label: "No Upfront", value: "NoUpfront" },
        { label: "Partial Upfront", value: "PartialUpfront" },
        { label: "Full Upfront", value: "AllUpfront" },
      ],
      defaultOption: "NoUpfront",
    },
  ],
};

function loaderTemplate(): Template {
  return {
    id: "sharedTenancy",
    cards: [
      {
        title: "Licensing",
        inputSection: {
          components: [WINDOWS_CHECKBOXES, SQL_CHECKBOXES, SQL_DATE, TENANCY],
        },
      },
      { title: "Pricing strategy", inputSection: { components: [STRATEGY] } },
      {
        title: "Machine specification",
        cardType: "machineSpecification",
        inputSection: {
          components: [
            { type: "input", subType: "numericInput", id: "cpuInput", defaultValue: 4 },
            { type: "input", subType: "numericInput", id: "memoryInput", defaultValue: 16 },
          ],
        },
      },
    ],
  };
}

function loaderDefinition(): ServiceDefinition {
  return {
    serviceCode: "windowsWorkloads",
    version: "1.0.35",
    mappingDefinitions: [],
    templates: [],
  } as unknown as ServiceDefinition;
}

test("savings plans fail closed because live never fetches their rate", async () => {
  await assert.rejects(
    prepareWindows({
      definition: loaderDefinition(),
      template: loaderTemplate(),
      overrides: { pricingStrategy: { model: "computeSavings" } },
      regionCode: "us-east-1",
      regionName: "US East (N. Virginia)",
    }),
    /does not price computeSavings plans/
  );
});

test("a pricing strategy the radio does not offer fails closed", async () => {
  await assert.rejects(
    prepareWindows({
      definition: loaderDefinition(),
      template: loaderTemplate(),
      overrides: { pricingStrategy: { model: "standard" } },
      regionCode: "us-east-1",
      regionName: "US East (N. Virginia)",
    }),
    /model "standard" is not offered/
  );
});


test("storage volumes keep the live editor's validations", () => {
  assert.doesNotThrow(() => validateVolume(volume({})));
  assert.throws(
    () =>
      validateVolume(
        volume({ volumeType: "Provisioned IOPS (io2)", volumeSize: 100, provisionedIops: 0 })
      ),
    /IOPS must be between 1 and 256000/
  );
  assert.throws(() => validateVolume(volume({ volumeSize: 0 })), /between 1 and 65536/);
  assert.throws(() => validateVolume(volume({ volumeThroughput: 4001 })), /4000 MiB\/s/);
});

/* ------------------------------------------------------------------ *
 * component handlers: one proof per allowlisted subtype
 * ------------------------------------------------------------------ */

function inputContext(
  overrides: Record<string, unknown> = {},
  resolved: WindowsMachine = machine(),
  extra: Partial<WindowsPrefetch> = {}
): Parameters<typeof evaluateInput>[1] {
  return {
    serviceCode: "windowsWorkloads",
    templateId: "sharedTenancy",
    overrides,
    regionName: "US East (Ohio)",
    prices: resolverFor({ ebs: EBS_FILE }),
    ...regionMaps(),
    columnForms: new Map(),
    windows: { ...prefetch(resolved), ...extra },
  };
}

test("conditionalCheckboxes stores each option as its own component", () => {
  const result = evaluateInput(
    {
      type: "input",
      subType: "conditionalCheckboxes",
      id: "sqlLicenseCheckboxes",
      options: [{ id: "bringSQLLicense" }, { id: "haveSoftwareAssurance" }],
    },
    inputContext()
  );
  assert.deepEqual(result.value, {
    checkedStates: { bringSQLLicense: true, haveSoftwareAssurance: true },
  });
  assert.equal(result.extraValues?.["bringSQLLicense"], true);
  assert.deepEqual(result.extraSaved?.["haveSoftwareAssurance"], { value: true });
});

test("workloadsConditionalComponent stores the resolved workflow and date", () => {
  const workflow = evaluateInput(
    { type: "input", subType: "workloadsConditionalComponent", id: "tenancyWorkflow", storeVariable: "workflow" },
    inputContext()
  );
  assert.equal(workflow.value, "shared");
  assert.deepEqual(workflow.extraSaved, { workflow: { value: "shared" } });

  const date = evaluateInput(
    {
      type: "input",
      subType: "workloadsConditionalComponent",
      id: "sqlLicensePurchaseDate",
      storeVariable: "sqlLicensePurchaseDate",
    },
    inputContext()
  );
  assert.equal(date.value, null);

  // An alert/text option carries no `storeVariable`, so it writes nothing.
  const alert = evaluateInput(
    { type: "input", subType: "workloadsConditionalComponent", id: "sqlLicenseAlert" },
    inputContext()
  );
  assert.equal(alert.present, false);
});

test("inputField saves the machine description and its summary", () => {
  const result = evaluateInput(
    {
      type: "input",
      subType: "inputField",
      id: "machineSpecificationDescription_m1",
      label: "Machine description",
      value: "Server",
      displayInConfigSummary: true,
    },
    inputContext()
  );
  assert.equal(result.value, "Server 1");
  assert.deepEqual(result.saved, { value: "Server 1" });
  assert.equal(result.configSummary, "Machine description (Server 1)");
});

test("workloadDropdown writes the selected id, label and attribute for each role", () => {
  const os = evaluateInput(
    {
      type: "input",
      subType: "workloadDropdown",
      id: "machineSpecificationOperatingSystem_m1",
      label: "Operating system",
      attributeId: "machineSpecificationOperatingSystem",
      options: [
        { id: "windows-li", label: "Windows Server" },
        { id: "linux", label: "Linux" },
      ],
    },
    inputContext()
  );
  assert.deepEqual(os.value, {
    selectedId: "windows-li",
    selectedLabel: "Windows Server",
    attributeId: "machineSpecificationOperatingSystem",
  });

  const sql = evaluateInput(
    {
      type: "input",
      subType: "workloadDropdown",
      id: "machineSpecificationSQLServerVersion_m1",
      label: "SQL Server edition",
      options: [
        { id: "no-sql", label: "Don't include SQL Server" },
        { id: "std-byol", label: "SQL Server Standard" },
      ],
    },
    inputContext()
  );
  assert.equal((sql.value as Record<string, unknown>)["selectedId"], "std-byol");

  // Optimize vCPUs is dynamic: the offered list is the instance's vCPU count
  // plus every cores x threads product, and the summary uses the number.
  const optimize = evaluateInput(
    {
      type: "input",
      subType: "workloadDropdown",
      id: "optimizeCpus_m1",
      label: "Optimize vCPUs",
      displayInConfigSummary: true,
      dynamicOptions: true,
    },
    inputContext({}, machine({ optimizeCpus: 8 }), {
      navigator: new Map([
        ["m5.large", { arch: ["x86_64"], cores: [1, 2], threads: [1, 2] }],
      ]),
    })
  );
  const value = optimize.value as Record<string, unknown>;
  assert.equal(value["selectedId"], "8");
  assert.deepEqual(
    (value["newOptions"] as Array<{ id: string }>).map((option) => option.id),
    ["1", "2", "4"]
  );
  assert.equal(optimize.configSummary, "Optimize vCPUs (8)");
});

test("windowsWorkloadStorage saves the repeater entries and summarises them", () => {
  const result = evaluateInput(
    {
      type: "input",
      subType: "windowsWorkloadStorage",
      id: "machineSpecificationStorage_m1",
      label: "Storage volumes per specification",
      displayInConfigSummary: true,
      volumeTypes: [{ id: "General Purpose (gp3)", label: "General Purpose SSD (gp3)" }],
    },
    inputContext({}, machine({
      storage: [
        volume({ id: "v1", volumeSize: 500, provisionedIops: 4000, volumeThroughput: 250 }),
        volume({ id: "v2", volumeType: "Provisioned IOPS (io2)", volumeSize: 200, provisionedIops: 40000 }),
      ],
    }))
  );
  // `Fi.convertToSaveFormat` (bundle 678754) saves the text fields as strings
  // and JSON drops the ones the editor does not show, giving the empty object
  // live's reference payload carries for io2's volumeThroughput.
  assert.deepEqual(result.saved, {
    value: {
      v1: {
        volumeType: { value: "General Purpose (gp3)" },
        provisionedIops: { value: "4000" },
        volumeSize: { value: "500" },
        volumeThroughput: { value: "250" },
      },
      v2: {
        volumeType: { value: "Provisioned IOPS (io2)" },
        provisionedIops: { value: "40000" },
        volumeSize: { value: "200" },
        volumeThroughput: {},
      },
    },
  });
  assert.equal(
    result.configSummary,
    "Volume #1 : General Purpose (gp3) with 500 GB, Volume #2 : Provisioned IOPS (io2) with 40000 provisioned iops and 200 GB"
  );
});

test("sqlPassiveNode writes the count but only summarises a non-zero one", () => {
  const zero = evaluateInput(
    {
      type: "input",
      subType: "sqlPassiveNode",
      id: "machineSpecificationSqlPassiveNode_m1",
      label: "Number of passive instances",
      displayInConfigSummary: true,
    },
    inputContext()
  );
  assert.equal(zero.value, 0);
  assert.equal(zero.configSummary, undefined);

  const two = evaluateInput(
    {
      type: "input",
      subType: "sqlPassiveNode",
      id: "machineSpecificationSqlPassiveNode_m1",
      label: "Number of passive instances",
      displayInConfigSummary: true,
    },
    inputContext({}, machine({ passiveNodes: 2 }))
  );
  assert.equal(two.value, 2);
  assert.equal(two.configSummary, "Number of passive instances (2)");
});

test("workloadsInstanceSearch saves nothing (live rebuilds it from the maths)", () => {
  const result = evaluateInput(
    {
      type: "input",
      subType: "workloadsInstanceSearch",
      id: "instanceTypeSearch_m1",
      label: "Advance Amazon EC2 instance",
    },
    inputContext({}, machine({ selectionChoice: "advancedView" }))
  );
  // The instance type lives in `workloadInstanceMath.value[cardId]`; live's
  // payload has no `instanceTypeSearch` component (probe notSaved list).
  assert.equal(result.saved, undefined);
  assert.equal(result.configSummary, "Advance Amazon EC2 instance (m5.large)");

  // Quick view is the recommendation's job, so the search writes no summary.
  const quick = evaluateInput(
    { type: "input", subType: "workloadsInstanceSearch", id: "instanceTypeSearch_m1" },
    inputContext()
  );
  assert.equal(quick.configSummary, undefined);
});

test("the fetcher and the two presentational cards write no component value", () => {
  const fetcher = evaluateInput(
    { type: "input", subType: "workloadPriceSetFetcher", id: "workloadPriceSetFetcher" },
    inputContext()
  );
  assert.equal(fetcher.present, false);

  for (const subType of ["workflowInstruction", "uploadTable"]) {
    const result = evaluateInput(
      { type: "input", subType, id: subType },
      inputContext()
    );
    assert.equal(result.present, false);
    assert.equal(result.saved, undefined);
  }
});

test("workloadStoragePricing writes one price per EBS storage type", () => {
  // The pricing component lives in the template pass, not the input pass.
  const evaluated = evaluate(machine());
  assert.equal(evaluated.values.get("General Purpose (gp3)"), 0.08);
  assert.equal(evaluated.values.get("Provisioned IOPS (io2)"), 0.125);
  assert.equal(evaluated.values.get("Throughput (gp3)"), 40.96);
  const written = evaluated.values.get("_generated_0") as Record<string, number>;
  assert.equal(written["General Purpose"], 0.1);
});

test("the four cost summaries and the licence summary derive their rows", () => {
  const evaluated = evaluate(machine({ quantity: 2 }));
  const instanceSummary = evaluated.values.get("instanceCostSummary") as Array<
    Record<string, unknown>
  >;
  assert.equal(instanceSummary.length, 1);
  assert.equal(instanceSummary[0]!["machineId"], "m1");
  assert.equal(
    (instanceSummary[0]!["rateCosts"] as Record<string, unknown>)["totalMonthlyCost"],
    204.98
  );
  // storageCostSummary shares the subtotal id and must keep the number.
  assert.equal(evaluated.values.get("totalStorageCost"), 160);

  const instanceRows = evaluated.values.get("instanceCostSummaryTable") as Array<
    Record<string, unknown>
  >;
  assert.equal(instanceRows.length, 1);
  assert.equal(instanceRows[0]!["instanceType"], "m5.large");
  assert.equal(instanceRows[0]!["monthlyCost"], 204.98);
  assert.equal(instanceRows[0]!["quantity"], 2);
  assert.equal(instanceRows[0]!["firstYearCost"], "2459.81");

  const storageRows = evaluated.values.get("storageCostSummaryTable") as Array<
    Record<string, unknown>
  >;
  assert.equal(storageRows.length, 1);
  assert.equal(storageRows[0]!["storageType"], "General Purpose (gp3)");
  assert.equal(storageRows[0]!["totalMonthlyCost"], 160);
  assert.equal(storageRows[0]!["quantity"], 2);
});

/* ------------------------------------------------------------------ *
 * the five dedicated-host subtypes fail closed without the job layout
 * ------------------------------------------------------------------ */

test("the dedicated-host tables and licence summaries refuse without the job layout", () => {
  for (const subType of [
    "dedicatedHostsReviewTable",
    "dedicatedHostsCostTable",
    "sqlSummary",
    "windowsSummary",
  ]) {
    assert.throws(
      () => evaluateInput({ type: "input", subType, id: subType }, inputContext()),
      /needs the WSPCDedicatedHost recommendation job/
    );
  }
});

test("dedicatedHostsMath fails closed without the cost table", () => {
  const definition = {
    serviceCode: "windowsWorkloads",
    version: "1.0.35",
    templates: [],
    mappingDefinitions: [],
  } as unknown as ServiceDefinition;
  const template: Template = {
    id: "sharedTenancy",
    cards: [
      {
        title: "Dedicated Hosts",
        inputSection: { components: [] },
        mathsSection: [
          {
            components: [
              { type: "maths", subType: "dedicatedHostsMath", id: "dedicatedHostsMath" },
            ],
          },
        ],
      },
    ],
  };
  assert.throws(
    () =>
      evaluateTemplate({
        definition,
        template,
        regionCode: "us-east-2",
        regionName: "US East (Ohio)",
        prices: resolverFor({ ebs: EBS_FILE }),
        overrides: {},
        ...regionMaps(),
        columnForms: new Map(),
        windows: prefetch(machine()),
      }),
    /dedicated-host cost table/
  );
});

test("the dedicated-host totals sum the table at two decimals", () => {
  assert.deepEqual(
    sumDedicatedHostCosts([
      { MonthlyCost: 3200, UpfrontCost: 0 },
      { MonthlyCost: 2900.005, UpfrontCost: 12.345 },
    ]),
    { totalCostMonthly: 6100.01, totalCostUpfront: 12.35 }
  );
  assert.deepEqual(sumDedicatedHostCosts(undefined), {
    totalCostMonthly: 0,
    totalCostUpfront: 0,
  });
});

/* ------------------------------------------------------------------ *
 * tracker truth for this service
 * ------------------------------------------------------------------ */

/** Split one CSV line, honouring double-quoted fields with "" escapes. */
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

test("the tracker row reports the implemented surface, including the dedicated-host cards", async () => {
  const root = join(import.meta.dirname, "..");
  const text = await readFile(join(root, "analysis/coverage-matrix.csv"), "utf8");
  const lines = text.split("\n").filter((line) => line !== "");
  const header = csvFields(lines[0]!);
  const row = lines
    .map((line) => csvFields(line))
    .find((fields) => fields[header.indexOf("service_code")] === "windowsWorkloads");
  assert.ok(row, "the tracker has a windowsWorkloads row");
  const value = (column: string): string => row![header.indexOf(column)] ?? "";

  // 48 of 48 since the dedicated-host cards landed: the engine calls the public
  // WSPCDedicatedHost job rather than reproducing its packing (analysis/W18
  // probe, src/data/dedicated-host-job.ts), so the five cards that were once
  // listed as the wall are now implemented and allowlisted.
  assert.equal(value("components_supported"), "48");
  assert.equal(value("components_total"), "48");
  assert.equal(value("surface_pct"), "100.0%");
  assert.equal(value("static_class"), "clean");
  assert.equal(value("missing_subtypes"), "");
  assert.equal(value("runtime_use1"), "ok");
  assert.equal(value("runtime_use2"), "ok");
});
