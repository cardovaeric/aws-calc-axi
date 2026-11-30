const { buildColumnFormSelectorTree, resolveColumnFormSelectors } = await import("../w3-dependent-selectors/src/engine/column-form.ts");

const component: any = {
  id: "columnFormIPM", label: "x", mappingDefinitionName: "fsx-lustre-calc",
  primaryKey: "Storage type", secondaryKey: ["Cache Type", "Throughput capacity"],
  row: [
    { label: "Storage Type", type: "dropDown", selectorId: "Storage type", defaultValue: "SSD" },
    { label: "Cache Type", type: "dropDown", selectorId: "Cache Type", dependent: "Storage type" },
    { label: "Throughput", type: "dropDown", selectorId: "Throughput capacity", defaultValue: "50 MBps/TiB" },
  ],
};
const aggs = [
  { "Storage type": "HDD", "Cache Type": "N/A", "Throughput capacity": "12" },
  { "Storage type": "HDD", "Cache Type": "N/A", "Throughput capacity": "40" },
  { "Storage type": "HDD", "Cache Type": "RC20", "Throughput capacity": "12" },
  { "Storage type": "HDD", "Cache Type": "RC20", "Throughput capacity": "40" },
  { "Storage type": "SSD", "Cache Type": "N/A", "Throughput capacity": "1000" },
  { "Storage type": "SSD", "Cache Type": "N/A", "Throughput capacity": "125" },
  { "Storage type": "SSD", "Cache Type": "N/A", "Throughput capacity": "250" },
  { "Storage type": "SSD", "Cache Type": "N/A", "Throughput capacity": "500" },
].map((selectors) => ({ selectors: { Location: "US East (Ohio)", ...selectors } }));
const data: any = {
  pricingSelectors: [], selectors: { Location: "US East (Ohio)", "Storage type": "SSD", "Cache Type": "N/A", "Throughput capacity": "1000" },
  regionPrices: {}, setMeters: [], manifest: { serviceId: "fsx", source: "x" }, metadataUrl: "x", aggregations: aggs,
};
const tree = buildColumnFormSelectorTree(component, aggs, {}, data.selectors);
console.log("dependents:", JSON.stringify(tree.dependents));
console.log("options:", JSON.stringify(tree.options));
console.log("resolved SSD:", resolveColumnFormSelectors(component, undefined, data));
console.log("resolved RC20:", resolveColumnFormSelectors(component, { "Storage type": "SSD", "Cache Type": "RC20" }, data));
