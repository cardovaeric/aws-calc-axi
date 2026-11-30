import { loadSpecFile } from "../w3-dependent-selectors/src/estimate/spec.ts";
import { buildFromSpec } from "../w3-dependent-selectors/e2e/helpers/build.ts";
const spec = await loadSpecFile("examples/elasticache-column-form.yaml");
const { result } = await buildFromSpec(spec);
const s: any = result.services[0];
console.log("summary:", s.evaluated.configSummary);
console.log("cost:", JSON.stringify(s.evaluated.serviceCost));
console.log("saved:", JSON.stringify(s.evaluated.calculationComponents?.["columnFormIPM"] ?? s.evaluated.calculationComponents, null, 1).slice(0, 1200));
