import { evaluateService } from "../w3-dependent-selectors/src/engine/service.ts";
for (const [code, region] of [["mediaLiveInput1","us-east-2"],["amazonWorkSpaces","us-east-2"],["amazonAppStream","us-east-2"]] as const) {
  try { await evaluateService({ code, region }, { cache: { offline: true } }); console.log("OK", code); }
  catch (e: any) { console.log(code, "->", e.name, e.code, e.message.slice(0,300)); }
}
