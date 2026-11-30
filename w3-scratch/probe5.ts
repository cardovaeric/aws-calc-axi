import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";

const cases: Array<[string, Record<string, unknown>]> = [
  ["amazonRedshift", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge", TermType: "OnDemand" } }],
  ["amazonRedshift", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge", TermType: "Reserved", LeaseContractLength: "1yr", PurchaseOption: "No Upfront" } }],
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "SSD", "Cache Type": "RC20", "Throughput capacity": "125" } }],
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "SSD" } }],
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "HDD", "Cache Type": "RC20" } }],
  ["amazonElasticsearchService", { columnFormIPM_1: { "Instance Type": "r5.2xlarge.search", TermType: "Reserved", LeaseContractLength: "1yr", PurchaseOption: "No Upfront" }, columnFormIPM_2: { "Number of Nodes Dedicated master": 0 } }],
];
for (const [code, set] of cases) {
  try {
    const result = await evaluateService({ code, region: "us-east-2", set }, {});
    console.log("OK  ", code, JSON.stringify(set), "=>", JSON.stringify(result.serviceCost));
  } catch (error: any) {
    console.log("FAIL", code, JSON.stringify(set), "=>", error.code, error.message);
  }
}
