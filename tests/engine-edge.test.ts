import test from "node:test";
import assert from "node:assert/strict";
import { evaluateInput } from "../src/engine/inputs.ts";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { Component, ServiceDefinition } from "../src/data/definitions.ts";
import type { ColumnFormPricingData } from "../src/data/column-form.ts";
import type { EngineError } from "../src/engine/errors.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

const pricing = resolverFor({});

function input(component: Partial<Component>): Component {
  return { type: "input", id: "field", ...component } as Component;
}

const context = {
  serviceCode: "test",
  templateId: "t",
  regionName: "US East (Ohio)",
  prices: pricing,
  ...regionMaps(),
  columnForms: new Map(),
};

test("a dropdown with no default selects the first option, like the live UI", () => {
  const result = evaluateInput(
    input({
      subType: "dropdown",
      options: [
        { label: "None", id: "[ZERO_COST]" },
        { label: "Something", id: "something" },
      ],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, "[ZERO_COST]");
  assert.deepEqual(result.saved, { value: "[ZERO_COST]" });
});

test("a declared dropdown default missing from options falls back to the first", () => {
  const result = evaluateInput(
    input({
      subType: "dropdown",
      defaultDropDownItem: "ghost",
      options: [
        { label: "One", id: "one" },
        { label: "Two", id: "two" },
      ],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, "one");
});

test("an explicit invalid dropdown override fails closed", () => {
  assert.throws(
    () =>
      evaluateInput(
        input({ subType: "dropdown", options: [{ label: "One", id: "one" }] }),
        { ...context, overrides: { field: "two" } }
      ),
    /not one of one/
  );
});

test("noDefaultItem keeps a dropdown empty", () => {
  const result = evaluateInput(
    input({
      subType: "dropdown",
      noDefaultItem: true,
      options: [{ label: "One", id: "one" }],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.present, false);
  assert.equal(result.value, undefined);
});

test("a display-only alert without a type is skipped, not treated as maths", () => {
  const definition: ServiceDefinition = {
    version: "0.0.1",
    serviceName: "Edge",
    serviceCode: "edge",
    templates: [
      {
        id: "edgeTemplate",
        cards: [
          {
            title: "Card",
            inputSection: {
              components: [
                {
                  id: "alert_tip",
                  subType: "alert",
                  header: "Tip",
                  content: "a tip",
                } as unknown as Component,
              ],
            },
            mathsSection: [{ components: [] }],
          },
        ],
      },
    ],
  };
  const result = evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: pricing,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
  assert.equal(result.serviceCost.monthly, 0);
});

test("percent inputs keep the fraction in state and summary", () => {
  const result = evaluateInput(
    input({
      subType: "percentInput",
      label: "Sampling rate",
      defaultValue: 100,
      displayInConfigSummary: true,
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 1);
  assert.equal(result.configSummary, "Sampling rate (1)");
});

test("percent inputs save the entered percent, not the fraction", () => {
  // The live component keeps the typed percent in `initialState.value`
  // (`Xe.handleInput` plus `Je.convertToSaveFormat`) and divides by 100 in the
  // rehydrator. Saving the fraction made a rehydrated 100% read as 1%.
  const result = evaluateInput(
    input({ subType: "percentInput", label: "Sampling rate", defaultValue: 100 }),
    { ...context, overrides: {} }
  );
  assert.deepEqual(result.saved, { value: "100" });
  assert.equal(Number((result.saved as { value: string }).value) / 100, result.value);

  const half = evaluateInput(
    input({ subType: "percentInput", label: "Sampling rate", defaultValue: 100 }),
    { ...context, overrides: { field: { value: 50 } } }
  );
  assert.equal(half.value, 0.5);
  assert.deepEqual(half.saved, { value: "50" });

  // A typed string is stored verbatim, like the live input's text.
  const typed = evaluateInput(
    input({ subType: "percentInput", label: "Sampling rate", defaultValue: 100 }),
    { ...context, overrides: { field: "2.5" } }
  );
  assert.equal(typed.value, 0.025);
  assert.deepEqual(typed.saved, { value: "2.5" });
});

test("a percent input with no value saves nothing", () => {
  const result = evaluateInput(
    input({ subType: "percentInput", label: "Sampling rate" }),
    { ...context, overrides: {} }
  );
  assert.equal(result.present, false);
  assert.equal(result.saved, undefined);
});

test("throughput inputs convert to the output unit and summarize the entry", () => {
  const result = evaluateInput(
    input({
      subType: "throughput",
      label: "Throughput",
      defaultValue: 125,
      defaultThroughput: "mbps",
      outputThroughput: { label: "MBps", value: "mbps" },
      options: [
        { label: "kbps", value: "kbps", id: "0" },
        { label: "MBps", value: "mbps", id: "1" },
        { label: "Gbps", value: "gbps", id: "2" },
      ],
      displayInConfigSummary: true,
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 125);
  assert.deepEqual(result.saved, { value: 125, unit: "mbps" });
  assert.equal(result.configSummary, "Throughput (125 MBps)");
});

test("throughput overrides convert gigabytes per second to megabytes", () => {
  const result = evaluateInput(
    input({
      subType: "throughput",
      defaultValue: 1,
      defaultThroughput: "gbps",
      outputThroughput: { label: "MBps", value: "mbps" },
      options: [{ label: "Gbps", value: "gbps", id: "2" }],
    }),
    { ...context, overrides: { field: { value: 1, unit: "gbps" } } }
  );
  assert.equal(result.value, 1024);
  assert.deepEqual(result.saved, { value: 1, unit: "gbps" });
});

test("a duration input saves the dropdown option id, not the unit label", () => {
  // Comprehend's `modelTrainingRunTime` offers `{label: "hours", value: "hr"}`.
  // Live rehydration finds the saved unit with an exact match on `value`
  // (`Me`, analysis/bundle.js 2994600); saving the label "hours" left the
  // option undefined, printed "1 undefined" in the config summary, and priced
  // one second instead of one hour.
  const result = evaluateInput(
    input({
      subType: "durationInput",
      label: "Model training run time",
      defaultValue: 1,
      defaultDuration: "hr",
      outputDurationUnit: "sec",
      outputDecimalPlaces: 2,
      displayInConfigSummary: true,
      dropDownDuration: [
        { label: "seconds", value: "sec" },
        { label: "minutes", value: "min" },
        { label: "hours", value: "hr" },
      ],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 3600);
  assert.deepEqual(result.saved, { value: 1, unit: "hr" });
  assert.equal(result.configSummary, "Model training run time (1 hours)");
});

test("a duration default spelled as a label selects the first option like live", () => {
  // Comprehend's `modelTrainingRunTime_1` and `endpointActiveDuration` declare
  // `defaultDuration: "hours"` while the options are `hr|sec|min`. Live matches
  // only option values and otherwise takes `options[0]` (`_getDefaultOption`,
  // bundle 490612), so the payload must say "hr". Saving the raw "hours" is the
  // defect this test pins: live cannot find that option and loses the unit.
  const result = evaluateInput(
    input({
      subType: "durationInput",
      label: "Model training run time",
      defaultValue: 1,
      defaultDuration: "hours",
      outputDurationUnit: "sec",
      displayInConfigSummary: true,
      dropDownDuration: [
        { label: "hours", value: "hr" },
        { label: "seconds", value: "sec" },
        { label: "minutes", value: "min" },
      ],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 3600);
  assert.deepEqual(result.saved, { value: 1, unit: "hr" });
  assert.equal(result.configSummary, "Model training run time (1 hours)");
});

test("a duration override accepts the unit label but saves the option id", () => {
  const result = evaluateInput(
    input({
      subType: "durationInput",
      label: "Duration for provisioned endpoint",
      defaultValue: 12,
      defaultDuration: "hours",
      outputDurationUnit: "sec",
      dropDownDuration: [
        { label: "hours", value: "hr" },
        { label: "seconds", value: "sec" },
        { label: "minutes", value: "min" },
      ],
    }),
    { ...context, overrides: { field: { value: 12, unit: "hours" } } }
  );
  assert.equal(result.value, 43200);
  assert.deepEqual(result.saved, { value: 12, unit: "hr" });
});

test("a duration override naming an unoffered unit fails closed", () => {
  assert.throws(
    () =>
      evaluateInput(
        input({
          subType: "durationInput",
          label: "Duration",
          defaultValue: 1,
          defaultDuration: "hr",
          outputDurationUnit: "sec",
          dropDownDuration: [
            { label: "seconds", value: "sec" },
            { label: "hours", value: "hr" },
          ],
        }),
        { ...context, overrides: { field: { value: 1, unit: "day" } } }
      ),
    /unit "day" is not one of sec, hr/
  );
});

test("allowDecimals checks the typed amount, not the converted value", () => {
  // Live `performFrequencyCalculation` validates the amount the user typed for
  // decimals and the converted rate for min/max. 1000 operations per day is a
  // valid integer entry that converts to 30416.67 per month, so the converted
  // rate's decimals must not be rejected.
  const component = input({
    subType: "frequency",
    label: "Operations",
    defaultValue: 1000,
    defaultFrequency: "perDay",
    outputFrequency: "perMonth",
    decimalPlaces: 2,
    validations: { required: true, allowDecimals: false, minValue: 0, maxValue: 100000000 },
    options: [
      { label: "per day", value: "perDay", id: "perDay" },
      { label: "per month", value: "perMonth", id: "perMonth" },
    ],
  });
  const converted = evaluateInput(component, {
    ...context,
    overrides: { field: { value: 1000, unit: "perDay" } },
  });
  assert.equal(converted.value, 30416.67);

  // A typed fractional amount is still rejected, and the error quotes the entry.
  assert.throws(
    () =>
      evaluateInput(component, {
        ...context,
        overrides: { field: { value: 1000.5, unit: "perDay" } },
      }),
    (error: EngineError) => {
      assert.match(error.message, /decimals are not allowed/);
      assert.equal(error.details["value"], 1000.5);
      return true;
    }
  );

  // min/max still apply to the converted value, not the entry.
  const capped = input({
    ...component,
    validations: { required: true, allowDecimals: false, maxValue: 100 },
  });
  assert.throws(
    () =>
      evaluateInput(capped, {
        ...context,
        overrides: { field: { value: 1000, unit: "perDay" } },
      }),
    /must be at most 100/
  );
});

test("concatenate joins constants and components without separators", () => {
  const definition = {
    version: "0",
    serviceName: "test",
    serviceCode: "test",
    templates: [
      {
        id: "t",
        cards: [
          {
            inputSection: {
              components: [
                input({ id: "a", subType: "numericInput", defaultValue: 1 }),
                input({ id: "b", subType: "dropdown", defaultDropDownItem: "x", options: [{ id: "x", label: "X" }] }),
              ],
            },
            mathsSection: [
              {
                components: [
                  {
                    type: "pricing",
                    subType: "concatenate",
                    id: "joined",
                    operands: [
                      { constant: "Database Storage " },
                      { variableId: "b" },
                      { constant: " " },
                      { variableId: "a" },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
  const result = evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: pricing,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
  assert.equal(result.values.get("joined"), "Database Storage x 1");
});

test("a bare size override keeps the component's default frequency", () => {
  const result = evaluateInput(
    input({
      subType: "fileSize",
      label: "Storage amount",
      dropDownSize: [
        { label: "MB", id: "mb" },
        { label: "GB", id: "gb" },
      ],
      defaultOption: { size: "gb", frequency: "NA" },
      outputSize: "gb",
      outputFrequency: "NA",
      defaultValue: 100,
      displayInConfigSummary: true,
    }),
    { ...context, overrides: { field: { value: 500, unit: "gb" } } }
  );
  assert.equal(result.value, 500);
  assert.deepEqual(result.saved, { value: 500, unit: "gb|NA" });
  assert.equal(result.configSummary, "Storage amount (500 GB)");
});

test("a frequency override on an NA-frequency fileSize fails closed", () => {
  assert.throws(
    () =>
      evaluateInput(
        input({
          subType: "fileSize",
          dropDownSize: [{ label: "GB", id: "gb" }],
          defaultOption: { size: "gb", frequency: "NA" },
          outputSize: "gb",
          outputFrequency: "NA",
          defaultValue: 100,
        }),
        { ...context, overrides: { field: { value: 500, unit: "gb|month" } } }
      ),
    /frequency "month" is not supported/
  );
});

test("a fileSize default naming an unoffered frequency resolves like live", () => {
  // amazonLookoutForEquipment declares `defaultOption {size: "gb", frequency:
  // "month"}` with no dropDownFrequency and `outputFrequency: "NA"`. Live
  // builds the option list first (only `gb|NA` exists), looks the default up in
  // it, and falls back to the first option (`analysis/bundle.js` 2177350 and
  // `_getDefaultOption` 2177602). Reading the declared default straight into
  // the selection threw on the service's own definition.
  const result = evaluateInput(
    input({
      subType: "fileSize",
      label: "Average amount of data to be ingested per month per asset",
      dropDownSize: [{ label: "GB", id: "gb" }],
      defaultOption: { size: "gb", frequency: "month" },
      outputSize: "gb",
      outputFrequency: "NA",
      displayInConfigSummary: true,
      defaultValue: 2,
      validations: { required: true, allowDecimals: true, minValue: 1e-12, maxValue: 50 },
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 2);
  assert.deepEqual(result.saved, { value: 2, unit: "gb|NA" });
  assert.equal(
    result.configSummary,
    "Average amount of data to be ingested per month per asset (2 GB)"
  );
});

test("snapShotMaths matches the live first-snapshot plus half-month changed storage formula", () => {
  const definition = {
    serviceCode: "test",
    serviceName: "Test",
    templates: [
      {
        id: "t",
        cards: [
          {
            title: "snapshots",
            mathsSection: [
              {
                components: [
                  {
                    type: "maths",
                    subType: "snapShotMaths",
                    id: "snap",
                    operands: [
                      { operand: "ebsStorage", constant: 500 },
                      { operand: "amountSnapShotChanged", constant: 10 },
                      { operand: "snapShotFrequency", constant: 30 },
                      { operand: "snapShotPricing", constant: 0.05 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
  const result = evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: pricing,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
  assert.equal(result.values.get("snap"), 32.5);
});

test("a bare size override on a monthly input keeps the monthly frequency", () => {
  const result = evaluateInput(
    input({
      subType: "fileSize",
      label: "Amount",
      dropDownSize: [{ label: "GB", id: "gb" }],
      dropDownFrequency: [{ label: "month", id: "month" }],
      defaultOption: { size: "gb", frequency: "month" },
      outputSize: "gb",
      outputFrequency: "month",
      defaultValue: 100,
    }),
    { ...context, overrides: { field: { value: 250, unit: "gb" } } }
  );
  assert.equal(result.value, 250);
  assert.deepEqual(result.saved, { value: 250, unit: "gb|month" });
});

test("a percentage utilization input converts to hours and saves the entry with its duration", () => {
  const result = evaluateInput(
    input({
      subType: "utilization",
      label: "Monthly utilization",
      defaultValue: 100,
      roundUpToHours: true,
      validations: { required: true, minValue: 0, maxValue: 730 },
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 730);
  assert.deepEqual(result.saved, { value: "100", unit: "percentagePerMonth" });
  assert.equal(result.present, true);
});

test("a utilization input keeps its declared duration and prints the live summary", () => {
  const result = evaluateInput(
    input({
      subType: "utilization",
      label: "Hours used",
      defaultValue: 730,
      defaultDuration: "hoursPerMonth",
      roundUpToHours: true,
      decimalPlaces: 4,
      displayInConfigSummary: true,
      validations: { required: true, minValue: 0, maxValue: 730 },
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 730);
  assert.deepEqual(result.saved, { value: "730", unit: "hoursPerMonth" });
  assert.equal(result.configSummary, "Hours used (730 Hours/Month)");
});

test("utilization overrides convert the entry and keep the saved wire shape", () => {
  const component = input({
    subType: "utilization",
    label: "Length of time cluster is running",
    defaultValue: 100,
    defaultDuration: "percentagePerMonth",
    roundUpToHours: false,
    decimalPlaces: 4,
    displayInConfigSummary: true,
    validations: { required: false },
  });
  const below = evaluateInput(component, { ...context, overrides: { field: { value: 33 } } });
  assert.equal(below.value, 240.9);
  assert.deepEqual(below.saved, { value: "33", unit: "percentagePerMonth" });
  assert.equal(
    below.configSummary,
    "Length of time cluster is running (33 % Utilization/Month)"
  );

  const half = evaluateInput(component, { ...context, overrides: { field: { value: 50 } } });
  assert.equal(half.value, 365);

  const none = evaluateInput(component, { ...context, overrides: { field: { value: 0 } } });
  assert.equal(none.value, 0);
  assert.deepEqual(none.saved, { value: "0", unit: "percentagePerMonth" });
});

test("a utilization override can switch to another live duration", () => {
  const result = evaluateInput(
    input({
      subType: "utilization",
      label: "Hours used",
      defaultValue: 730,
      defaultDuration: "hoursPerMonth",
      roundUpToHours: true,
    }),
    { ...context, overrides: { field: { value: 12, unit: "hoursPerDay" } } }
  );
  // 12/24 of a month of hours: 12/24 * 730 = 365.
  assert.equal(result.value, 365);
  assert.deepEqual(result.saved, { value: "12", unit: "hoursPerDay" });
});

test("utilization validations run on the converted hours with the live 0..730 default", () => {
  const component = input({
    subType: "utilization",
    label: "Flow utilization",
    defaultValue: 730,
    defaultDuration: "hoursPerMonth",
    roundUpToHours: true,
    validations: { required: true },
  });
  // A definition without minValue/maxValue still rejects more than a month.
  assert.throws(
    () => evaluateInput(component, { ...context, overrides: { field: { value: 800 } } }),
    /must be between 0 and 730 hours utilized/
  );
  const max = evaluateInput(component, { ...context, overrides: { field: { value: 730 } } });
  assert.equal(max.value, 730);

  // Percentages are validated through their hours: 101% is 737.3 hours.
  const percentage = input({
    subType: "utilization",
    label: "Monthly utilization",
    defaultValue: 100,
    roundUpToHours: true,
    validations: { required: true, minValue: 0, maxValue: 730 },
  });
  assert.throws(
    () => evaluateInput(percentage, { ...context, overrides: { field: { value: 101 } } }),
    /must be between 0 and 730 hours utilized/
  );
});

test("an unknown utilization duration fails closed with the live option ids", () => {
  assert.throws(
    () =>
      evaluateInput(
        input({ subType: "utilization", defaultValue: 100, defaultDuration: "percentagePerMonth" }),
        { ...context, overrides: { field: { value: 10, unit: "hoursPerYear" } } }
      ),
    /"hoursPerYear" is not one of percentagePerMonth, hoursPerDay, hoursPerWeek, hoursPerMonth, minutesPerDay, minutesPerMonth/
  );
});

test("utilization is a supported input subtype, not a fail-closed gap", () => {
  // Regression guard: this case used to throw UNSUPPORTED_INPUT, which kept
  // Deadline Cloud, Direct Connect, MediaConnect, and PCS from evaluating.
  const result = evaluateInput(
    input({ subType: "utilization", defaultValue: 100, roundUpToHours: true }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, 730);
  // Unknown subtypes still fail closed, so the guard above is meaningful.
  assert.throws(
    () => evaluateInput(input({ subType: "notARealSubtype" }), { ...context, overrides: {} }),
    /no handler for input subtype "notARealSubtype"/
  );
});

function templateFor(components: {
  inputs?: Component[];
  maths?: Component[];
}): ServiceDefinition {
  return {
    version: "0",
    serviceName: "test",
    serviceCode: "test",
    templates: [
      {
        id: "t",
        cards: [
          {
            inputSection: { components: components.inputs ?? [] },
            mathsSection: [{ components: components.maths ?? [] }],
          },
        ],
      },
    ],
  } as unknown as ServiceDefinition;
}

function evaluate(definition: ServiceDefinition, prices = pricing) {
  return evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map(),
  });
}

test("a service with frequency and utilization inputs round-trips their units", () => {
  // Both subtypes save `{value, unit}` and live's rehydrator looks that unit up
  // by its own id (`Me`, analysis/bundle.js 2994600): a frequency option id and
  // one of the fixed utilization duration ids. The wire shape must survive a
  // full template evaluation unchanged.
  const definition = templateFor({
    inputs: [
      input({
        id: "operations",
        subType: "frequency",
        label: "Operations",
        defaultValue: 1000,
        defaultFrequency: "perDay",
        outputFrequency: "perMonth",
        decimalPlaces: 2,
        options: [
          { label: "per day", id: "perDay" },
          { label: "per month", id: "perMonth" },
        ],
      }),
      input({
        id: "hoursUsed",
        subType: "utilization",
        label: "Hours used",
        defaultValue: 730,
        defaultDuration: "hoursPerMonth",
        roundUpToHours: true,
      }),
    ],
  });
  const result = evaluate(definition);
  assert.deepEqual(result.calculationComponents["operations"], {
    value: 1000,
    unit: "perDay",
  });
  assert.deepEqual(result.calculationComponents["hoursUsed"], {
    value: "730",
    unit: "hoursPerMonth",
  });
});

test("replace keeps the original string when no replacement matches, like the live engine", () => {
  const definition = templateFor({
    inputs: [input({ id: "source", subType: "dropdown", defaultDropDownItem: "none", options: [{ id: "none", label: "None" }] })],
    maths: [
      {
        type: "pricing",
        subType: "replace",
        id: "replaced",
        originalId: "source",
        replacements: [{ originalString: "JPEG-XS", replaceString: "CDI" }],
      } as unknown as Component,
    ],
  });
  // The definition's dropdown default ("none") is not in the replacement list.
  assert.equal(evaluate(definition).values.get("replaced"), "none");
});

test("replace substitutes every occurrence of the original string", () => {
  const definition = templateFor({
    inputs: [input({ id: "source", subType: "dropdown", defaultDropDownItem: "a-b-a", options: [{ id: "a-b-a", label: "A B A" }] })],
    maths: [
      {
        type: "pricing",
        subType: "replace",
        id: "replaced",
        originalId: "source",
        replacements: [{ originalString: "a-b", replaceString: "z" }],
      } as unknown as Component,
    ],
  });
  assert.equal(evaluate(definition).values.get("replaced"), "z-a");
});

test("an empty declared dropdown default selects the first option, like live", () => {
  // awsSnowball's hidden `dimensionMeasures` declares `defaultDropDownItem: ""`.
  // Live tests that field for truthiness (`_getDefaultOption`, bundle 487319), so
  // the empty string falls through to `options[0]` exactly like a missing key.
  const result = evaluateInput(
    input({
      subType: "dropdown",
      label: "Select Dimension",
      defaultDropDownItem: "",
      displayInConfigSummary: true,
      options: [{ label: "Up to 104 vCPUs", id: "vcpu104" }],
    }),
    { ...context, overrides: {} }
  );
  assert.equal(result.value, "vcpu104");
  assert.deepEqual(result.saved, { value: "vcpu104" });
  assert.equal(result.configSummary, "Select Dimension (Up to 104 vCPUs)");
});

test("the Snowball device meter composes from the hidden dimension default", () => {
  // The upstream Upfront card builds its meter as
  // `concatenate(snowBallDevice, typeSelect, termSelect, dimensionMeasures)` and
  // rewrites it to `Yearly_104`. Dropping the empty-default dropdown from that
  // concatenation missed the meter, so `pricingComboV2` billed the device line
  // at 0.00 instead of the live 37,960.
  const snowball = resolverFor({
    "ingestionservicesnowball-snowball": {
      regions: {
        "US East (Ohio)": { Yearly_104: { price: "37960.0000000000" } },
      },
    },
  });
  const device = "Snowball Edge Compute Optimized with EC2 Compute Instances";
  const definition = templateFor({
    inputs: [
      input({
        id: "snowBallDevice",
        subType: "dropdown",
        defaultDropDownItem: device,
        options: [{ label: device, id: device }],
      }),
      input({
        id: "typeSelect",
        subType: "dropdown",
        defaultDropDownItem: "1",
        options: [
          { label: "Monthly", id: "2" },
          { label: "Upfront", id: "1" },
        ],
      }),
      input({
        id: "termSelect",
        subType: "dropdown",
        defaultDropDownItem: "1Year Price",
        options: [{ label: "1 Year Commit Upfront Pricing", id: "1Year Price" }],
      }),
      input({
        id: "dimensionMeasures",
        subType: "dropdown",
        defaultDropDownItem: "",
        options: [{ label: "Up to 104 vCPUs", id: "vcpu104" }],
      }),
      input({ id: "numberOfDevices_upFront", subType: "numericInput", defaultValue: 1 }),
    ],
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "termDimSelection",
        operands: [
          { variableId: "snowBallDevice" },
          { variableId: "typeSelect" },
          { variableId: "termSelect" },
          { variableId: "dimensionMeasures" },
        ],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "replace",
        id: "vcpuMeteredUnitName_yearly",
        originalId: "termDimSelection",
        replacements: [
          { originalString: `${device}11Year Pricevcpu104`, replaceString: "Yearly_104" },
        ],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "upfrontPriceyearly",
        mappingDefinitionName: "ingestionservicesnowball-snowball",
        refers: [{ variableId: "vcpuMeteredUnitName_yearly" }],
      } as unknown as Component,
      {
        type: "maths",
        subType: "basicMaths",
        id: "priceYearly",
        operation: "multiplication",
        decimalPlaces: 2,
        operands: [
          { variableId: "numberOfDevices_upFront", required: true },
          { variableId: "upfrontPriceyearly", required: false },
        ],
      } as unknown as Component,
      {
        type: "display",
        subType: "priceDisplay",
        id: "DisplayPrice",
        label: "Upfront",
        costType: "Upfront",
        decimalPlaces: 2,
        subTotalRefer: "priceYearly",
        refer: ["upfrontPriceyearly", "priceYearly"],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, snowball);
  assert.equal(result.values.get("vcpuMeteredUnitName_yearly"), "Yearly_104");
  assert.equal(result.values.get("upfrontPriceyearly"), 37960);
  assert.equal(result.values.get("priceYearly"), "37960.00");
  assert.deepEqual(result.serviceCost, { monthly: 0, upfront: 37960 });
});

test("pricingComboV2 prices a derived meter that the loaded region lacks as 0, like live", () => {
  // Live's lookup is `map[meter] || 0` (bundle offset 497900), for the composed
  // name as well. The zero is recorded as a substitution so the row reads
  // `substituted:N`; tests/missing-price.test.ts pins all three cases.
  const prices = resolverFor({
    "mediaconnect": { regions: { "US East (Ohio)": {} } },
  });
  const definition = templateFor({
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "DataProcessedReserved" }, { constant: "Mbps1Yr" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "price",
        mappingDefinitionName: "mediaconnect",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("price"), 0);
  assert.deepEqual(
    result.zeroSubstitutions.map((entry) => [entry.reason, entry.meter]),
    [["absent-meter", "DataProcessedReservedMbps1Yr"]]
  );
});

test("pricingComboV2 still fails closed when the region never loaded", () => {
  const prices = resolverFor({
    "mediaconnect": { regions: { "US West (Oregon)": { Meter: { price: "1" } } } },
  });
  const definition = templateFor({
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ constant: "Meter" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "price",
        mappingDefinitionName: "mediaconnect",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
  });
  assert.throws(() => evaluate(definition, prices), /no price for metered unit "Meter"/);
});

test("a hidden input is absent from state, not zero, so required subtraction is suppressed", () => {
  // SQL Server's gp3 storage card subtracts a free baseline from inputs that
  // are hidden for gp2. Live deletes those inputs from state, so the required
  // operand is missing and the subtraction is suppressed; zeroing them billed
  // a -67.70 credit.
  const definition = templateFor({
    inputs: [
      input({
        id: "gp3Iops",
        subType: "numericInput",
        defaultValue: 3000,
        displayIf: { "==": [{ type: "component", id: "storageType" }, "gp3"] },
      }),
      input({
        id: "storageType",
        subType: "dropdown",
        defaultDropDownItem: "gp2",
        options: [
          { id: "gp2", label: "gp2" },
          { id: "gp3", label: "gp3" },
        ],
      }),
    ],
    maths: [
      {
        type: "maths",
        subType: "basicMaths",
        operation: "subtraction",
        id: "billable",
        operands: [
          { variableId: "gp3Iops", required: true },
          { constant: 3000 },
        ],
      },
      {
        type: "maths",
        subType: "basicMaths",
        operation: "multiplication",
        id: "cost",
        operands: [
          { variableId: "billable", required: true },
          { constant: 0.02 },
        ],
      },
    ],
  });
  const result = evaluate(definition);
  assert.equal(result.values.get("billable"), 0);
  assert.equal(result.values.get("cost"), 0);
});

test("a hidden maths component is absent from state, not zero, so it cannot satisfy a required subtraction", () => {
  // MGN's free-tier shape in miniature: `allowance = count x 100` is hidden by
  // `displayIf`, and `billable = usage - allowance` is gated on usage exceeding
  // the allowance so it still runs. Live deletes the hidden allowance (bundle
  // 2011241) and the maths container drops hidden operands (2017750), so the
  // required subtrahend is missing and the subtraction is suppressed to 0.
  // Zeroing the allowance instead billed `usage x rate` inside the free tier.
  const definition = templateFor({
    inputs: [
      input({ id: "count", subType: "numericInput", defaultValue: 2 }),
      input({ id: "perUnit", subType: "numericInput", defaultValue: 10 }),
    ],
    maths: [
      {
        type: "maths",
        subType: "basicMaths",
        operation: "multiplication",
        id: "usage",
        operands: [
          { variableId: "count", required: true },
          { variableId: "perUnit", required: true },
        ],
      },
      {
        type: "maths",
        subType: "basicMaths",
        operation: "multiplication",
        id: "allowance",
        displayIf: { ">": [{ type: "component", id: "perUnit" }, 100] },
        operands: [{ variableId: "count", required: true }, { constant: 100 }],
      },
      {
        type: "maths",
        subType: "basicMaths",
        operation: "subtraction",
        id: "billable",
        displayIf: {
          ">": [
            { type: "component", id: "usage" },
            { type: "component", id: "allowance" },
          ],
        },
        operands: [
          { variableId: "usage", required: true },
          { variableId: "allowance", required: true },
        ],
      },
      {
        type: "maths",
        subType: "basicMaths",
        operation: "multiplication",
        id: "cost",
        operands: [
          { variableId: "billable", required: true },
          { constant: 0.5 },
        ],
      },
    ],
  });
  const result = evaluate(definition);
  assert.equal(result.values.get("cost"), 0);
  assert.equal(result.values.get("usage"), 20);
  assert.equal(result.values.get("allowance"), undefined);
  assert.equal(result.values.get("billable"), 0);
});

test("a hidden dropdown leaves pricingComboV2 at zero instead of failing closed", () => {
  // MediaConvert's Professional add-on dropdowns are hidden on Basic, and
  // their price components have no displayIf of their own. Live reads the
  // absent label and bills 0; throwing made Basic unpublishable.
  const prices = resolverFor({
    test: { regions: { "US East (Ohio)": { "Visible Meter": { price: "5" } } } },
  });
  const definition = templateFor({
    inputs: [
      input({
        id: "addOn",
        subType: "dropdown",
        defaultDropDownItem: "yes",
        options: [{ id: "yes", label: "Yes" }],
        displayIf: { "==": [{ type: "component", id: "tier" }, "Professional"] },
      }),
      input({
        id: "tier",
        subType: "dropdown",
        defaultDropDownItem: "Basic",
        options: [
          { id: "Basic", label: "Basic" },
          { id: "Professional", label: "Professional" },
        ],
      }),
    ],
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ variableId: "addOn" }, { constant: " Visible Meter" }],
      } as unknown as Component,
      {
        type: "pricing",
        subType: "pricingComboV2",
        id: "price",
        mappingDefinitionName: "test",
        refers: [{ variableId: "meter" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition, prices);
  assert.equal(result.values.get("price"), 0);
});

test("a column form export is visible to an input declared before the form", () => {
  // MediaLive's "Active hours (On Demand)" is declared before the columnFormIPM
  // that exports its Reserve Type. Live has the export in state before it
  // evaluates displayIf, so the input stays visible and the output bills hours.
  const form: Component = {
    type: "input",
    subType: "columnFormIPM",
    id: "form",
    disableCalculation: true,
    mappingDefinitionName: "test",
    primaryKey: "Codec",
    row: [
      { label: "Codec", type: "dropDown", selectorId: "Codec", defaultValue: "AVC", exportValueAs: "codec" },
      { label: "Tier", type: "dropDown", selectorId: "Tier", defaultValue: "Basic", exportValueAs: "tier" },
    ],
    calculationId: { hourly: "rate" },
  } as unknown as Component;
  const definition = templateFor({
    inputs: [
      input({
        id: "usage",
        subType: "numericInput",
        defaultValue: 2,
        displayIf: { "==": [{ type: "component", id: "tier" }, "Basic"] },
      }),
      form,
    ],
    maths: [
      {
        type: "maths",
        subType: "basicMaths",
        operation: "multiplication",
        id: "cost",
        operands: [
          { variableId: "usage", required: true },
          { constant: 3 },
        ],
      },
    ],
  });
  const data: ColumnFormPricingData = {
    pricingSelectors: ["Codec", "Tier"],
    selectors: { Codec: "AVC", Tier: "Basic" },
    regionPrices: { "AVC Basic": { price: "1" } },
    setMeters: ["AVC Basic"],
    manifest: { serviceId: "test", source: "test" },
    metadataUrl: "",
  };
  const result = evaluateTemplate({
    definition,
    template: definition.templates?.[0] as never,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: pricing,
    overrides: {},
    ...regionMaps(),
    columnForms: new Map([["form", data]]),
  });
  assert.equal(result.values.get("tier"), "Basic");
  assert.equal(result.values.get("usage"), 2);
  assert.equal(result.values.get("cost"), 6);
});

test("concatenate skips an absent operand instead of throwing", () => {
  const definition = templateFor({
    inputs: [
      input({
        id: "addOn",
        subType: "dropdown",
        defaultDropDownItem: "yes",
        options: [{ id: "yes", label: "Yes" }],
        displayIf: { "==": [{ type: "component", id: "tier" }, "Professional"] },
      }),
      input({
        id: "tier",
        subType: "dropdown",
        defaultDropDownItem: "Basic",
        options: [{ id: "Basic", label: "Basic" }],
      }),
    ],
    maths: [
      {
        type: "pricing",
        subType: "concatenate",
        id: "meter",
        operands: [{ variableId: "addOn" }, { constant: " 4K Transcode minute" }],
      } as unknown as Component,
    ],
  });
  const result = evaluate(definition);
  assert.equal(result.values.get("meter"), " 4K Transcode minute");
});
