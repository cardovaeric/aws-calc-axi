# W20 price-data gaps: five services that cannot price

The preparation pass reported five services that fail closed because the price
files do not carry their tiered meters in any region: `amazonCertificateManager`,
`amazonCognito`, `amazonTranscribe`, `awsElementalMediaTailor` and
`awsFirewallManager`. This wave drove the live calculator for all five, traced
where live gets its numbers, and compared that with the loaders in this repo.

**Bottom line.** None of the five is a price-data gap that this repo can close by
fetching a file or a region key. Live prices all five, from the same files this
repo already loads, using the meters that *are* present. Where a meter the
definition names is missing, live does not fail: its `tieredPricing` component
prices every absent tier at **0**, its `singlePricePoint` component already does
the same here, and for the one service whose card is entirely absent from the
data live hides the whole card (`hideCardWhenMissing`). Our `resolveTiers` throws
on the same absent meter, so the service becomes unpriceable. The missing data is
real and unfetchable under the names the definitions use; the *fix* is live's
zero fallback in tier resolution, which lives in `src/engine/pricing-engine.ts`
and is outside this task's edit mandate. No code was changed.

Of the forty-four meters the five definitions name that `us-east-2` cannot
resolve: 16 appear in no published calculator file at all, 14 appear only in
*other* regions' buckets, 4 (Cognito) only under GovCloud region keys, 9
(Firewall Manager) only under a `"<id> V1"` key in the region-less bucket, and 1
(ACM) only under a case-different key. Live ignores or zeroes every one of them;
the `" V1"` dimension is documented below, and adopting it would move our numbers
*away* from live.

## What live actually does

Live's only price query is the static per-service file this repo also fetches:

```
GET https://calculator.aws/pricing/2.0/meteredUnitMaps/<service>/USD/current/<file>.json
```

There is no per-request price query, no Elasticsearch call and no index file. The
`manifest.esIndex` / `manifest.queryConfig` fields in those files are ETL
metadata for the publish-side index; nothing in the browser reads them for
pricing.

Network trace, captured with `agent-browser` per service (see "Reproduce"):

| Service | Price files live fetched |
| --- | --- |
| `amazonCertificateManager` | `acm/USD/current/acm.json` |
| `amazonCognito` | `cognito/USD/current/cognito.json` |
| `amazonTranscribe` | `transcribe/USD/current/transcribe.json` |
| `awsElementalMediaTailor` | `elementalmediatailor/USD/current/elementalmediatailor.json` |
| `awsFirewallManager` | `config/…/config.json`, `networkfirewall/…/networkfirewall.json`, `waf/…/waf.json`, `route53/…/route53.json`, `shield/…/shield-calc.json`, `fms/…/fms.json` |

Those are exactly the URLs `definition.mappingDefinitions[].mappingDefinitionURL`
declares, resolved by `pricingUrl()` in `src/endpoints.ts` - byte for byte the
same request this repo makes.

The bundle is `https://calculator.aws/42c3e45d-da28-4f7f-9043-598b787291c1/static/js/bundle.js`,
sha256 `adbd5f41de571332731f4900784216ad1e26b0473d17449e21e271d61f0ada9c` -
identical to the `analysis/bundle.js` the earlier reports cite, so the offsets
below line up with the repo's own copy.

### 1. The loader: `pricingData` is regional, with the global bucket merged in

`analysis/bundle.js` offset 895664 (the per-service loader):

```js
if (t && t.regions) { const {regionalPrices: e, nonRegionalPrices: r} = Object(c.a)(t.regions); t.regions = e; t.nonRegions = r }
...
const i = { pricingData: t.regions[d] || (o ? Object(c.b)(t.nonRegions) : null) || e };
```

`d` is the region *display name* (`US East (Ohio)`), so `pricingData` is the
region's own meter map. The split at offset 1492123 does the merge:

```js
const i = ["Any","any","","all","All","All regions"];
      // globalPrices: fold every region-less bucket together
      // regionalPrices: for each real region, add global keys the region lacks
```

That is the same "region wins, global fills the gaps" rule
`mergeNonRegionPrices()` in `src/data/pricing.ts` already implements, with the
same key list. Region bucket, key and mapping name are therefore identical
between live and this repo. (Live ignores `mappingDefinitions[].includeRegions`;
the string never appears in the bundle. This repo ignores it too.)

### 2. Tiered pricing: an absent meter is priced at 0

`analysis/bundle.js` offset 2823503, the `tieredPricing` component's connected copy:

```js
i = t.inputData.tiers[o] ? t.inputData.tiers[o] : t.inputData.tiers.allRegions;
const d = e => f.pricingData && f.pricingData[e.meteredUnit]
  ? t.applyEligibleSubtotalModifier(f.pricingData[e.meteredUnit].price)
  : 0;
return { value: i.map(e => ({...e, price: d(e)})) }
```

and the compact renderer of the same component at offset 2822838:

```js
{value: i.map(e => ({...e, price: r && r[e.meteredUnit] ? r[e.meteredUnit].price : 0}))}
```

Live never checks whether a tier meter exists. The tier is rendered, priced at
0, and the tiered cost walk (`if (v > 0)`) simply prints no line for it. A tier
whose meter is missing therefore contributes 0 to the service cost and produces
no calculation line.

`singlePricePoint` behaves the same way (`n = a[o] ? a[o] : 0`, offset 498157).
This repo already mirrors that in `singlePricePoint()`
(`src/engine/pricing-engine.ts`, with the same offset cited in its comment) but
`resolveTiers()` deliberately does not:

```ts
if (!context.prices.has(mapping, tier.meteredUnit)) {
  throw new MissingPriceError(tier.meteredUnit, context.regionName, mapping);
}
```

That one line is why all five services fail closed. Live's counterpart is the
`?? 0` above.

### 3. Card visibility: `hideCardWhenMissing` defaults to true

`analysis/bundle.js` offset 423860:

```js
hideCard: (e, t, r, n) => {
  let i = true; const o = [];
  const c = e.inputSection.components.filter(e => "pricing"===e.type && "tieredPricing"===e.subType);
  const l = e => false !== e?.backwardCompatibility?.hideCardWhenMissing;   // default TRUE
  c.forEach(e => { if (!l(e)) return; (e.tiers[t] || e.tiers.allRegions).forEach(e => o.push(e.meteredUnit)) });
  ...
  for (...) if (isMissing(r[o[u]])) { i = false; break }   // r = the region's meter map
  return i
}
```

and the caller (offset 2912328) applies it only when the service is *not*
`displayAutomation`:

```js
const j = "object" === typeof allMeteredUnits && !isEmpty(allMeteredUnits);
const T = -1 === ["dataTransferV2","dataTransfer","rds"].indexOf(e.cardType);
if (j && T && !displayAutomation) E = hideCard(card, region, allMeteredUnits, allDataTransferMeteredUnits);
```

So a card whose pricing meters are absent disappears from the live form, unless
its components opt out with `backwardCompatibility.hideCardWhenMissing: false`.
Cards also carry their own `displayIf` `exists` guards on the same meters, which
is a second, independent gate. This repo has no `hideCard` logic at all
(`grep -rn hideCardWhenMissing src` returns nothing).

## Per service

All measurements in `us-east-2` (US East (Ohio)), the calculator's default
region, so they line up with the preparation pass. Live numbers were read off the
configure page's `Total Monthly cost` and the `Show calculations` panel.

| Service | What live shows | Where live's meter comes from | What we load | Verdict |
| --- | --- | --- | --- | --- |
| `amazonCertificateManager` | 20,000 API calls -> **0.50 USD**; panel prints `10,000 API calls x 0 USD = 0.00` + `10,000 x 0.00005 = 0.50` | `acm.json`, region `US East (Ohio)`, meter `kP1tCsqxkzAwp8GlXykVtd_G6gco7uW2We6MB_8jws0` (tier 2). Tier 1 is named `-VSpze…-R994`, published as `-VSpze…-r994` at `0.0000000000`; live's exact-match lookup misses it and falls back to 0 | same file, same region; the whole service fails on the tier-1 miss | **We can fetch it**: the meter exists, case-different, at 0.00. Zero fallback reproduces live exactly (0.50) |
| `amazonCognito` | Lite tier, 200,000 MAU, ASF on -> **7,205.01 USD** | `cognito.json`, meters `-5wDvEga…`, `Omf3bvgv…`, `QDzU_KLA…`, `ewevr2RZ…` (0.0055/0.0046/…) and ASF `jcXiREE6…`… | same file; fails on `cognitoUserPool_tierPriceLimitedUse` (`JsC_lulO…`) | **Not for commercial regions**: those 4 meters exist only under the two GovCloud region keys. Live zero-prices the tier; its number comes from the *other* tier table |
| `amazonTranscribe` | 100 batch minutes -> **0.60 USD**, from `0.0001 USD` per second (`pVuYpkwZ…`); no tiered line printed | `transcribe.json`; the single-price meters are present, every tiered rate that would show a nonzero number is either absent or zeroed by live | same file; fails on `lE9QExfQ…` (tier 1 of `tieredTranscriptionRate4_combined`) | **Not available**: 14 distinct meters are absent from every bucket in every region; the other 14 exist in some *other* regions only. Live prices them 0 |
| `awsElementalMediaTailor` | 730 basic + 730 standard channel hours -> **328.50 USD**. The live form has **no ad-insertion input at all** | `elementalmediatailor.json`; channel assembly `TLZLlaOX…` 0.10 and `Sy0zBEQh…` 0.35. The `Ad Insertion …` tier values are human labels no file carries, so `hideCard` drops the card | same file; fails on `Ad Insertion 0 to 5000000 per month` | **Not available**: the tier values are labels, not keys. Live removes the card (`displayAutomation` is undefined here), so the tiers never resolve |
| `awsFirewallManager` | full form (2 policies, 5 accounts, 1000 config items/evals, 1 endpoint, 100 GB, 2 ACLs x 5 rules, 2 domains, 10M DNS queries, 200 TB ELB, 200 TB EIP, 5 SGs) -> **19,556.85 USD** | `shield-calc.json` etc.; the Shield Advanced data-transfer bands live uses are `tierExp_1`/`tierExp_2` (`Z6O1C3tW…` 0.05, `FhHN1JVS…` 0.04, `ldOVKz5Q…` 0.03), all present | same six files; fails on `FA_6qS1yp…` (tier 1 of `tierExp`) | **Partly fetchable**: the 9 missing meters exist only as `"<id> V1"` keys in the region-less buckets. Live does not use them either, so the CloudFront / Global Accelerator / Shield subscription lines are 0 |

### amazonCertificateManager

1. **Live price.** 20,000 API calls, `US East (Ohio)`: `Total Monthly cost: 0.50 USD`,
   upfront 0.00. `Show calculations` prints both tiers, the free tier as `0 USD`.
2. **Where live gets it.** `pricing/2.0/meteredUnitMaps/acm/USD/current/acm.json`,
   region key `US East (Ohio)`, tier-2 meter
   `kP1tCsqxkzAwp8GlXykVtd_G6gco7uW2We6MB_8jws0` = `0.0000500000`. Tier 1
   (`0 … 10000`) is named `-VSpzeYEDVnZJ0IBtNwVbYpzI_hGoxzDKc9lw6-R994` in the
   definition but published as `-VSpzeYEDVnZJ0IBtNwVbYpzI_hGoxzDKc9lw6-r994`
   (`…r994`, lower-case) at `0.0000000000`, in 36 of the file's 37 buckets (all
   but the internal `TST` bucket). Live's lookup is an exact string match, so it
   misses the meter and prices the tier 0. The number is right by luck, not by
   matching.
3. **Can we fetch it?** Yes - the real meter record is fetchable and its price is
   zero. This is the one row where the data exists and the *only* reason we still
   fail is the eager `throw` in `resolveTiers`; a case-insensitive lookup would
   also work, but live does not do that, and inventing it would make our free tier
   come from a record live does not read.
4. **Fix.** Zero fallback in `resolveTiers` (engine). With it, this repo produces
   0.50, matching live to the cent.

### amazonCognito

1. **Live price.** Template `Cognito` (Lite), 200,000 MAU, advanced security
   features on: **7,205.01 USD** monthly (`955.00` user-pool tiered + `6,250`
   ASF tiered + `0.01` federation). `CognitoEssentials` with the same 200,000
   MAU gives **2,850.00** (flat `0.015`), and that template has no tiered user
   pool component at all.
2. **Where live gets it.** `cognito.json`, region `US East (Ohio)`. The Lite
   template carries two tiered user-pool tables; `cognitoUserPool_tierPrice`
   (meters `-5wDvEga…` `0.0055`, `Omf3bvgv…` `0.0046`, `QDzU_KLA…`, `ewevr2RZ…`)
   is present everywhere and produces the 955.00.
   `cognitoUserPool_tierPriceLimitedUse` (`JsC_lulO…`, `dc8Rqg4p…`, `H23JKLaC…`,
   `mWZuehhj…`) exists **only** under `AWS GovCloud (US-East)` and `AWS GovCloud
   (US)`. In a commercial region live resolves all four tiers to 0, and the
   table's consumer (`cognitoUserPool_MAUCostLimitedUseTiers`, a
   `tieredPricingMath` that `cognitoUserPool_totalMAUCost` adds) is itself
   `displayIf`-gated on `exists` for the same four meters, so the consumer is
   skipped and the zero never reaches the total.
3. **Can we fetch it?** Yes, the file carries them - but only under GovCloud
   region keys. That is a *different region key* inside the same file, not a
   different file, and pulling GovCloud prices into commercial regions would be
   wrong. This is definition/engine eagerness, not missing data for the number
   live shows.
4. **Fix.** Zero fallback in `resolveTiers`. With it this repo produces
   **7,205.00** - one cent below live. The cent is a separate divergence in the
   SAML/OIDC federation subtotal (`cognito_SAMLOIDCCost_*` / `maxMin`), not a
   price-data issue, and is recorded under "Adjacent divergences".

### amazonTranscribe

1. **Live price.** `Batch`, 100 standard minutes, 100 redaction minutes, 100 CLM
   minutes, `US East (Ohio)`: **0.60 USD** monthly. The panel prints
   `6,000.00 seconds x 0.0001 USD = 0.60` and nothing for the redaction or CLM
   slices.
2. **Where live gets it.** `transcribe.json`, region `US East (Ohio)`, meter
   `pVuYpkwZzoegbirqShGIC9WlSCnfzuqPDS_tDfK_tvg` (`Transcription Job per
   second` / `Transcription Job Audio to Text per second from 0 to Inf`) at
   `0.0001`. The file is doubly keyed: the same rate appears once under an opaque
   id and once under its human name (`Transcription Job Redaction Audio to Text
   per Second from 0 to 15000000`, `… from 60000000 to 300000000`, …). The
   definition mixes both forms - `redactionStreamingRate` even names the human
   key directly for its top two tiers.
   The definition's tiered tables name 52 tier values that do not resolve in
   `us-east-2` (28 distinct meters): the `tieredTranscriptionRate3/4`,
   `…_combined` and `tieredAnalyticsRate*` families. 14 of those meters are absent
   from every bucket of the file in every region; the other 14 (`2r3js8MW…`,
   `7UKaryX6…`, `4_MNZ94l…`, `b_9GkKP8…`, `onj3O_Wc…`, `BRIYhFA…`, `MkNiBm_I…`,
   `CEQsNZNP…`, `ijsvPoJC…`, `VHH1mxdG…`, `_vtNVIS8…`, `gqmDcJ6H…`,
   `3jY-AWmO…`, `wR7GVc2P…`) exist only in other regions (Call Analytics is
   priced in 10 regions, not Ohio).
   The template declares six cards with the same three titles, each pair separated
   by an `exists` guard on those meters. Live renders two of the six (one "Batch",
   one "Streaming"); the tiered-only cards and both "Call Analytics" cards fail
   their guards and never reach the DOM. The missing tiers that do sit inside a
   visible card (the `_combined` and legacy tables) are priced 0.
3. **Can we fetch it?** No. The 14 core tier meters (including the free-tier
   band `lE9QExfQ…` = "standard audio transcription4, 0 to 15000000") exist in
   none of the 343 published calculator price files - verified by scanning every
   `mappingDefinitionURL` in the catalog. The other 14 are a regional gap we
   cannot fill for `us-east-2` without borrowing another region's price.
4. **Fix.** Zero fallback in `resolveTiers`. With it this repo produces **0.60**,
   matching live. The card-`displayIf` gating we already honour mirrors live's
   card set, which is why the number lands exactly.

### awsElementalMediaTailor

1. **Live price.** Default `Channel Assembly` (730 basic + 730 standard hours):
   **328.50 USD** monthly. The live form exposes only `Channel Assembly` and the
   `Ad Transcode` note - there is **no ad-insertion input**, and the panel has no
   ad-insertion line.
2. **Where live gets it.** `elementalmediatailor.json`, region
   `US East (Ohio)`: `TLZLlaOXftL48hKL01m5I_E-IMxPHF8jd4h4s6wKG5A` (`0.10`,
   Running Channel per hour) and
   `Sy0zBEQhbTCXpU6LZs9bQOdLlRT9F5OtO2W17fs0xkA` (`0.35`, Standard). The
   definition's `adInsertionRate` tiers name the literal strings
   `Ad Insertion 0 to 5000000 per month` and `Ad Insertion over 5000000 per
   month`; the file carries only opaque keys, no such label, in any bucket.
   `backwardCompatibility` is absent on `adInsertionRate`, so `hideCardWhenMissing`
   defaults to true, and `awsElementalMediaTailor` is one of the definitions
   without `displayAutomation`, so `hideCard` runs: live drops the whole
   `Ad Insertion` card, its `numberOfViewers`/`numberOfAds` inputs included.
3. **Can we fetch it?** No. The two tier values are labels that appear in no
   published file, and the current file carries only one ad-insertion meter,
   `Ad Insertion 0 to Inf per month` at `0.0005` (`cAOp8ltV6lCmgEmeqsRqqOv0y5Qu-
   THoYhKt4t0c23no`, offer `7Z82FY6KEQ5JHTJ7`) - the current flat model, with no
   volume break. The published offer no longer has the two-tier model the
   definition still describes, so there is nothing to fetch for those keys. Note
   that live charges *no* ad insertion at all (the card is hidden), not even the
   flat 0.0005.
4. **Fix.** Two engine behaviours are needed for exact parity: zero fallback in
   `resolveTiers`, and `hideCardWhenMissing` card suppression so the ad-insertion
   card and its inputs disappear as they do in live. With the zero fallback alone
   the cost is **328.50** (matching live), but our config summary still lists
   `Average number of viewers (100), Number of ads (28 per hour)` - defaults from
   a card live hides.

### awsFirewallManager

1. **Live price.** The full form (2 protection policies, 5 accounts, 1,000 config
   items, 1,000 rule evaluations, 1 Network Firewall endpoint at 730 h and 100 GB,
   2 WACLs x 5 rules, 2 domains, 10 million DNS queries, 200 TB ELB, 200 TB EIP,
   5 security groups): **19,556.85 USD** monthly. Its Shield Advanced panel shows
   `Cloud Front Monthly Cost: 0 USD`, `Global Accelerator Monthly Cost: 0 USD`,
   `Elastic Load Balancing (ELB) Monthly Cost: 9,216 USD`, `Elastic IP Monthly
   Cost: 9,216 USD`, and no Shield subscription line.
2. **Where live gets it.** Six files, all from
   `calculator.aws/pricing/2.0/meteredUnitMaps/…`. The Shield Advanced bands that
   produce the 18,432.00 come from `shield-calc.json` region
   `US East (Ohio)`: `tierExp_1` (`Z6O1C3tW…` 0.05, `FhHN1JVS…` 0.04,
   `ldOVKz5Q…` 0.03) and `tierExp_2` (`28ik3WPm…`, `efVtaVhD…`, `82H828Po…`),
   every meter present. The 9 missing meters are the *other* two Shield tables
   plus the subscription fee:
   - `tierExp` (CloudFront, 4 bands) and `tierExp_3` (Global Accelerator, 4 bands)
     exist only as `"<id> V1"` keys in the region-less `""` bucket
     (`0.025 / 0.020 / 0.015 / 0.010`).
   - `globalMonthlyShieldAdvanced` (`1US4UFGA…`, the USD 3,000/month Shield
     Advanced fee) exists only as `"1US4UFGA… V1"` in the `Any` bucket, price
     `3000.0000000000`.
   Live's `pricingData` for a region does include the `""`/`Any` keys (merged,
   missing-only), but under the `"… V1"` spelling, so the definition's exact id
   misses and live prices 0. Its `cloudFrontUsage` and `globalAcceleratorUsage`
   inputs are gated by `displayIf exists` on those same ids, so live does not
   even render them - and the Shield subscription is added as `0`.
3. **Can we fetch it?** Only the `"<id> V1"` spelling. Using it would charge
   3,000.00 for the subscription and 0.025/0.020/0.015/0.010 per GB for CloudFront
   and Global Accelerator - numbers live does not produce. That is a `V1` nomen-
   clature difference between the definition generator and the price ETL, not a
   file, region or index we can switch.
4. **Fix.** Zero fallback in `resolveTiers` (and, for a matching config summary,
   `hideCardWhenMissing`, though here the components opt out with
   `hideCardWhenMissing: false`). With the zero fallback this repo produces
   **19,556.85**, matching live to the cent.

## The `"<id> V1"` dimension

Nine of the forty-four meters across the five services exist, but under a
suffixed key. In `shield-calc.json`:

```json
"regions": {
  "": { "FA_6qS1ypkPvBTbuHBXKbI_EEt9oWKlIJG2kT7h3y2E V1": { "price": "0.0250000000", ... } },
  "Any": { "1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI V1": { "price": "3000.0000000000", ... } },
  "US East (Ohio)": { "Z6O1C3tWtq1sW3NVHV4WbEJTPxsgKAG0yLX9v8c09Qw": { "price": "0.0500000000", ... } }
}
```

Two things are true at once: the region-less bucket is merged into every region
(so the `" V1"` keys *are* reachable as keys), and the definitions never name a
key with that suffix, so neither live nor this repo can find them. Live not
stripping the suffix is proven empirically: with ELB/EIP usage set, live charges
the Shield data transfer bands but not the 3,000.00 subscription, even though
`monthlyAdvanceFee` would be added to the total whenever `shieldTotal > 0`.

If a future wave wants those numbers, the change is in the tuple of
(definition id, published key) - not in the loader - and it must be checked
against live first, because live is the contract.

## Proof: live's zero fallback reproduces every live number

To show the fix is the zero fallback and nothing else, a scratch worktree at the
same commit (`0eb3a98`) was patched in `src/engine/pricing-engine.ts` only, so a
missing tier prices at 0 exactly as live does (mapping that never loaded its
region still fails closed, like `singlePricePoint`). The five specs below use the
same inputs driven into the live forms, all in `us-east-2`. Nothing from that
patch is part of this branch.

| Service | Live page | This repo, `main` 0eb3a98 | Same repo with live's tier fallback |
| --- | --- | --- | --- |
| `amazonCertificateManager` (20,000 API calls) | 0.50 | `MissingPriceError: -VSpze…-R994 (mapping definition "acm")` | **0.50** |
| `amazonCognito` (Lite, 200,000 MAU, ASF on) | 7,205.01 | `MissingPriceError: JsC_lulO… (mapping definition "cognito")` | **7,205.00** (see below) |
| `amazonTranscribe` (100 batch minutes) | 0.60 | `MissingPriceError: lE9QExfQ… (mapping definition "transcribe")` | **0.60** |
| `awsElementalMediaTailor` (730 + 730 channel hours) | 328.50 | `MissingPriceError: Ad Insertion 0 to 5000000 per month (mapping definition "elementalmediatailor")` | **328.50** |
| `awsFirewallManager` (full form) | 19,556.85 | `MissingPriceError: FA_6qS1yp… (mapping definition "shield-calc")` | **19,556.85** |

### Adjacent divergences found while measuring

Not price-data gaps, not caused by this wave, and not fixed here - listed so
whoever owns the engine has them:

- **Cognito federation subtotal, 1 cent.** Live prints
  `SAML or OIDC federation cost (monthly): 0.01 USD` with zero federation MAUs
  (Lite template) and totals 7,205.01; this repo computes 0.00 and totals
  7,205.00. The `cognito_SAMLOIDCCost_*` / `cognito_MinBillableSAMLOIDCMAUs`
  (`maxMin`) chain, with an empty `percentSAMLOIDC`, is the only difference.
  The Essentials template prints `0 MAUs x 0.015 USD = 0.00` for the same empty
  input, so this looks like a rounding or `maxMin` floor in the Lite chain rather
  than a missing meter.
- **Cognito's M2M inputs are required.** Live renders them empty and prices
  7,205.01; this repo refuses with
  `required input "cognito_NumberOfTokenRequests" (Number of token requests) has
  no value`. The coverage tracker already classes this row `needs-input`.
- **MediaTailor's ad-insertion card.** Live hides it (`hideCardWhenMissing`
  default); this repo renders it, takes the definition's defaults
  (`numberOfViewers: 100`, `numberOfAds: 28`) and prints them in the config
  summary. The cost is 0 either way once tiers fall back.

## Why no code change here

- The data the definitions name is genuinely published for one service only
  (ACM, case-different, price 0.00). For Cognito, Transcribe and MediaTailor it
  is not published for the region at all; for FirewallManager it is published
  only under a `" V1"` key that live itself ignores.
- `src/data/pricing.ts` already issues exactly live's requests, merges exactly
  live's non-region buckets with exactly live's precedence, and keys the region
  map exactly as live does. Nothing in the loading path differs. A loader-level
  "invent a zero record for an absent meter" would fabricate prices, un-hide
  `displayIf exists` gates live keeps hidden, and mask real gaps - the opposite
  of the guard in `singlePricePoint`.
- The remaining difference is one `throw` in `resolveTiers` and the missing
  `hideCard` rule, both in the engine, which this task excludes.

Recommended follow-up (engine owner): make `resolveTiers` mirror
`singlePricePoint` - a region that never loaded still fails closed, an absent
meter in a loaded region prices 0 - and add live's `hideCardWhenMissing`
suppression for services without `displayAutomation`. The five rows then price at
live's numbers, and the tracker can move from `missing-price` to receipt work.

## Reproduce

```sh
# live number (no publish; read the configure page)
agent-browser open "https://calculator.aws/#/addService"
# pick the service, type the usage, read "Total Monthly cost" and "Show calculations"
agent-browser network requests --filter meteredUnitMaps

# our number, before / after a change
node --experimental-strip-types bin/aws-calc-axi.js cost <spec>.yaml --full
```

The bucket probe is short enough to re-run by hand. For one service and region:

```ts
const def = await loadDefinition("awsFirewallManager");
const files = new Map();
for (const md of def.mappingDefinitions ?? [])
  files.set(md.mappingDefinitionName,
    JSON.parse(await fetchText(pricingUrl(md.mappingDefinitionURL))).regions);
// walk the template's tieredPricing/singlePricePoint components, collect the
// tiers for the region (tiers[regionCode] ?? tiers.allRegions), and for every
// meter the region map lacks, look it up in every bucket of the file and in
// every other published file, including the ``<id> V1`` form.
```

The catalog-wide probe that ruled out "it exists in some other service's file"
iterates every `mappingDefinitions[].mappingDefinitionURL` in
`manifest/en_US.json` (343 unique price files), fetches each, and greps for the
44 missing meters. Read as *keys* (the naive grep also hits `RegionlessRateCode`
values, so the bucket-aware probe above is the authoritative one): 16 meters
appear nowhere, `-VSpze…-r994` (acm) only under a case-different key,
the four Cognito meters only under GovCloud region buckets, fourteen Transcribe
meters only in other regions, and the nine Firewall Manager meters only as
`"<id> V1"`. The scratch probe scripts lived outside the repo and are not
committed.
