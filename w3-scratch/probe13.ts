import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";
const cases: Array<[string, Record<string, unknown>]> = [
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "SSD" } }],
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "HDD", "Cache Type": "SSD cache" } }],
  ["amazonFSxForLustre", { columnFormIPM: { "Storage type": "SSD", "Cache Type": "SSD cache" } }],
];
for (const [code, set] of cases) {
  try {
    const r = await evaluateService({ code, region: "us-east-2", set }, {});
    console.log("OK  ", JSON.stringify(set), "=>", JSON.stringify(r.serviceCost), "|", r.configSummary);
    console.log("     saved:", JSON.stringify(r.calculationComponents.columnFormIPM));
  } catch (e: any) { console.log("FAIL", JSON.stringify(set), "=>", e.code, e.message); }
}
