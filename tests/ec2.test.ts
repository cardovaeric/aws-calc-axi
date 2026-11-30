import test from "node:test";
import assert from "node:assert/strict";
import {
  reservedRate,
  savingsPlanRate,
  spotDiscount,
  type Ec2Instance,
  type Ec2PriceData,
} from "../src/data/ec2-pricing.ts";
import {
  advancePricingFromState,
  breakevenHours,
  ec2OperatingSystem,
  ec2Tenancy,
  planOf,
  resolvePricingStrategy,
  splitWorkload,
  strategyPathValue,
  strategyUtilization,
  type Ec2StrategyState,
} from "../src/engine/ec2.ts";
import { evaluateInput } from "../src/engine/inputs.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { Component, ServiceDefinition, Template } from "../src/data/definitions.ts";
import type { Ec2Prefetch } from "../src/engine/ec2-loader.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

/** One instance with the rates the live editor shows for t4g.nano in us-east-2. */
function t4gNano(): Ec2Instance {
  return {
    instanceType: "t4g.nano",
    attributes: {
      "aws:ec2:instanceType": "t4g.nano",
      "aws:ec2:currentGeneration": "Yes",
      "aws:ec2:operatingSystem": "Linux",
    },
    onDemandRate: 0.0042,
    price: {
      "computeSavings:3yr:NoUpfront": savingsPlanRate(0.0021, "3yr", "No Upfront"),
      "computeSavings:3yr:PartialUpfront": savingsPlanRate(0.0019, "3yr", "Partial Upfront"),
      "computeSavings:3yr:AllUpfront": savingsPlanRate(0.0019, "3yr", "All Upfront"),
      "instanceSavings:1yr:NoUpfront": savingsPlanRate(0.0026, "1yr", "No Upfront"),
      "instanceSavings:3yr:NoUpfront": savingsPlanRate(0.0018, "3yr", "No Upfront"),
      "standard:1yr:AllUpfront": reservedRate(0, 22, "1yr")!,
      "standard:3yr:NoUpfront": reservedRate(0.0018, undefined, "3yr")!,
      "convertible:3yr:NoUpfront": reservedRate(0.0021, undefined, "3yr")!,
    },
    spotAvgDiscount: 54,
  };
}

const near = (actual: number, expected: number, label: string): void => {
  assert.ok(
    Math.abs(actual - expected) < 0.005,
    `${label}: expected ${expected}, got ${actual}`
  );
};

test("savings plan rates follow the live upfront/effective-rate derivation", () => {
  const noUpfront = savingsPlanRate(0.0021, "3yr", "No Upfront");
  near(noUpfront.monthlyRate, 1.533, "no upfront monthly");
  assert.equal(noUpfront.upfrontRate, 0);
  near(noUpfront.effectiveHourlyRate, 0.0021, "no upfront effective");

  const partial = savingsPlanRate(0.0019, "3yr", "Partial Upfront");
  near(partial.upfrontRate, 24.966, "partial upfront");
  near(partial.monthlyRate, 0.6935, "partial monthly");

  const all = savingsPlanRate(0.0019, "3yr", "All Upfront");
  near(all.upfrontRate, 49.932, "all upfront");
  near(all.monthlyRate, 0, "all monthly");
});

test("reserved rates carry the hourly rate and the upfront quantity", () => {
  const allUpfront = reservedRate(0, 22, "1yr")!;
  assert.equal(allUpfront.monthlyRate, 0);
  assert.equal(allUpfront.upfrontRate, 22);
  near(allUpfront.adjustedMonthlyRate, 22 / 12, "amortized");
});

test("consistent workload splits into reserved hours per instance", () => {
  const split = splitWorkload({ workloadType: "consistent", data: "2" }, "computeSavings");
  assert.equal(split.reservedCount, 2);
  assert.equal(split.reservedHours, 1460);
  assert.equal(split.onDemandHours, 0);
});

test("unsupported workload patterns fail closed instead of guessing hours", () => {
  assert.throws(
    () => splitWorkload({ workloadType: "daily", data: [] }, "computeSavings"),
    /not implemented/
  );
});

function state(overrides: Partial<Ec2StrategyState>): Ec2StrategyState {
  const base: Ec2StrategyState = {
    radioValue: "compute-savings",
    model: "computeSavings",
    term: "3 Year",
    payment: "None",
    instanceType: "t4g.nano",
    onDemandRate: 0.0042,
    onDemandHours: 730,
    spotDiscount: 54,
    workload: { workloadType: "consistent", data: "1" },
    split: splitWorkload({ workloadType: "consistent", data: "1" }, "computeSavings"),
    selectedResOption: { singleUpfrontCost: 0, singleMonthlyCost: 1.533 },
    ...overrides,
  };
  return base;
}

test("compute savings plans price at the plan's monthly rate", () => {
  const values = advancePricingFromState(state({}), "Shared");
  near(values.computeSavingsCost, 1.533, "compute savings");
  assert.equal(values.monthlyCost, 0);
  assert.equal(values.upfrontCost, 0);
  assert.equal(values.totalInstanceHours, 730);
});

test("reserved plans bill the monthly rate and the upfront quantity", () => {
  const values = advancePricingFromState(
    state({
      radioValue: "standard",
      model: "standard",
      term: "1 Year",
      payment: "All",
      selectedResOption: { singleUpfrontCost: 22, singleMonthlyCost: 0 },
    }),
    "Shared"
  );
  assert.equal(values.monthlyCost, 0);
  assert.equal(values.upfrontCost, 22);
});

test("on-demand bills every instance at the on-demand rate", () => {
  const values = advancePricingFromState(
    state({
      radioValue: "on-demand",
      model: "onDemand",
      workload: { workloadType: "consistent", data: "2" },
      split: splitWorkload({ workloadType: "consistent", data: "2" }, "onDemand"),
      selectedResOption: { singleUpfrontCost: 0, singleMonthlyCost: 0 },
    }),
    "Shared"
  );
  near(values.onDemandCost, 6.132, "two instances");
  assert.equal(values.totalInstanceHours, 1460);
});

test("spot applies the historical discount to the on-demand rate", () => {
  const values = advancePricingFromState(
    state({
      radioValue: "spot",
      model: "spot",
      selectedResOption: { singleUpfrontCost: 0, singleMonthlyCost: 0 },
    }),
    "Shared"
  );
  near(values.onDemandCost, 1.41, "spot");
});

test("dedicated instances pay the per-region fee per running hour", () => {
  const values = advancePricingFromState(
    state({
      radioValue: "on-demand",
      model: "onDemand",
      onDemandRate: 0.0052,
      selectedResOption: { singleUpfrontCost: 0, singleMonthlyCost: 0 },
    }),
    "Dedicated"
  );
  near(values.onDemandCost, 1463.8, "one dedicated instance");
});

test("breakeven hours normalize the upfront over the term", () => {
  near(
    breakevenHours({
      upfrontRate: 0,
      onDemandRate: 0.0042,
      effectiveHourlyRate: 0.0021,
      term: "3yr",
    }),
    365,
    "50% breakeven"
  );
});

test("ec2Variable and ec2PriceDisplay read one strategy path", () => {
  assert.equal(strategyPathValue({ totalInstanceHours: 730 }, "totalInstanceHours"), 730);
  assert.equal(strategyPathValue({ computeSavingsCost: 1.533 }, "monthlyCost"), 0);
  assert.equal(strategyPathValue(undefined, "monthlyCost"), 0);
});

test("operating system ids map to the price selectors", () => {
  assert.deepEqual(ec2OperatingSystem("linux"), {
    operatingSystem: "Linux",
    preInstalledSw: "NA",
  });
  assert.deepEqual(ec2OperatingSystem("windows-std"), {
    operatingSystem: "Windows",
    preInstalledSw: "SQL Std",
  });
  assert.deepEqual(ec2OperatingSystem("rhel-ha"), {
    operatingSystem: "Red Hat Enterprise Linux with HA",
    preInstalledSw: "NA",
  });
  assert.equal(ec2Tenancy("dedicated"), "Dedicated");
  assert.equal(ec2Tenancy(undefined), "Shared");
});

test("the V2 strategy defaults match the live editor", () => {
  const component = {
    type: "input",
    id: "pricingStrategy",
    subType: "ec2AdvPricingStrategyV2",
    label: "Advance pricing strategy",
    options: [
      { value: "compute-savings", label: "Compute Savings Plans", disabledOnTenancy: ["dedicated"] },
      { value: "instance-savings", label: "EC2 Instance Savings Plans", disabledOnTenancy: ["dedicated"] },
      { value: "on-demand", label: "On-Demand" },
      { value: "spot", label: "Spot Instances", disabledOnTenancy: ["host"] },
      { value: "standard", label: "Standard Reserved Instances", hiddenOnTenancy: ["shared"] },
    ],
  } as unknown as Component;
  const shared = resolvePricingStrategy(component, undefined, "Shared");
  assert.equal(shared.selectedOption, "compute-savings");
  assert.equal(shared.term, "3 Year");
  assert.equal(shared.upfrontPayment, "None");
  assert.equal(shared.model, "computeSavings");

  const dedicated = resolvePricingStrategy(component, undefined, "Dedicated");
  assert.equal(dedicated.selectedOption, "on-demand");

  const override = resolvePricingStrategy(
    component,
    { value: { selectedOption: "standard", term: "1 Year", upfrontPayment: "All", model: "standard" } },
    "Shared"
  );
  assert.deepEqual(planOf(override), {
    model: "standard",
    term: "1yr",
    payment: "All Upfront",
  });
});

test("spot advisor reads the region/os/instance discount", () => {
  const advisor = {
    spot_advisor: { "us-east-2": { Linux: { "t4g.nano": { s: 54, r: 3 } } } },
  };
  assert.equal(spotDiscount(advisor, "us-east-2", "Linux", "t4g.nano"), 54);
  assert.equal(spotDiscount(advisor, "us-east-2", "Linux", "c7g.large"), 0);
});

/** A prefetch backed by the hand-built instance, without touching the network. */
function prefetch(withInstance = true): Ec2Prefetch {
  const instances = new Map<string, Ec2Instance>();
  if (withInstance) instances.set("t4g.nano", t4gNano());
  const data: Ec2PriceData = {
    instances,
    order: withInstance ? ["t4g.nano"] : [],
    requested: {
      regionName: "US East (Ohio)",
      tenancy: "Shared",
      operatingSystem: "Linux",
      preInstalledSw: "NA",
      plans: [],
    },
  };
  return {
    fetcherId: "fetch",
    data,
    strategy: resolvePricingStrategy(
      { id: "pricingStrategy", options: [] } as unknown as Component,
      undefined,
      "Shared"
    ),
    spot: { "t4g.nano": 54 },
  };
}

const inputContext = {
  serviceCode: "ec2Enhancement",
  templateId: "template",
  regionName: "US East (Ohio)",
  regionCode: "us-east-2",
  prices: resolverFor({}),
  ...regionMaps(),
  columnForms: new Map(),
};

test("ec2InstanceSearch defaults to the cheapest current-generation instance", () => {
  const result = evaluateInput(
    {
      type: "input",
      id: "instanceType",
      subType: "ec2InstanceSearch",
      label: "Advance EC2 instance",
      displayInConfigSummary: true,
    } as Component,
    { ...inputContext, overrides: {}, ec2: prefetch(), get: () => undefined }
  );
  const value = result.value as Record<string, unknown>;
  assert.equal(value["instanceType"], "t4g.nano");
  assert.deepEqual(result.saved, { value: "t4g.nano" });
  assert.match(result.configSummary ?? "", /t4g\.nano/);
});

test("ec2InstanceSearch fails closed for an instance the region does not price", () => {
  assert.throws(
    () =>
      evaluateInput(
        {
      type: "input",
      id: "instanceType",
      subType: "ec2InstanceSearch",
      label: "Advance EC2 instance",
      displayInConfigSummary: true,
    } as Component,
        {
          ...inputContext,
          overrides: { instanceType: "c7g.16xlarge" },
          ec2: prefetch(),
          get: () => undefined,
        }
      ),
    /no EC2 price for instance "c7g\.16xlarge"/
  );
});

test("workload saves the live workloadType/data pair", () => {
  const result = evaluateInput(
    { type: "input", id: "workload", subType: "workload", label: "Advance workloads", displayInConfigSummary: true } as Component,
    {
      ...inputContext,
      overrides: {},
      ec2: prefetch(),
      get: (id) => (id === "workloadSelection" ? "consistent" : undefined),
    }
  );
  assert.deepEqual(result.saved, { value: { workloadType: "consistent", data: "1" } });
  assert.equal(result.configSummary, "Workload (Consistent, Number of instances: 1)");
});

test("radioTiles returns the selected option value", () => {
  const result = evaluateInput(
    {
      type: "input",
      id: "workloadSelection",
      subType: "radioTiles",
      defaultSelection: "consistent",
      radioOptions: [
        { label: "Constant usage", value: "consistent" },
        { label: "Daily spike traffic", value: "daily" },
      ],
    } as Component,
    { ...inputContext, overrides: {}, get: () => undefined }
  );
  assert.equal(result.value, "consistent");
  assert.deepEqual(result.saved, { value: "consistent" });
});

test("ec2AdvPricingMetrics counts the instances the workload holds", () => {
  const result = evaluateInput(
    {
      type: "input",
      id: "ec2AdvancedPricingMetrics",
      subType: "ec2AdvPricingMetrics",
      refers: [
        { variableId: "workload", path: "value" },
        { variableId: "pricingStrategy", path: "value" },
      ],
    } as Component,
    {
      ...inputContext,
      overrides: {},
      ec2: prefetch(),
      get: (id) =>
        id === "workload"
          ? { workloadType: "consistent", data: "3" }
          : id === "pricingStrategy"
            ? { model: "computeSavings" }
            : undefined,
    }
  );
  assert.equal(result.value, 3);
});

test("priceSelector resolves the plan's effective hourly rate", () => {
  const result = evaluateInput(
    {
      type: "input",
      id: "price3",
      subType: "priceSelector",
      refers: [{ variableId: "instanceType", path: "value.attributes" }],
      pricing: {
        refers: [{ variableId: "pricingStrategy" }],
        generatePriceFor: ["instanceSavings"],
        attributes: "value.attributeId",
        path: "price",
        pathSuffix: "effectiveHourlyRate.[currency]",
      },
    } as Component,
    {
      ...inputContext,
      overrides: {},
      ec2: prefetch(),
      get: (id) => {
        if (id === "pricingStrategy") {
          return { attributeId: "instanceSavings:1yr:NoUpfront" };
        }
        if (id === "instanceType") {
          return {
            price: {
              "instanceSavings:1yr:NoUpfront": {
                effectiveHourlyRate: { USD: 0.0026 },
              },
            },
          };
        }
        return undefined;
      },
    }
  );
  assert.equal(result.value, 0.0026);
});

test("a template prices ec2PriceDisplay rows from the strategy maths", () => {
  const definition = {
    serviceCode: "ec2Enhancement",
    version: "0.0.68",
    mappingDefinitions: [],
    templates: [],
  } as unknown as ServiceDefinition;
  const template: Template = {
    id: "template",
    cards: [
      {
        title: "EC2 instance specifications",
        inputSection: {
          components: [
            {
              type: "input",
              subType: "dropdown",
              id: "tenancy",
              defaultDropDownItem: "shared",
              options: [{ label: "Shared Instances", id: "shared" }],
            },
            { type: "pricing", subType: "ec2PriceFetcher", id: "fetch" },
            { type: "input", subType: "ec2InstanceSearch", id: "instanceType" },
            { type: "input", subType: "workload", id: "workload" },
            {
              type: "input",
              subType: "ec2AdvPricingStrategyV2",
              id: "pricingStrategy",
              refers: [
                { variableId: "instanceType" },
                { variableId: "workload" },
                { variableId: "tenancy" },
              ],
              options: [{ value: "compute-savings", label: "Compute Savings Plans" }],
            },
          ],
        },
        mathsSection: [
          {
            components: [
              {
                type: "maths",
                subType: "ec2AdvPricingStrategyMath",
                id: "maths",
                operands: [{ variableId: "pricingStrategy" }, { variableId: "tenancy" }],
              },
              {
                type: "ec2PriceDisplay",
                subType: "ec2PriceDisplay",
                id: "savingsCost",
                refer: "maths",
                path: "computeSavingsCost",
                costType: "Monthly",
                label: "Amazon EC2 Compute Savings Plans",
              },
              {
                type: "ec2PriceDisplay",
                subType: "ec2PriceDisplay",
                id: "upfront",
                refer: "maths",
                path: "upfrontCost",
                costType: "Upfront",
                label: "Amazon EC2 upfront cost",
              },
              {
                type: "variable",
                subType: "ec2Variable",
                id: "hours",
                refer: "maths",
                path: "totalInstanceHours",
              },
            ],
          },
        ],
      },
    ],
  };
  const evaluated = evaluateTemplate({
    definition,
    template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({}),
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
    ec2: prefetch(),
  });
  near(evaluated.serviceCost.monthly ?? 0, 1.53, "service monthly");
  assert.equal(evaluated.values.get("hours"), 730);
  near(Number(evaluated.values.get("savingsCost")), 1.533, "display row");
  assert.deepEqual(evaluated.serviceCost.upfront, 0);
});

test("a hidden ec2InstanceSearch does not require prefetched EC2 data", () => {
  // Live hydrates the input section of every visible card (`De` in the bundle),
  // but the EC2 data comes from the card's visible `ec2PriceFetcher`, not from
  // the search itself. Our prefetch is template-level and the precompute pass
  // checks displayIf first, so a search hidden behind a false branch is skipped
  // instead of demanding an EC2 index it will not use.
  const definition = {
    serviceCode: "ec2Enhancement",
    version: "0.0.68",
    mappingDefinitions: [],
    templates: [],
  } as unknown as ServiceDefinition;
  const template: Template = {
    id: "template",
    cards: [
      {
        title: "EC2 instance specifications",
        inputSection: {
          components: [
            {
              type: "input",
              subType: "dropdown",
              id: "searchMode",
              defaultDropDownItem: "off",
              options: [
                { label: "Off", id: "off" },
                { label: "On", id: "on" },
              ],
            },
            {
              type: "input",
              subType: "ec2InstanceSearch",
              id: "instanceType",
              displayIf: { "==": [{ type: "component", id: "searchMode" }, "on"] },
            },
          ],
        },
        mathsSection: [{ components: [] }],
      },
    ],
  };
  const evaluated = evaluateTemplate({
    definition,
    template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: resolverFor({}),
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
  assert.equal(evaluated.values.get("instanceType"), undefined);
  assert.equal(evaluated.serviceCost.monthly, 0);

  // A visible search is still fail-closed when the fetcher did not run.
  const visible: Template = {
    ...template,
    cards: [
      {
        ...template.cards![0]!,
        inputSection: {
          components: template.cards![0]!.inputSection!.components!.filter(
            (component) => component.id !== "searchMode"
          ).map((component) => {
            const { displayIf: _displayIf, ...visibleComponent } = component;
            return visibleComponent;
          }),
        },
      },
    ],
  };
  assert.throws(
    () =>
      evaluateTemplate({
        definition,
        template: visible,
        regionCode: "us-east-2",
        regionName: "US East (Ohio)",
        prices: resolverFor({}),
        overrides: {},
        ...regionMaps(),
        columnForms: new Map(),
      }),
    /needs the template's ec2PriceFetcher data/
  );
});

test("strategyUtilization converts the utilisation entry to hours", () => {
  assert.deepEqual(strategyUtilization(undefined), {
    value: 100,
    unit: "percentagePerMonth",
    hours: 730,
  });
  assert.equal(strategyUtilization({ utilizationValue: 50, utilizationUnit: "percentagePerMonth" }).hours, 365);
});
