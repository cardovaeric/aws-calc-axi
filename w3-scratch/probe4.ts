const B = "https://calculator.aws/pricing/2.0/meteredUnitMaps";
async function get(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
const targets: Array<[string, string]> = [
  ["elasticache", "elasticache-calc"],
  ["es", "es-data-instance-calc"],
  ["es", "es-instance-calc"],
  ["es", "es-ultrawarm-calc-new"],
  ["fsx", "fsx-lustre-calc"],
  ["redshift", "redshift-calc-new"],
];
for (const [service, mapping] of targets) {
  const base = `${B}/${service}/USD/current/${mapping}`;
  const meta: any = await get(`${base}/metadata.json`);
  const agg: any = await get(`${base}/primary-selector-aggregations.json`);
  const keys = new Set<string>();
  for (const row of agg.aggregations) for (const k of Object.keys(row.selectors)) keys.add(k);
  console.log(mapping, "| meta primary:", JSON.stringify(meta.primarySelectors), "| meta secondary:", JSON.stringify(meta.secondarySelectors));
  console.log("   aggregation selector keys:", JSON.stringify([...keys]));
}
