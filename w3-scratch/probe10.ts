import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";

const cases: Array<[string, Record<string, unknown>]> = [
  ["amazonElastiCache", {
    columnFormIPM_dsp: { "Cache Engine": "Redis", TermType: "OnDemand" },
    columnFormIPM: { "Number of Nodes": 2, "Instance Type": "cache.m5.xlarge", "Cache Engine": "Redis", "Instance Family": "Standard", TermType: "OnDemand" },
    columnFormIPMDT: { "Number of Nodes": 0, "Instance Type": "cache.r6gd.12xlarge", "Cache Engine": "Redis", "Instance Family": "Memory optimized", TermType: "OnDemand" },
  }],
  ["amazonElastiCache", {
    columnFormIPM_dsp: { "Cache Engine": "Redis", TermType: "OnDemand" },
    columnFormIPM: { "Number of Nodes": 2, "Instance Type": "cache.m5.xlarge", "Cache Engine": "Redis", "Instance Family": "Standard", TermType: "Reserved" },
    columnFormIPMDT: { "Number of Nodes": 0, "Instance Type": "cache.r6gd.12xlarge", "Cache Engine": "Redis", "Instance Family": "Memory optimized", TermType: "OnDemand" },
  }],
  ["amazonElasticsearchService", {
    columnFormIPM_1: { "Number of Nodes Data instance": 2, "Instance Type": "r5.2xlarge.search" },
    columnFormIPM_2: { "Number of Nodes Dedicated master": 0 },
    columnFormIPM: { "Number of Nodes": 0, "Instance Type": "ultrawarm1.large.search" },
  }],
  ["amazonElasticsearchService", {
    columnFormIPM_1: { "Number of Nodes Data instance": 2, "Instance Type": "r5.2xlarge.search", TermType: "Reserved" },
    columnFormIPM_2: { "Number of Nodes Dedicated master": 0 },
    columnFormIPM: { "Number of Nodes": 0, "Instance Type": "ultrawarm1.large.search" },
  }],
];
for (const [code, set] of cases) {
  try {
    const result = await evaluateService({ code, region: "us-east-2", set }, {});
    console.log("OK  ", code, "=>", JSON.stringify(result.serviceCost));
    console.log("      summary:", result.configSummary);
    console.log("      saved:", JSON.stringify(result.calculationComponents));
  } catch (error: any) {
    console.log("FAIL", code, "=>", error.code, error.message);
  }
}
