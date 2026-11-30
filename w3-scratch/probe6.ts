import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";
try {
  await evaluateService({ code: "amazonRedshift", region: "us-east-2", set: { columnFormIPM: { "Number of Nodes": 2, "Instance Type": "ra3.4xlarge" } } }, {});
} catch (e: any) {
  console.log("name", e.name, "url", e.url, "status", e.status, "message", e.message);
  console.log(e.stack?.split("\n").slice(0,8).join("\n"));
}
