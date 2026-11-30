import { loadDefinition } from "../w3-dependent-selectors/src/data/definitions.ts";

const codes = ["amazonElastiCache","amazonElasticsearchService","amazonFSxForLustre","amazonRedshift"];
for (const code of codes) {
  const def = await loadDefinition(code, "en_US", {});
  console.log("#####", code);
  const comps: any[] = [];
  const walk = (o: any) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o.subType === "columnFormIPM") comps.push(o);
    for (const v of Object.values(o)) walk(v);
  };
  walk(def);
  for (const c of comps) {
    console.log(" -", c.id, "mapping", c.mappingDefinitionName,
      "primary", JSON.stringify(c.primaryKey), "secondary", JSON.stringify(c.secondaryKey));
    for (const r of c.row) {
      console.log("    row", JSON.stringify(r.selectorId), "type", r.type,
        "dependent", JSON.stringify(r.dependent), "default", JSON.stringify(r.defaultValue),
        "keepDefault", r.keepDefault, "prioritizedKey", JSON.stringify(c.prioritizedKey));
    }
  }
}
