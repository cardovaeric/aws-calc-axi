# W25 - the hashed meters

First round: branch `cardovaeric/w25-hashed-meters`, off `main` at `d83f864` (typecheck,
327/327 tests, lint, `coverage --evaluate --offline`). Merged as `978d1d3` ("Merge the
region-fallback lookup fix"); the merge resolved a conflict in `src/data/pricing.ts` by keeping the
price-data branch's `globalPrices`/`regionBucket` shape and falling `regionBucket` through
`regionPriceMap` when `globalPrices` is absent, so a raw `PricingFile` or a fixture has the
fallback too.

Second round (this revision): branch `cardovaeric/w25-receipts`, off `978d1d3` (332/332 tests,
typecheck, lint, `coverage --evaluate --offline`). Publishes the five receipts and records two
corrections to the first round, both below: the uniform zero fallback landed while this report was
being written, so the 16-entry exemption list is obsolete, and `hideCardWhenMissing` has landed as
well. Nothing is pushed or merged.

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
4. **The five are receipted at live's figure.** The uniform zero fallback landed while this wave
   was open, so the 16-entry exemption list the first round measured is obsolete: `singlePricePoint`
   and `pricingComboV2` price an absent key at 0 and record a substitution, and `hideCardWhenMissing`
   hides the card live hides. All five now publish and render-verify at live's number:
   **224.96, 48.00, 1.80, 19,556.85, 0.60** (section 5), each with an editor recompute that agrees
   to the cent.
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

## 5. The five receipts

Every row prices and is published. The 16 `LIVE_ZERO_METERS` entries this report listed in its first
round are **obsolete**: the uniform zero fallback (`singlePricePoint` and `pricingComboV2` price an
absent key at 0 and record a substitution, per D-036 as amended) landed while this wave was open, and
`hideCardWhenMissing` landed with it. So the five need no exemption at all, and the third column
below is the number the engine produces on this branch with no fixture trickery.

| Service | Fixture | Native | Published page | Live (measured) | Receipt |
| --- | --- | --- | --- | --- | --- |
| `awsIoTSiteWise` | `examples/fallback-iot-sitewise-retrieval.yaml` | 224.96 | 224.96 | **224.96** | `receipts/fallback-iot-sitewise-retrieval.json` |
| `amazonQuickSightReadersAuthorsSpice` | `examples/fallback-quicksight-readers-authors-spice.yaml` | 48.00 | 48.00 | **48.00** | `receipts/fallback-quicksight-readers-authors-spice.json` |
| `novaLite` | `examples/fallback-nova-lite-customization.yaml` | 1.80 | 1.80 | **1.80** | `receipts/fallback-nova-lite-customization.json` |
| `awsFirewallManager` | `examples/fallback-firewall-manager-full.yaml` | 19,556.85 | 19,556.85 | **19,556.85** | `receipts/fallback-firewall-manager-full.json` |
| `amazonTranscribe` | `examples/fallback-transcribe-batch-minutes.yaml` | 0.60 | 0.60 | **0.60** | `receipts/fallback-transcribe-batch-minutes.json` |

Links, all `us-east-2`, all published 2026-11-30, all `verdict: pass` with `mismatches: []` and an
editor recompute that agrees to the cent:

| Service | Public link |
| --- | --- |
| IoT SiteWise | <https://calculator.aws/#/estimate?id=52e1aa7e9bd0bb9f1945e545d956dab582c70c1f> |
| QuickSight | <https://calculator.aws/#/estimate?id=b9a3f466779bf006103b7f82d63d12f705baebb0> |
| Nova Lite | <https://calculator.aws/#/estimate?id=3474db9f49fa6209934963277ea5fa750b9da496> |
| Firewall Manager | <https://calculator.aws/#/estimate?id=9879cfa446897e9af98696b7e9012e43b3a86a55> |
| Transcribe | <https://calculator.aws/#/estimate?id=b537d0c2b27325b80c1bb7dc6fcd6eb50f865b2b> |

What each receipt proves, and how it lines up with live's form rather than just its total:

- **IoT SiteWise 224.96** = 4.96 (ingestion, retrieval, computations, warm storage, volume) + 200.00
  (20 monitor users) + 20.00 (egress). Live's Ohio page renders the Retrieval card with no
  "Volume of data scanned" input and prints no line for it; the published page reproduces the same
  config summary, including live's `Percentage of data that can be buffered at the edge (%) (1)`
  rendering of the value 100.
- **QuickSight 48.00** = 10 readers x 3.00 + 1 annual author x 18.00. Live hides "Number of Reader
  Pros" in Ohio; the published page does too, and the two absent meters (`gTW3i2vN…`,
  `u8TevJXr…`) bill 0 with no line printed.
- **Nova Lite 1.80** = 10M input tokens x 0.06 + 5M output tokens x 0.24. Both customization cards are
  absent from the published page, exactly as live hides them in Ohio (and as live *shows* them after
  switching the same page to `US East (N. Virginia)`).
- **Firewall Manager 19,556.85** keeps the Shield data-transfer bands (9,216.00 ELB + 9,216.00
  Elastic IP) and omits the 3,000.00 Shield Advanced subscription, because its meter is published
  only as `"1US4UFGA… V1"` and live's exact lookup misses it. This is the receipt that would have
  been wrong by 3,000.00 had the `RegionlessRateCode` alias been treated as a lookup.
- **Transcribe 0.60** = 6,000 seconds x 0.0001 for the standard batch line, with no redaction and no
  CLM line, matching live's page for 100/100/100 minutes.

Ledger rows `w25-iot-sitewise-retrieval-use2`, `w25-quicksight-readers-authors-spice-use2`,
`w25-nova-lite-customization-use2`, `fallback-firewall-manager-full-use2` and
`fallback-transcribe-batch-minutes-use2` freeze these cents (`src/ledger.ts`); `npm run ledger` now
reports 57 rows with 57 passing rendered receipts. Screenshots are under `receipts/screenshots/`.

One harness defect surfaced while publishing these, and is fixed on this branch: `--screenshot`
passed the path straight to `agent-browser`, whose daemon resolves it against *its* working
directory, so the first three receipts were written without their PNGs; and `writeReceiptArtifacts`
did not await the capture, so the failure floated. `captureScreenshot` now resolves the path before
it crosses the boundary and the caller awaits it. A publish can no longer report `pass` with no
screenshot on disk. Pre-existing lint break on `978d1d3` also fixed: `tests/missing-price.test.ts`
imported `MissingPriceError` as a value.

Two adjacent facts this wave could only report, still outside its mandate:

- **`hideCardWhenMissing` (now landed).** Live drops a card whose price meters are all absent (Nova
  Lite's two customization cards, MediaTailor's Ad Insertion, IoT SiteWise's anomaly cards,
  Pinpoint's email channel). The card-visibility chain in the price-data branch now does the same,
  which is why the Nova Lite receipt carries no substitution at all (the cards are dropped whole)
  while IoT SiteWise and QuickSight carry one each (their cards stay visible for another meter, so
  the hidden price line still bills 0).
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
line in `us-east-2`; where I drove the page it is marked. Since the uniform zero fallback landed,
every one of these rows prices in this repo at live's figure with the missing line recorded as a
substitution - the verdicts below are about *why* those lines are 0, not about a refusal.

| Component / meter | What the data holds | Verdict | Evidence |
| --- | --- | --- | --- |
| `amazonQBusiness` `price_for_enterprise_index` - `Amazon Q Index-Enterprise Enterprise Index` | exact key in 2 of 30 buckets (`US East (N. Virginia)`, `US West (Oregon)`, 0.264); Ohio has 13 meters, not this one; no alias anywhere | **Live zero** (regional gap) | Live's lookup misses in Ohio; the input `Number_of_documents_(Enterprise)` is `displayIf exists` on the same meter, so live hides it |
| `amazonPinpoint` `emailMessagesPrice` - `Email Messages` | exact key in 12 of 13 buckets (0.0001); Ohio has 16 meters, not this one | **Live zero** (regional gap), and the channel is hidden | Live's Ohio page renders the "Channels" card with **no inputs at all** (driven 2026-11-30; `#/addService` offers Amazon Pinpoint in Ohio), so the email channel is gated off by the same absent meter |
| `amazonPersonalize` `content_generator_pricing` - `Batch Content Generation per Batch Recommendations` | exact key in 4 of 13 buckets (1.00); Ohio has 52 meters, not this one; nearest neighbours are `Batch Inference …` meters at 0.000067/0.000058/0.00005/0.00015 | **Live zero** (regional gap) | Live's exact lookup misses; the near neighbours belong to a different component's meter |
| `awsDeviceFarm` `DeviceSlotPrice` - `androidPayAsYouGo` | **not a meter in any bucket of any file**; it is `concatenate(DeviceOS, usageType)` output, and only `DeviceSlotMUs`'s `replace` list would rewrite it - that list covers `unlimited` and `privateDevice`, not `PayAsYouGo`. The `DevicePrice` line uses `DeviceMUs`, whose `replace` list *does* map it to `Pay as you go automated tests on Android per Minutes` (0.17, present) | **Live zero** (definition `replace` gap) | Device Farm is offered in `us-west-2` only (catalog `regions: ["us-west-2"]`; `#/addService` returns 0 services in Ohio), so the Ohio row cannot exist in live. Driven live in `us-west-2`, Android + Pay as you go, 2,000 device minutes: **340.00** (2,000 x 0.17). This repo gives 340.00 too, with `androidPayAsYouGo` recorded as one substitution - the slot line is 0 in both because its quantity is 0 |
| `amazonTechnic` (AWS MDC Rack) `racks_price_t1` - `Compute 1 Year T1` | exact key in 2 of 5 buckets, both GovCloud (156,283.00); **no Ohio bucket**, no region-less bucket | **Not offered in the region** | `#/addService` returns 0 services for "MDC" in Ohio; live's map for Ohio is `undefined`, so it has nothing to look up |
| `amazonFSxLustreBackup` `backupWarmPrice` - `Per GB-Mo Persistent Lustre Storage with Throughput Capacity` | exact key in **0 of 40 buckets**; Ohio has 96 meters and no near match; no alias | **Definition/data gap, live zero** | The name is a storage dimension, not a backup one: no published file carries it, so live bills 0 |
| `amazonS3StandardInfrequentAccess` `s3StandardInfrequentAccess_generated_3_old` - `Lifecycle Transition Requests into Standard Infrequent Access or One Zone - Infrequent Access or Intelligent Tiering per Requests` | exact key in **0 of 41 buckets**; Ohio carries the shortened `Lifecycle Transition Requests into Standard Infrequent Access per Requests` at **0.00001** | **ETL label drift, live zero** | Live's exact lookup misses the long name it composes, so live bills 0. Mapping to the shorter key would charge 0.00001 per request that live does not charge - another "looks resolvable, is not live's number" trap |

## 8. What changed

First round (`cardovaeric/w25-hashed-meters`, merged as `978d1d3`):

- `src/data/pricing.ts` - `regionPriceMap()` plus its use in `createPriceResolver`'s `lookup()` and
  `meters()` (live's region-less bucket fallback, section 4). The merge kept the price-data branch's
  `globalPrices`/`regionBucket` and made `regionBucket` fall through `regionPriceMap` when
  `globalPrices` is absent, which is what covers fixtures and raw `PricingFile`s.
- `tests/region-fallback.test.ts` - 5 cases covering the fallback, live's bucket precedence
  (including the empty-bucket truthiness), the region-wins rule, and the still-fail-closed case.
- `analysis/COVERAGE_TABLE.md`, `analysis/coverage-matrix.csv` - regenerated; the diff is exactly
  the three rows that moved.

Second round (`cardovaeric/w25-receipts`, this revision):

- `examples/fallback-iot-sitewise-retrieval.yaml`,
  `examples/fallback-quicksight-readers-authors-spice.yaml`,
  `examples/fallback-nova-lite-customization.yaml` - the three focused fixtures whose inputs are
  what live renders; the Firewall Manager and Transcribe fixtures already existed and only needed
  their stale "still fails closed" comments corrected.
- `receipts/fallback-{iot-sitewise-retrieval,quicksight-readers-authors-spice,nova-lite-customization,
  firewall-manager-full,transcribe-batch-minutes}.json` plus their PNGs under `receipts/screenshots/`.
- `src/ledger.ts` - the five rows from section 5; `COVERAGE.md`, `analysis/COVERAGE_TABLE.md`,
  `analysis/coverage-matrix.csv`, `analysis/RECEIPT_QUEUE.md` regenerated (`npm run ledger`,
  `npm run coverage -- --evaluate --offline`). P2 falls from 123 to 106.
- `src/verify.ts`, `src/commands/publish.ts` - the screenshot path/capture fix from section 5.
- `tests/missing-price.test.ts` - pre-existing lint break on `978d1d3` (a value import of a
  type-only `MissingPriceError`).

## 9. What did not change, and why

- **`pricing-engine.ts`, `live-zero-meters.ts`** - untouched. The uniform fallback makes the
  exemption list unnecessary for these five; no entry was added.
- **The `RegionlessRateCode` inversion, the `" V1"` suffix strip and the S3-IA shorter label** -
  deliberately not implemented. Each would price a number live does not charge (3,000.00, 3,000.00
  and 0.00001 per request respectively), and the Firewall Manager receipt is the proof: live omits
  the 3,000.00 line.
- **`pricingComboV2` bound to a dropdown option id** (`auto`, `androidPayAsYouGo`) - prices 0 through
  the uniform fallback, which is live's behaviour; no special rule was added.

Recommended follow-ups, in order of value:

1. Decide the rule for a `pricingComboV2` whose refer is a `dropdown` option id (`auto`,
   `androidPayAsYouGo`): both are structurally impossible meters, both bill 0 today, and a
   substitution label would make the receipt say why.
2. Report the `replace` gap in `awsDeviceFarm`'s `DeviceSlotMUs` (no `PayAsYouGo` entries) upstream
   of the definition, and fix the `apigateway`/`iotsitewise` mismatch in IoT SiteWise's Retrieval
   card gate - both are AWS definition defects, neither is ours to patch.
3. The five rows that gained a region-less map but still miss their own meters
   (`amazonElasticTranscoder`, `amazonWorkdocs`, `amazonBraket`, `amazonLookoutForEquipment`,
   `awsIoTThingsGraph`) now price through substitutions; they need fixtures to turn `missing-price`
   into receipts.

## 10. Named blockers that were something else

The framing this wave was dispatched with - "the engine composes a meter expression live resolves
some other way" - was the sixth time in this project that a named blocker turned out to be a
different mechanism. The list, with the source that settled each:

| Service | Was named as | Actually was | Source |
| --- | --- | --- | --- |
| `amazonCertificateManager` | price-data gap: tiered meters not published | the free-tier meter is published case-different (`…-r994`) and live prices the tier 0 | W20, `receipts/fallback-acm-api-calls.json` |
| `amazonCognito` | price-data gap: limited-use tier meters missing | the four meters exist only under GovCloud region keys; live zeroes them in commercial regions | W20, `receipts/fallback-cognito-lite-mau.json` |
| `awsElementalMediaTailor` | price-data gap: ad-insertion tiers missing | the tier values are human labels no file carries, and live hides the card | W20, `receipts/fallback-mediatailor-channel-hours-use2.json` |
| `awsFirewallManager` | price-data gap: nine meters missing | they exist only as `"<id> V1"` keys live itself ignores | W20, `receipts/fallback-firewall-manager-full.json` |
| `amazonTranscribe` | price-data gap: 14 tier meters missing | they exist in no published file and live bills 0 for them | W20, `receipts/fallback-transcribe-batch-minutes.json` |
| `amazonIVS` | `missing-price`: the region's price map lacks every meter | the file keys no `US East (Ohio)` bucket at all; live falls back to the region-less one and the loader did not | this wave, `analysis/W25_HASHED_METERS.md` section 4 |

The IVS class also covered `awsBudgets` and `awsCodeCommit` (8 mappings, 3 tracker rows). The
pattern in all six: the tracker named a *data* blocker, the evidence named a *mechanism*, and the
mechanism was in the bundle or our own loader every time. The five opaque ids in this wave are the
counter-example that makes the list worth keeping: there the named blocker was wrong in the other
direction - there was no mechanism to find, because live really does bill those meters at 0.

## 11. The WSPC dedicated-host grouping rule

**No, there is no path to it from the bundle - and yes, the grouping is server-side only.** The
bundle carries the transport and a reshaping step, nothing that decides the layout:
`UnallocatedVirtualCores` and `DedicatedHostInstanceFamily` are only ever *read* (5 occurrences of
the former, 0 assignments) and appear nowhere else; there is no bin-packing routine of any name
(`binpack`, `knapsack`, `firstfit`, `pack(`: zero hits). What *is* in the bundle is
`new WSPCDedicatedHost({accessKeyId:"key", secretAccessKey:"creds"})` at 748190 pointed at the
public CloudFront endpoints (747360; production `d3pv0p0lgn4sbz…` / `d1cec4jo95y6k9…`, default
`d1jsol0ugtvlyg…` / `d2xkhmkdbp06as…`), the job's five calls (`createDedicatedHostRecommendations`,
`batchAssociateServer`, `startDedicatedHostRecommendations`, `describeDedicatedHostRecommendations`,
`listDedicatedHostJobRecommendations`), and the reshaping at 745490 that turns each returned
`DedicatedHostRecommendationSummaryList` row into a review-table item plus `hostToServersMapping` and
`hostToLicensesMapping` (used vCPU is a sum of the caller's own machine specs). The rule itself -
which servers share a host, the host family, the licence counts, the unused cores - arrives in the
response. So the only route to its output is calling that job API (a live probe, which is what the
other worker is doing); there is no local derivation to port, and `analysis/FINDINGS.md` section 21
reaches the same conclusion from the same offsets.
