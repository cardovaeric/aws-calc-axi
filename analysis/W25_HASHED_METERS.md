# W25 - the hashed meters

Branch `cardovaeric/w25-hashed-meters`, off `main` at `d83f864`. Checks run on the branch:
`npm run typecheck`, `npm test` (327/327), `npm run lint`,
`npm run coverage -- --evaluate --offline`. Nothing is pushed or merged.

Starting point: `refused-meters.json` lists 17 component/meter pairs that fail closed because the
meter is missing from the region's price map. Five of them name a 42-character opaque id, and the
brief's hypothesis was that live resolves those ids through a lookup this repo skips - a
hash-to-label table, a separate dimension file, or a composed `<id>-<something>` key.

## Bottom line

1. **The hypothesis is false for all five.** There is no hash-to-label table, no dimension file and
   no composed key that live resolves. Each id is a **literal key in the service's own price
   file**, and live's only price lookup is an exact string match against the region's map
   (`analysis/bundle.js` offset 497900, quoted in section 3). Where the region's map lacks the id,
   live bills **0** and hides the card or input that needs it. These five are live zeros of the
   W20/W21 class, not a resolution path this repo skips.
2. **The hash-to-label relation that does exist in the data is not a lookup live performs.** Every
   label row carries `RegionlessRateCode` = the id of the sibling opaque row, and both rows carry
   the same `rateCode`: the two spellings are aliases of one rate. The bundle contains **zero**
   occurrences of `RegionlessRateCode`, so the front end never reads it. Inverting it would bill
   AWS Firewall Manager's 3,000.00 Shield subscription that live does not charge - a concrete
   3,000.00 divergence from the contract.
3. **What this wave did find and fix is a real skipped lookup - of a different kind.** Live's region
   map is `regions[regionName] || firstPresent(region-less bucket)`
   (`analysis/bundle.js` offset 895664 with `Object(c.b)` at 1492123). `mergeNonRegionPrices()`
   only folds region-less keys into regions the file already keys, so a file that keys **no**
   bucket for the region left `meters()` `undefined` and every meter failed closed as a "region the
   map never loaded". Eight mappings are in that shape in `us-east-2`, including `amazonIVS` (200
   meters; its prices are keyed by IVS billing region, not by AWS region), `awsBudgets` and
   `awsCodeCommit`. Implemented, tested, and measured against live: AWS Budgets **30.05** (live
   30.00 + 0.05) and Amazon IVS **2.00** (live 2.00), both refused on `main`. Three tracker rows
   move from `missing-price` to `ok` in both evaluated regions.
4. **Before/after for the five.** All five refuse on `main` and still refuse on this branch, because
   the remaining blocker is the receipt-gated exemption list, not the loader. With the 16 absent
   meters exempted in a scratch worktree (nothing from it is on this branch) all five price at
   live's figure exactly: 224.96, 48.00, 1.80, 19,556.85, 0.60. Each row needs one published
   receipt; the day's publish budget is already over its cap (57 used, 25 allowed).
5. **`auto`** (DRS) is not a placeholder live substitutes. It is a **dropdown option id** that a
   `pricingComboV2` composes into a meter name; live looks it up, misses, and bills 0, while the
   storage cost comes from four sibling `singlePricePoint` lines keyed on human names. Live
   substitutes nothing.
6. **Plain-name misses.** All seven are live zeros too: four are regional (three meters published
   only in other regions - Q Business, Pinpoint, Personalize - and one service not offered in the
   region at all, AWS MDC Rack), one is a definition `replace` gap (Device Farm's slot line),
   one is ETL label drift (S3-IA lifecycle transitions) and one is published in no file at all
   (FSx Lustre backup). None is a meter we can fetch for the region and none hides a live figure we
   cannot reach.

## 1. Where each id comes from

Definitions are `https://d1qsjq9pzbk1k6.cloudfront.net/data/<serviceCode>/en_US.json`; offsets are
the byte position of the id inside that file's body, for the cached copy of 2026-11-30.

| Service | Mapping | Template / card | Component | SubType | Field | Id at |
| --- | --- | --- | --- | --- | --- | --- |
| `awsIoTSiteWise` | `iotsitewise` | `template_0` / Retrieval Inputs | `price_for_datascanned` | `singlePricePoint` | `meteredUnit.allRegions` | 19434 |
| | | | `volumeofdatascanned_query` | `frequency` input | `displayIf.exists.meteredUnit` | 18520 |
| | | | card `displayIf.or[1]` | card gate | `exists` (mapping `apigateway`!) | 16811 |
| `amazonQuickSightReadersAuthorsSpice` | `quicksight` | `userPricing` / Reader Pricing | `proReaderSession` | `singlePricePoint` | `meteredUnit.allRegions` | 3305 |
| | | | `numberOfReaderPros` | `numericInput` | `displayIf.exists.meteredUnit` | 2102 |
| | | | card `displayIf.or[1]` | card gate | `exists` | 1446 |
| `novaLite` | `bedrock` | `template_bedrock` / Model Customization (Fine-tuning and continued pre-training) | `inputprice_training` | `singlePricePoint` | `meteredUnit.allRegions` | 5822 |
| `awsFirewallManager` | `shield-calc` | `template_firewallmanager` / Firewall Manager Setting | `globalMonthlyShieldAdvanced` | `singlePricePoint` | `meteredUnit.allRegions` | 21128 |
| `amazonTranscribe` | `transcribe` | `template` / Batch | `clmRate_singlePricePoint` | `singlePricePoint` | `meteredUnit.allRegions` | 27733 |
| | | | `numberOfClmMinutes` | `frequency` input | `displayIf.or[0].exists` | 15047 |

Two definition details worth recording, both live-visible:

- IoT SiteWise's Retrieval card gate is `or[exists iotsitewise G_PLTQ…, exists **apigateway**
  D1R2tngj…]`: the second branch names an `iotsitewise` id against the `apigateway` mapping, so it
  can never be true. The card still renders because the first branch's meter is in Ohio, and the
  "Volume of data scanned" input inside it does not (see section 3).
- Transcribe's component sets `backwardCompability.hideCardWhenMissing: false` (sic, misspelled;
  the engine reads `backwardCompatibility`), so live keeps the CLM price line visible and bills it 0.

## 2. What the price data holds

Whole-catalog scan: every `mappingDefinitions[].mappingDefinitionURL` in the live catalog (343
unique files, 621 cached plus 46 fetched for this wave), every region bucket, every key, plus every
other cached artifact (definitions, `manifest/en_US.json`, `FrontEndUI/prod-us-east-1.json`,
`locations.json`, the strings table). Result: each id appears **only** in its own service's price
file and its own definition - or, for Transcribe, only in its definition.

| Id | Price file | Exact key | Same-bucket alias | `<id> V1` form | Where it is published | Value at `US East (N. Virginia)` |
| --- | --- | --- | --- | --- | --- | --- |
| `D1R2tngj…EjKo` (IoT SiteWise) | `iotsitewise.json` | yes | `IoT SiteWise DataScanned per GB` | no | 10 of 12 buckets; **not** Ohio (14 meters) nor Canada (Central) | 0.2000000000 |
| `gTW3i2vN…xJb2Y` (QuickSight) | `quicksight.json` | yes | `Enterprise Monthly Reader Pro subscriptions per User` | no | 10 of 27 buckets; **not** Ohio (118 meters after the region-less merge) | 20.0000000000 |
| `9LStqi_T…tjC2o` (Nova Lite) | `bedrock.json` | yes | none (Bedrock keys ids only) | no | **one** of 36 buckets, US East (N. Virginia); **not** Ohio (920 meters) | 0.0020000000 |
| `1US4UFGA…CbjNI` (Firewall Manager) | `shield-calc.json` | **no, nowhere** | `Global Monthly Shield Advanced` (in every bucket, via the `Any` merge) | yes, in 34 of 35 buckets including Ohio | region-less `Any` bucket, and merged into every region under both the label and `"… V1"` | 3000.0000000000 (label and `V1`, never the bare id) |
| `XC42fGFb…KO5OoA` (Transcribe) | `transcribe.json` | no | none | no | **no bucket of no file** | - |

The nearest thing to a hash-to-label table is inside these files, and it points the wrong way:

```json
"US East (N. Virginia)": {
  "gTW3i2vNM59sbhcRULanvk27gYbnU-Y2B56O9WxJb2Y": {
    "rateCode": "YVR4TMSPWDQHPZH8.JRTCKXETXF.6YS6EN2CT7", "price": "20.0000000000",
    "RegionlessRateCode": "gTW3i2vNM59sbhcRULanvk27gYbnU-Y2B56O9WxJb2Y" },
  "Enterprise Monthly Reader Pro subscriptions per User": {
    "rateCode": "YVR4TMSPWDQHPZH8.JRTCKXETXF.6YS6EN2CT7", "price": "20.0000000000",
    "RegionlessRateCode": "gTW3i2vNM59sbhcRULanvk27gYbnU-Y2B56O9WxJb2Y" }
}
```

Both rows are one rate (identical `rateCode`). The label row names the id in `RegionlessRateCode`, so
the relation is **label -> id**, and it only exists where the ETL emitted both spellings - which is
exactly the set of regions that already carry the id. It cannot help in Ohio, where neither spelling
is present.

Why it is not a live lookup:

- `grep -c RegionlessRateCode analysis/bundle.js` = **0**. The front end never reads the field.
  (Bundle sha256 `adbd5f41de…0ada9c`, the same file W20 cites.)
- All five files carry `"sets": {}` and no `mappingDefinitionVersion`, so the only other
  data-plane mechanism (`sets` dimension splits and the PLC_2.0 selector trees) is out of play.
- The catalog scan above rules out "the id is the key in a file we do not load".
- The QuickSight id failing in two bundles is two rows of one sub-service
  (`examples/prep-a-11.yaml`, `examples/prep-c-25-quicksight.yaml`), not a shared resolution path.

## 3. What live does with them

The loader, `analysis/bundle.js` offset 895664:

```js
if (t && t.regions) { const {regionalPrices: e, nonRegionalPrices: r} = Object(c.a)(t.regions);
                       t.regions = e; t.nonRegions = r }
...
const e = Object(l.g)() ? Object(c.b)(t.nonRegions) : null,
      i = { pricingData: t.regions[d] || (o ? Object(c.b)(t.nonRegions) : null) || e };
```

and the split, offset 1492123, with `c.b` = "first present bucket among
`Any, any, "", all, All, All regions`".

The lookup, offset 497900:

```js
o = meteredUnit[i] ? meteredUnit[i] : meteredUnit.originalId ? … : meteredUnit.allRegions,
n = a[o] ? a[o] : 0,
!n && (…)      // -> {value: 0}
```

Exact key, no normalisation, no alias pass, no second table. `singlePricePoint`'s 0 fallback is the
whole story for all five, and `tieredPricing` (offset 2823503) and `hideCardWhenMissing`
(offset 423860, per W20) decide whether the line and its card are drawn at all.

Live runs, `US East (Ohio)` unless stated (agent-browser, `#/addService/<code>`, read from the
configure page and the estimate summary):

| Service | Live form in Ohio | Live monthly |
| --- | --- | --- |
| AWS IoT SiteWise | Retrieval card renders, **no "Volume of data scanned" input**; Monitor and Egress do render | **4.96** (ingestion/retrieval/computations/warm/volume) + **220.00** (20 monitor users, 20 egress) = **224.96** |
| Amazon QuickSight Readers, Authors, SPICE | "Reader Pricing" renders **only "Number of Readers"**, no "Number of Reader Pros" | **48.00** (10 readers x 3.00 + 1 annual author x 18.00) |
| Nova Lite | On-Demand and Provisioned Throughput only; **Model Customization and Customization - Storage are absent** | **1.80** (10M input tokens x 0.06 + 5M output x 0.24) |
| AWS Firewall Manager (W20 full form) | Shield Advanced panel prints `Cloud Front Monthly Cost: 0 USD`, `Global Accelerator Monthly Cost: 0 USD`, `Shield Advance pricing (monthly): 18,432.00 USD` - **no 3,000.00 subscription line** | **19,556.85** |
| Amazon Transcribe (100/100/100 batch minutes) | Batch card renders all three inputs; only the standard rate prints | **0.60** |

The Nova Lite case is the cleanest proof that the gate is the meter and not a missing lookup:
switching the *same page* from `US East (Ohio)` to `US East (N. Virginia)` makes
"Model Customization (Fine-tuning and continued pre-training)" and "Customization - Storage"
appear. Both cards have no `displayIf` in the definition, so their absence in Ohio is
`hideCardWhenMissing` firing on `inputprice_training` (`9LStqi…`) and `inputprice_storage`
(`o3i1b3tY…`), and live bills neither.

The Firewall Manager case is the trap in the hypothesis. `Global Monthly Shield Advanced`
(3,000.00, `RegionlessRateCode` = `1US4UFGA…`) **is** in Ohio's map after the region-less merge, and
so is `"1US4UFGA… V1"`. Live uses neither, because the definition names the bare id and live's
lookup is exact. Adopting the alias or stripping the suffix would add 3,000.00 that live does not
charge.

## 4. The lookup this repo really did skip: the region-less bucket fallback

`mergeNonRegionPrices()` folds the region-less keys into regions the file already keys
(`{...shared, ...region}`), which is live's `regionalPrices`. It creates nothing for a region the
file does not key, so for those the resolver returned `undefined`, and both `singlePricePoint` and
`resolveTiers` treat that as "the map never loaded the region" and fail closed.

Live does not: its `pricingData` falls back to the region-less bucket. Measured:

| Service (`us-east-2`) | Price file | Buckets | `main` | Branch | Live |
| --- | --- | --- | --- | --- | --- |
| AWS Budgets (10 action-enabled budgets, 5 reports) | `budgets.json` | only `Any` (8 meters) | `MissingPriceError: Budget Actions Inf per day` | **30.05** | 30.00 + 0.05 = **30.05** |
| Amazon IVS (10 basic input hours, North America) | `ivs.json` | only `""` (293 meters) | `MissingPriceError: z49djwMWl0D…` | **2.00** | **2.00** |
| AWS CodeCommit | `codecommit.json` | only `Any` (4 meters) | `MissingPriceError` | 2 meters priced | not driven (tracker row moves) |

Implementation: `regionPriceMap(file, regionName)` in `src/data/pricing.ts` - `regions[regionName]`
when present, else the first present bucket among the same six keys in the same order, else
`undefined` (a genuine data gap, which keeps failing closed: `awsDeviceFarm` keys only
`US West (Oregon)` and has no region-less bucket, so live has no map for Ohio either). The resolver's
`lookup()` and `meters()` both go through it, so the engine's "region never loaded" branch now only
fires when live would have no map too.

Tests: `tests/region-fallback.test.ts` (5 cases) - the fallback, live's precedence including the
empty-bucket subtlety (an empty object is truthy, so an empty `Any` shadows a later `""`), the
region's own bucket still winning, and the no-region-less-bucket case still failing closed. The
suite fails without the loader change (`regionPriceMap` unresolved) and the two CLI runs above go
from `MissingPriceError` to live's number.

Tracker movement (`npm run coverage -- --evaluate --offline`): 3 rows, `amazonIVS`, `awsBudgets`,
`awsCodeCommit`, `missing-price` -> `ok` in both `us-east-1` and `us-east-2` (`analysis/COVERAGE_TABLE.md`,
`analysis/coverage-matrix.csv`). Five other mappings gain a map but still miss their own meters
(`amazonElasticTranscoder` 6 free-tier meters, `amazonWorkdocs` 6 opaque ids, `amazonBraket`,
`amazonLookoutForEquipment`, `awsIoTThingsGraph`): for those the region-less bucket is a *free-tier*
or partial map, the definition's meters are absent, live bills 0 there, and the row correctly stays
`missing-price` behind the receipt rule.

## 5. Before and after for the five

`main` and this branch (unchanged - see section 7 for why):

| Service | `main` | Live |
| --- | --- | --- |
| `awsIoTSiteWise` | `MissingPriceError: D1R2tngj…EjKo` (`price_for_datascanned`) | 224.96 |
| `amazonQuickSightReadersAuthorsSpice` | `MissingPriceError: gTW3i2vN…xJb2Y` (`proReaderSession`) | 48.00 |
| `novaLite` | `MissingPriceError: 9LStqi_T…tjC2o` (`inputprice_training`) | 1.80 |
| `awsFirewallManager` | `MissingPriceError: 1US4UFGA…CbjNI` (`globalMonthlyShieldAdvanced`) | 19,556.85 |
| `amazonTranscribe` | `MissingPriceError: XC42fGFb…KO5OoA` (`clmRate_singlePricePoint`) | 0.60 |

Each row is one meter short of live's number, and the axe falls on the *first* absent
`singlePricePoint` line, so the rows need more than one entry. A scratch worktree at `d83f864` with
`LIVE_ZERO_METERS` extended by every absent meter these five reach prices them at live's figure
exactly (nothing from that worktree is on this branch):

| Service | Fixture | Entries needed | Result | Live |
| --- | --- | --- | --- | --- |
| `awsIoTSiteWise` | `prep-a-09` inputs | 4: `D1R2tngj…`, `8FlcjyuV…` (anomaly training), `QC_KDIetH…` (anomaly low), `M1HYP9xx…` (anomaly high) | **224.96** | **224.96** |
| `amazonQuickSightReadersAuthorsSpice` | 10 readers, 1 author, 10 GB SPICE | 2: `gTW3i2vN…`, `u8TevJXr…` (`priceAuthorPro`) | **48.00** | **48.00** |
| `novaLite` | 10M input, 5M output | 5: `9LStqi_T…`, `o3i1b3tY…` (storage), `b164z2P2…`/`NW3x2i1Z…`/`n0mzlLc9…` (provisioned) | **1.80** | **1.80** |
| `awsFirewallManager` | `examples/fallback-firewall-manager-full.yaml` | 1: `1US4UFGA…` (tiers already fall back) | **19,556.85** | **19,556.85** |
| `amazonTranscribe` | `examples/fallback-transcribe-batch-minutes.yaml` | 4: `XC42fGFb…`, `sAYSKMx7…` (redaction), `Streaming TranscribeStreamingClm Transcribe Custom Language Model per seconds from 0 to Inf`, `4mv1-szv1…` | **0.60** | **0.60** |

Sixteen entries, five receipts. `LIVE_ZERO_METERS` is receipt-gated by design (D-036: "no receipt, no
exemption"), `receipts/` is outside this task's edit mandate, and the publish budget is spent
(`publish.usedToday: 57`, `dailyLimit: 25`). So the code change that would move these five belongs
to the wave that can publish five links, and the numbers above are what it buys. This is the same
shape W20 left them in, with the mechanism now settled and the exact entry list measured.

Two adjacent defects the five expose, both outside this task's mandate (`pricing-engine.ts`):

- **`hideCardWhenMissing` is not implemented.** Live drops a card whose `tieredPricing`/price meters
  are all absent (Nova Lite's two customization cards, MediaTailor's Ad Insertion, IoT SiteWise's
  anomaly cards, Pinpoint's email channel). This repo renders them and takes their defaults, which
  is how `prep-a-09` carries `anomaly_*` and assistant inputs live never shows. Cost-neutral here
  (those meters are absent, so the cards' lines bill 0 either way), but the config summary diverges.
- **IoT SiteWise's Retrieval card gate names an `apigateway` mapping with an `iotsitewise` id**
  (definition byte 16811), which is dead as written. Live survives on the `or`'s first branch.

## 6. `auto` in `awsDrsRecoveryReplication`

`auto` is a **dropdown option id**, not a placeholder live substitutes.

```json
{"type":"input","subType":"dropdown","id":"ebsVolumeType","defaultDropDownItem":"auto","options":[
  {"label":"Auto volume type selection","id":"auto"},
  {"label":"Faster, general purpose SSD (gp3)","id":"Storage General Purpose gp3 GB Mo"},
  {"label":"Faster, general purpose SSD (gp2)","id":"Storage General Purpose GB Mo"},
  {"label":"Lower cost, throughput optimized HDD (st1)","id":"Storage Throughput Optimized HDD GB Mo"}]},
{"type":"pricing","subType":"pricingComboV2","id":"ebsVolumeTypePricing",
 "mappingDefinitionName":"ebs-calculator","refers":[{"variableId":"ebsVolumeType"}]}
```

`pricingComboV2` composes the referenced component's *selected id* into a meter name and looks it up
in the same map (`a[o] ? a[o] : 0`), so the default composes `auto`, misses, and bills 0. Live
substitutes nothing - `auto` is simply never a meter key (`auto` appears in no bucket of
`ec2/USD/current/ebs-calculator.json`).

The cost of the `auto` branch does not come from that line. The same card carries four
`singlePricePoint` components keyed on human names - `Storage General Purpose gp3 GB Mo`,
`Storage Cold HDD GB Mo`, `Storage Magnetic GB Mo`, `Storage Snapshot Amazon S3 GB Mo`, all present
in Ohio - and eighteen `basicMaths` components (`totalAutoAvgGP3Cost25` … `totalAutoMinCost`) that
weight storage over 125 GB by volume type (12.5% sc1, and so on). So the missing `auto` line is a
live zero on a UI option id, and the fix is an exemption (or a rule that a `pricingComboV2` bound to
a dropdown may compose a non-meter option id), not a substitution we are missing.

## 7. The seven plain-name misses

Whole-catalog evidence per row. "Live's figure" is what the bundle's exact lookup produces for that
line in `us-east-2`; where I drove the page it is marked.

| Component / meter | What the data holds | Verdict | Evidence |
| --- | --- | --- | --- |
| `amazonQBusiness` `price_for_enterprise_index` - `Amazon Q Index-Enterprise Enterprise Index` | exact key in 2 of 30 buckets (`US East (N. Virginia)`, `US West (Oregon)`, 0.264); Ohio has 13 meters, not this one; no alias anywhere | **Live zero** (regional gap) | Live's lookup misses in Ohio; the input `Number_of_documents_(Enterprise)` is `displayIf exists` on the same meter, so live hides it |
| `amazonPinpoint` `emailMessagesPrice` - `Email Messages` | exact key in 12 of 13 buckets (0.0001); Ohio has 16 meters, not this one | **Live zero** (regional gap), and the channel is hidden | Live's Ohio page renders the "Channels" card with **no inputs at all** (driven 2026-11-30; `#/addService` offers Amazon Pinpoint in Ohio), so the email channel is gated off by the same absent meter |
| `amazonPersonalize` `content_generator_pricing` - `Batch Content Generation per Batch Recommendations` | exact key in 4 of 13 buckets (1.00); Ohio has 52 meters, not this one; nearest neighbours are `Batch Inference …` meters at 0.000067/0.000058/0.00005/0.00015 | **Live zero** (regional gap) | Live's exact lookup misses; the near neighbours belong to a different component's meter |
| `awsDeviceFarm` `DeviceSlotPrice` - `androidPayAsYouGo` | **not a meter in any bucket of any file**; it is `concatenate(DeviceOS, usageType)` output, and only `DeviceSlotMUs`'s `replace` list would rewrite it - that list covers `unlimited` and `privateDevice`, not `PayAsYouGo`. The `DevicePrice` line uses `DeviceMUs`, whose `replace` list *does* map it to `Pay as you go automated tests on Android per Minutes` (0.17, present) | **Live zero** (definition `replace` gap) | Device Farm is offered in `us-west-2` only (catalog `regions: ["us-west-2"]`; `#/addService` returns 0 services in Ohio), so the Ohio row cannot exist in live. Driven live in `us-west-2`, Android + Pay as you go, 2,000 device minutes: **340.00** (2,000 x 0.17). With the scratch exemption for `androidPayAsYouGo` this repo gives 340.00 too - the slot line is 0 in both because its quantity is 0 |
| `amazonTechnic` (AWS MDC Rack) `racks_price_t1` - `Compute 1 Year T1` | exact key in 2 of 5 buckets, both GovCloud (156,283.00); **no Ohio bucket**, no region-less bucket | **Not offered in the region** | `#/addService` returns 0 services for "MDC" in Ohio; live's map for Ohio is `undefined`, so it has nothing to look up |
| `amazonFSxLustreBackup` `backupWarmPrice` - `Per GB-Mo Persistent Lustre Storage with Throughput Capacity` | exact key in **0 of 40 buckets**; Ohio has 96 meters and no near match; no alias | **Definition/data gap, live zero** | The name is a storage dimension, not a backup one: no published file carries it, so live bills 0 |
| `amazonS3StandardInfrequentAccess` `s3StandardInfrequentAccess_generated_3_old` - `Lifecycle Transition Requests into Standard Infrequent Access or One Zone - Infrequent Access or Intelligent Tiering per Requests` | exact key in **0 of 41 buckets**; Ohio carries the shortened `Lifecycle Transition Requests into Standard Infrequent Access per Requests` at **0.00001** | **ETL label drift, live zero** | Live's exact lookup misses the long name it composes, so live bills 0. Mapping to the shorter key would charge 0.00001 per request that live does not charge - another "looks resolvable, is not live's number" trap |

## 8. What changed on this branch

- `src/data/pricing.ts` - `regionPriceMap()` plus its use in `createPriceResolver`'s `lookup()` and
  `meters()` (live's region-less bucket fallback, section 4).
- `tests/region-fallback.test.ts` - 5 cases covering the fallback, live's bucket precedence
  (including the empty-bucket truthiness), the region-wins rule, and the still-fail-closed case.
- `analysis/COVERAGE_TABLE.md`, `analysis/coverage-matrix.csv` - regenerated by
  `npm run coverage -- --evaluate --offline`; the diff is exactly the three rows above.
- `analysis/W25_HASHED_METERS.md` - this report.

## 9. What did not change, and why

- **`pricing-engine.ts`, `live-zero-meters.ts`** - untouched. The five need receipt-gated entries;
  no receipt can be produced inside this task (see section 5). The measured entry list and the
  after-numbers are in section 5 so the receipt wave can apply them verbatim.
- **`receipts/`, `examples/`, `scripts/coverage.ts`, `src/ledger.ts`** - untouched, per the brief.
  Scratch specs and probes lived in `/tmp` and are not committed; the scratch worktree is removed.
- **The `RegionlessRateCode` inversion, the `" V1"` suffix strip and the S3-IA shorter label** -
  deliberately not implemented. Each would price a number live does not charge (3,000.00, 3,000.00
  and 0.00001 per request respectively).

Recommended follow-ups, in order of value:

1. Five receipts (`fallback-iot-sitewise`, QuickSight, Nova Lite, Firewall Manager, Transcribe) and
   the 16 entries from section 5, once the publish budget allows. That closes the five rows.
2. `hideCardWhenMissing` in the engine, so the config summary matches live's card set (Nova Lite,
   MediaTailor, IoT SiteWise, Pinpoint).
3. Decide the rule for a `pricingComboV2` whose refer is a `dropdown` option id (`auto`,
   `androidPayAsYouGo`): both are structurally impossible meters, and both are live zeros.
4. Report the `replace` gap in `awsDeviceFarm`'s `DeviceSlotMUs` (no `PayAsYouGo` entries) upstream
   of the definition, and fix the `apigateway`/`iotsitewise` mismatch in IoT SiteWise's Retrieval
   card gate - both are AWS definition defects, neither is ours to patch.
