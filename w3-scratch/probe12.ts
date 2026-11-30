const m = await import("../w3-dependent-selectors/src/engine/column-form.ts");
const component: any = {
  id: "x", label: "x", mappingDefinitionName: "fsx-lustre-calc", primaryKey: "Storage type",
  secondaryKey: ["Cache Type", "Throughput capacity"],
  row: [
    { label: "S", type: "dropDown", selectorId: "Storage type", defaultValue: "SSD" },
    { label: "C", type: "dropDown", selectorId: "Cache Type", dependent: "Storage type" },
    { label: "T", type: "dropDown", selectorId: "Throughput capacity", defaultValue: "50 MBps/TiB" },
  ],
};
const aggs = [
  { "Storage type": "HDD", "Cache Type": "No Cache", "Throughput capacity": "12 MBps/TiB" },
  { "Storage type": "SSD", "Cache Type": "No Cache", "Throughput capacity": "1000 MBps/TiB" },
  { "Storage type": "HDD", "Cache Type": "SSD cache", "Throughput capacity": "12 MBps/TiB" },
].map((selectors) => ({ selectors: { Location: "US East (Ohio)", ...selectors } }));
const data: any = { pricingSelectors: [], selectors: { "Storage type": "SSD" }, regionPrices: {}, setMeters: [], manifest: { serviceId: "fsx", source: "x" }, metadataUrl: "x", aggregations: aggs };
const tree = m.buildColumnFormSelectorTree(component, aggs, {}, data.selectors);
console.log(JSON.stringify(tree.options));
console.log(m.resolveColumnFormSelectors(component, { "Storage type": "SSD", "Cache Type": "SSD cache" }, data));
