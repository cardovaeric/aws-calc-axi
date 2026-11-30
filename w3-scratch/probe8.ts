import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";

const cases: Array<[string, Record<string, unknown>]> = [
  ["amazonElastiCache", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "cache.m5.xlarge", "Cache Engine": "Redis", "Instance Family": "Standard", TermType: "OnDemand" } }],
  ["amazonElastiCache", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "cache.m5.xlarge", "Cache Engine": "Redis", "Instance Family": "Standard", TermType: "Reserved" } }],
  ["amazonElastiCache", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "cache.m5.xlarge", "Cache Engine": "Redis", "Instance Family": "Standard", TermType: "Reserved", LeaseContractLength: "3yr", PurchaseOption: "No Upfront" } }],
  ["amazonRedshift", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge" } }],
  ["amazonRedshift", { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge", TermType: "Reserved" } }],
  ["amazonElasticsearchService", { columnFormIPM_1: { "Number of Nodes Data instance": 2, "Instance Type": "r5.2xlarge.search" }, columnFormIPM_2: { "Number of Nodes Dedicated master": 0 } }],
  ["amazonElasticsearchService", { columnFormIPM_1: { "Number of Nodes Data instance": 2, "Instance Type": "r5.2xlarge.search", TermType: "Reserved" }, columnFormIPM_2: { "Number of Nodes Dedicated master": 0 } }],
];
for (const [code, set] of cases) {
  try {
    const result = await evaluateService({ code, region: "us-east-2", set }, {});
    console.log("OK  ", code, JSON.stringify(set), "=>", JSON.stringify(result.serviceCost));
    console.log("      summary:", result.configSummary);
    console.log("      saved:", JSON.stringify(result.calculationComponents));
  } catch (error: any) {
    console.log("FAIL", code, JSON.stringify(set), "=>", error.code, error.message);
  }
}
