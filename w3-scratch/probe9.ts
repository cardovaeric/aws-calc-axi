import { loadDefinition } from "../w3-dependent-selectors/src/data/definitions.ts";
import { loadColumnFormPricing } from "../w3-dependent-selectors/src/data/column-form.ts";
import {
  asColumnFormComponent,
  columnFormSelectorValues,
  resolveColumnFormSelectors,
  buildColumnFormSelectorTree,
} from "../w3-dependent-selectors/src/engine/column-form.ts";

const def: any = await loadDefinition("amazonRedshift", "en_US", {});
const comps: any[] = [];
const walk = (o: any) => {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) { o.forEach(walk); return; }
  if (o.subType === "columnFormIPM") comps.push(o);
  for (const v of Object.values(o)) walk(v);
};
walk(def);
const component = asColumnFormComponent(comps[0]);
const mapping = def.mappingDefinitions.find((m: any) => m.mappingDefinitionName === component.mappingDefinitionName);
const raw = { "Number of Nodes": 2, "Instance Type": "ra3.4large" };
const overrides = { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge", TermType: "Reserved" };
const { values } = columnFormSelectorValues(component, overrides);
const data = await loadColumnFormPricing({
  mappingUrl: mapping.mappingDefinitionURL,
  currency: "USD",
  regionName: "US East (Ohio)",
  values,
});
console.log("values in:", values);
console.log("matched selectors:", data.selectors, "exact:", data.exactMatch);
console.log("setMeters:", JSON.stringify(data.setMeters));
const tree = buildColumnFormSelectorTree(component, data.aggregations!, data.regionPrices as any, data.selectors);
console.log("dependents:", tree.dependents);
console.log("options:", JSON.stringify(tree.options, null, 1).slice(0, 800));
const resolved = resolveColumnFormSelectors(component, overrides, data);
console.log("resolved:", resolved.values, "dropped:", resolved.dropped);
