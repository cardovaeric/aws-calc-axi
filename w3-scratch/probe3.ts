import { loadDefinition } from "../w3-dependent-selectors/src/data/definitions.ts";
import { loadColumnFormPricing } from "../w3-dependent-selectors/src/data/column-form.ts";
import { columnFormSelectorValues, asColumnFormComponent, evaluateColumnForm } from "../w3-dependent-selectors/src/engine/column-form.ts";

const code = "amazonElastiCache";
const def: any = await loadDefinition(code, "en_US", {});
const comps: any[] = [];
const walk = (o: any) => {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) { o.forEach(walk); return; }
  if (o.subType === "columnFormIPM" && o.id === "columnFormIPM") comps.push(o);
  for (const v of Object.values(o)) walk(v);
};
walk(def);
const component = asColumnFormComponent(comps[0]);
const mapping = def.mappingDefinitions.find((m: any) => m.mappingDefinitionName === component.mappingDefinitionName);
const overrides = {
  columnFormIPM: {
    "Number of Nodes": 2,
    "Instance Type": "cache.m5.xlarge",
    "Cache Engine": "Redis",
    "Instance Family": "Standard",
    TermType: "OnDemand",
  },
};
const { values } = columnFormSelectorValues(component, overrides.columnFormIPM);
console.log("values:", values);
const data = await loadColumnFormPricing({
  mappingUrl: mapping.mappingDefinitionURL,
  currency: "USD",
  regionName: "US East (Ohio)",
  values,
});
console.log("selectors:", data.selectors);
console.log("setMeters:", JSON.stringify(data.setMeters));
console.log("price records:", Object.keys(data.regionPrices).length);
