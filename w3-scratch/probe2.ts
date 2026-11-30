const B = "https://calculator.aws/pricing/2.0/meteredUnitMaps";
const mappings = [
  "elasticache/USD/current/elasticache-calc",
  "es/USD/current/es-data-instance-calc",
  "fsx/USD/current/fsx-lustre-calc",
  "redshift/USD/current/redshift-calc-new",
];
async function get(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
for (const mapping of mappings) {
  const url = `${B}/${mapping}/metadata.json`;
  console.log("#####", mapping);
  const meta: any = await get(url);
  console.log(" manifest:", JSON.stringify(meta.manifest));
  console.log(" primarySelectors:", JSON.stringify(meta.primarySelectors));
  console.log(" secondarySelectors:", JSON.stringify(meta.secondarySelectors));
  console.log(" keys:", Object.keys(meta));
  const agg: any = await get(`${B}/${mapping}/primary-selector-aggregations.json`);
  console.log(" aggregation rows:", agg.aggregations.length);
  const locations = new Set(agg.aggregations.map((a: any) => a.selectors.Location));
  console.log(" locations:", locations.size, [...locations].slice(0,3));
  for (const loc of ["US East (Ohio)", "US East (N. Virginia)"]) {
    const rows = agg.aggregations.filter((a: any) => a.selectors.Location === loc);
    console.log(` ${loc} rows:`, rows.length);
    if (rows.length) {
      const keys = Object.keys(rows[0].selectors);
      console.log("  selector keys:", JSON.stringify(keys));
      for (const k of keys.filter((k) => k !== "Location")) {
        const vals = [...new Set(rows.map((r: any) => r.selectors[k]))];
        console.log(`  ${k}: ${vals.length}`, JSON.stringify(vals.slice(0, 12)));
      }
      console.log("  sample row:", JSON.stringify(rows[0]));
    }
  }
}
