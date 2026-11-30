import { loadSpecFile } from "../w3-dependent-selectors/src/estimate/spec.ts";
import { buildFromSpec } from "../w3-dependent-selectors/e2e/helpers/build.ts";
const spec = await loadSpecFile("../w3-dependent-selectors/examples/dependent-selectors.yaml");
const { result } = await buildFromSpec(spec);
console.log("total:", JSON.stringify(result.serviceTotal));
for (const s of result.services) {
  console.log("-", JSON.stringify(Object.keys(s)), JSON.stringify(s.evaluated.serviceCost), "|", s.evaluated.configSummary);
  console.log("  saved:", JSON.stringify(s.evaluated.calculationComponents));
}
