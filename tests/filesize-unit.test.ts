import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTemplate } from "../src/engine/template.ts";
import type { Component, ServiceDefinition, Template } from "../src/data/definitions.ts";
import { regionMaps, resolverFor } from "./helpers.ts";

const pricing = resolverFor({});

/**
 * The live option ids for a fileSize component (`y`, analysis/bundle.js
 * 2177350). Live's rehydrator (`Me`, bundle 2995311) finds the saved `unit`
 * with an exact match over this list.
 */
function liveFileSizeUnitIds(component: Component): string[] {
  const sizes = (component["dropDownSize"] as Array<{ id: string }>) ?? [];
  const frequencies = (component["dropDownFrequency"] as Array<{ id: string }>) ?? [];
  if (frequencies.length === 0) return sizes.map((size) => `${size.id}|NA`);
  return sizes.flatMap((size) =>
    frequencies.map((frequency) => `${size.id}|${frequency.id}`)
  );
}

/**
 * IoT Analytics "Data generation by each device" and "Data queried per month"
 * both offer `month`, while "Data scanned per query" has no frequency dropdown
 * and offers only `<size>|NA`. The first two are the inputs whose saved `kb|NA`
 * and `gb|NA` units rehydrated as "100 undefined" and dropped their cost; the
 * third is the control that kept its unit and price.
 */
const monthlyInput: Component = {
  type: "input",
  subType: "fileSize",
  id: "Data_generation_by_each_device",
  label: "Data generation by each device",
  defaultValue: 1,
  dropDownSize: [
    { label: "KB", id: "kb" },
    { label: "MB", id: "mb" },
    { label: "GB", id: "gb" },
  ],
  defaultOption: { size: "mb", frequency: "month" },
  dropDownFrequency: [{ label: "month", id: "month" }],
  outputSize: "gb",
  outputFrequency: "month",
  displayInConfigSummary: true,
  validations: { required: true, allowDecimals: true },
};

const controlInput: Component = {
  type: "input",
  subType: "fileSize",
  id: "Data_scanned_per_query",
  label: "Data scanned per query",
  defaultValue: 0,
  dropDownSize: [
    { label: "MB", id: "mb" },
    { label: "GB", id: "gb" },
    { label: "TB", id: "tb" },
  ],
  defaultOption: { size: "gb", frequency: "NA" },
  outputSize: "tb",
  outputFrequency: "NA",
  displayInConfigSummary: true,
  validations: { required: false, allowDecimals: true },
};

const definition = {
  serviceCode: "awsIoTAnalytics",
  serviceName: "AWS IoT Analytics",
  templates: [
    {
      id: "template_0",
      cards: [
        {
          title: "Data Storage",
          inputSection: { components: [monthlyInput, controlInput] },
        },
      ],
    },
  ],
} as unknown as ServiceDefinition;

test("a monthly fileSize resolves an NA override to the frequency live offers, and leaves the NA control alone", () => {
  const template = definition.templates?.[0] as Template;
  const result = evaluateTemplate({
    definition,
    template,
    regionCode: "us-east-2",
    regionName: "US East (Ohio)",
    prices: pricing,
    overrides: {
      Data_generation_by_each_device: { value: 100, unit: "kb|NA" },
      Data_scanned_per_query: { value: 1, unit: "gb|NA" },
    },
    ...regionMaps(),
    columnForms: new Map(),
  });

  const monthlySaved = result.calculationComponents["Data_generation_by_each_device"];
  const controlSaved = result.calculationComponents["Data_scanned_per_query"];

  // The saving input gets the exact id live rebuilt from its own dropdowns.
  assert.deepEqual(monthlySaved, { value: 100, unit: "kb|month" });
  assert.ok(liveFileSizeUnitIds(monthlyInput).includes("kb|month"));

  // The control is untouched: a fix that forces every fileSize onto a
  // frequency would make this `gb|month`, which live does not offer here.
  assert.deepEqual(controlSaved, { value: 1, unit: "gb|NA" });
  assert.ok(liveFileSizeUnitIds(controlInput).includes("gb|NA"));

  // Both values use the resolved unit, so neither prices as an absent input.
  assert.equal(
    result.values.get("Data_generation_by_each_device"),
    100 * 9.5367432e-7
  );
  assert.equal(result.values.get("Data_scanned_per_query"), 0.0009765625);
  assert.equal(
    result.configSummary,
    "Data generation by each device (100 KB per month), Data scanned per query (1 GB)"
  );
});
