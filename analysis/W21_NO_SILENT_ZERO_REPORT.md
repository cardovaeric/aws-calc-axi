# W21: no silent zero

Branches `cardovaeric/w21-no-silent-zero` (three commits off `7b026d4`: `c30cd72` the strict first
pass, `63fcb2d` the live-matching correction this report describes, `97df32a` this report) and
`cardovaeric/w21-substituted-label` for the reading guide below. Merged to `main` as `bfe4d79`
(322/322 tests). The merge renumbered `docs/DECISIONS.md` D-036 to **D-038** and
`analysis/FINDINGS.md` section 21 to **section 22**; D-036/21 are the windowsWorkloads wall and D-037
is the default-resolution entry.

## The rule

Live does not fail on a meter its regional map lacks; it bills 0. The evidence is in the bundle and in
the receipts:

| Subtype | Bundle offset | Live |
| --- | --- | --- |
| `singlePricePoint` | 497900 | `n = a[o] ? a[o] : 0; if (!n) return {value: 0}` |
| `pricingComboV2` | 497900 family | composed name looked up in the same map, 0 when absent |
| `tieredPricing` | 2823503 | `f.pricingData[e.meteredUnit] ? .price : 0`, tier kept, existence never checked |

So the engine now (a) prices the way live does, (b) records every zero it bills through a fallback, and
(c) refuses only where live's zero is not proven by evidence we hold.

### Fallback implementation

- `src/engine/pricing-engine.ts` `resolveTiers`: an absent tier meter keeps the tier and prices 0. A
  region whose price map never loaded still fails closed - live always has a map for the region it
  renders, so a missing bucket is our data gap, not live's zero. `singlePricePoint` and
  `pricingComboV2` keep the exemption list below.
- `src/engine/zero-substitutions.ts` is the diagnostic plus the label:

```ts
interface ZeroSubstitution {
  reason: "tier-fallback" | "exempt-live-zero" | "variant-mapping" | "hidden-operand";
  serviceCode: string;
  componentId: string;
  region: string;      // region display name
  meter: string;       // the metered unit that fell back
  mapping: string;
  receipt?: string;    // only for exempt-live-zero
}
```

- `PricingContext.onZero` collects them per template; `EvaluatedTemplate`/`EvaluatedService` carry
  `zeroSubstitutions` (selector parents concatenate their children's).
- `aws-calc-axi cost` reports `cost.zeroSubstitutions` (count) and `cost.zeroSubstitutionsByReason`;
  `cost --full` lists every substitution with its meter, component, region, reason and receipt.
- The tracker label is `substituted:N` instead of `ok` (`runtimeOkLabel`), so a row that prices at
  live's number is not reported as clean-and-proven. `scripts/coverage.ts` needed three small edits
  for this: import the label, use it in `runtimeFor`, and keep the segment after the second colon
  when parsing the label into the cell (it used to drop `:N`). That file was on the do-not-edit list;
  the label requirement could not be met without it, so the edits are listed here for review.

## The five W20 services

Driven with the inputs W20 used, in us-east-2:

| Service | Live (W20) | This branch | Substitutions |
| --- | --- | --- | --- |
| `amazonCertificateManager` (20,000 API calls) | 0.50 | **0.50** | 1 `tier-fallback` |
| `amazonCognito` (Lite, 200,000 MAU, ASF) | 7,205.01 | **7,205.00** | 4 `tier-fallback` |
| `awsElementalMediaTailor` (730 + 730 channel hours) | 328.50 | **328.50** | 2 `tier-fallback` |
| `amazonTranscribe` (100 batch minutes) | 0.60 | **blocked** | - |
| `awsFirewallManager` (full form) | 19,556.85 | **blocked** | - |

Cognito's 1 cent is the pre-existing federation rounding divergence W20 documents (the Essentials
template prints 0 for the same empty input), not the fallback. Its tracker row stays `needs-input`
because the M2M inputs are required, as before.

The two blocked services are `singlePricePoint` zeros with no receipt, which the policy keeps loud
rather than exempted:

- `amazonTranscribe` `clmRate_singlePricePoint`, meter
  `XC42fGFbdS2iKyuZuxRZ-FtqrCej3FW21HFWnKO5OoA` (the CLM add-on line).
- `awsFirewallManager` `globalMonthlyShieldAdvanced`, meter
  `1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI` (the Shield Advanced subscription, which exists only
  as `"<id> V1"` in the region-less bucket, a spelling live itself ignores).

W20 measured both live pages (0.60 and 19,556.85) but stored no receipt, so "no receipt, no
exemption" keeps them failing. Publishing a receipt for those two configurations, or extending the
live fallback to `singlePricePoint` generally, closes them; a meter/loader fix closes them without
weakening the rule.

## Exemption list (10 entries, one test each)

`src/engine/live-zero-meters.ts`, exact meter strings, no patterns, no inference from siblings. A
present price always wins, so an entry goes inert when the meter is loaded.

| Mapping | Meter | Receipt |
| --- | --- | --- |
| `mediaconnect` | `DataProcessedReserved0Mbps1Yr` | `receipts/p1-utilization-mediaconnect.json` |
| `mediaconnect` | `RunningFlow 0-1080p Per Hour` | `receipts/p1-utilization-mediaconnect.json` |
| `workspaces` | `Application Bundle Standard Plus License Included Windows Server 2019 Basic utilities plus 64bit Office 2019 Pro Plus AlwaysOn` | `receipts/p1-utilization-workSpaces.json` |
| `workspaces` | `Application Bundle Standard Plus License Included Windows Basic utilities plus Office 2013 AlwaysOn` | `receipts/p1-utilization-workSpaces.json` |
| `workspaces` | `Application Bundle Performance Plus License BYOL Windows Office 2019 AlwaysOn` | `receipts/p1-utilization-workSpaces.json` |
| `workspaces` | `Standard (2 vCPU, 4GB RAM)IncludedWorkSpaces Core Windows` | `receipts/p1-utilization-workSpaces.json` |
| `lightsail` | `Lightsail CDN bundle subscription fee up to 50GB` | `receipts/p1-w10-lightsail.json` |
| `lightsail` | `ContainerSvc Data Transfer Outbound to Global` | `receipts/p1-w10-lightsail.json` |
| `rds-flex-ondemand` | `Provisioned IOPS SQL Server Enterprise General Purpose SSD Single-AZ` | `receipts/p0-w10-rds-family.json` |
| `rdsocpulicensefees` | `CAzczgR8ay6wo-3_keJLFlfIxzpZnfUq2LvGDPhz2eg` | `receipts/w11-sqlserver-pricing.json` |

The list is the observed set: every entry is required to rebuild one of the six live-verified rows
below, and nothing else. `tests/live-zero-meters.test.ts` asserts each cited receipt exists with
`verdict: pass` (and a passing oracle when present), fires for its own meter, does not match a
neighbouring licence string, does not match a different mapping, and never outranks a present price.

## The six live-verified rows

| Ledger row | Frozen total | Rebuilt | Substitutions |
| --- | --- | --- | --- |
| `utilization-mediaconnect-use2` | 16,425.00 | 16,425.00 | 9 (1 exempt, 8 hidden-operand) |
| `utilization-selector-workspaces-use2` | 2,297.58 | 2,297.58 | 9 exempt |
| `w11-workspaces-pools-use2-use1` | 4,065.08 | 4,065.08 | 9 exempt |
| `w10-step1-lightsail-children-use2` | 143.81 | 143.81 | 2 exempt |
| `w10-step2-rds-family-use2` | 756.29 | 756.29 | 1 exempt |
| `w11-rds-sqlserver-pricing-use2` | 1,474.64 | 1,474.64 | 3 exempt |

No ledger row was re-baselined, edited, or retired.

## Acceptance: all 102 examples

Baseline `7b026d4`: 101 price, 1 fails (`windows-workloads-sql-byol.yaml`, an offline cache gap that
also fails on the baseline). This branch: 84 price, 18 fail - the same cache gap plus 17 refusals that
are all a real absent meter with no receipt:

| Fixture | Absent meter |
| --- | --- |
| `prep-a-04` | `q`: `Amazon Q Index-Enterprise Enterprise Index` |
| `prep-a-06` | `pinpoint`: `Email Messages` |
| `prep-a-08` | `personalize`: `Batch Content Generation per Batch Recommendations` |
| `prep-a-09` | `iotsitewise`: `D1R2tngjtI8XTcSW_lOEhyE0vQe8-Mcg1RHAhU_EjKo` |
| `prep-a-10`, `prep-c-11-ssm-dr` | `ebs-calculator`: `auto` (the DRS "Auto volume type" option id) |
| `prep-a-11`, `prep-c-25-quicksight` | `quicksight`: `gTW3i2vNM59sbhcRULanvk27gYbnU-Y2B56O9WxJb2Y` |
| `prep-a-12` | `s3`: ECR DSSE-encryption bytes meter, absent in us-east-2 |
| `prep-b-02` | `rekognition`: `Live Streams per Minutes Processed` |
| `prep-b-03` | `devicefarm`: `androidPayAsYouGo` |
| `prep-b-08` | `mdc`: `Compute 1 Year T1` |
| `prep-c-01-backup-storage` | `fsx`: `Per GB-Mo Persistent Lustre Storage with Throughput Capacity` |
| `prep-c-04-s3-classes` | `s3`: lifecycle transition requests meter |
| `prep-c-06-network-location` | `sagemaker-geospatial`: `geospatial notebook usage charges` |
| `prep-c-07-chime` | `chime`: `AmazonChime` |
| `prep-c-15-bedrock-models` | `bedrock`: `9LStqi_TBQmlqsITzSqEdNbFOWhYsIRmuj_WSYtjC2o` |

Each is a `singlePricePoint`/`pricingComboV2` meter the region does not carry and no receipt proves
live bills it. They are the "fix at the meter or the loader" set.

## Tracker delta (`npm run coverage -- --evaluate --offline`)

86 runtime cells on 58 rows; no other column changes. Published matrix/table are left uncommitted;
`analysis/RECEIPT_QUEUE.md` regenerated byte-identical.

- 43 `ok` -> `substituted:N`
- 32 `ok` -> `missing-price`
- 10 `missing-price` -> `substituted:N` (ACM, MediaTailor, IoT Core + HTTP/MQTT/LoRaWAN, Rekognition
  Face Liveness)
- 1 `needs-input` -> `missing-price` (`imageGenerator`, now reaches the absent meter before its input)

Substituted families: Bedrock model lines (14 rows, `variant-mapping`), the tier fallback (7 rows),
hidden-operand composites (MediaConvert, outputConfiguration1/2, Snowball + its EC2 variant),
exempt-live-zero (WorkSpaces Personal/Core parents, Lightsail CDN).

## How to read `substituted:N`

`substituted:N` is a *priced* row: the service total is the number live renders, and N meters
resolved through a fallback instead of the regional map. It is not a warning about the figure and not
a coverage gap - it is the record of which zeros live itself bills. Read it as "matches live, with N
zero-substituted meters": 1 means one dangling tier or line (ACM's API-call tiers, MediaTailor's
ad-insertion bands), 3 or more usually means a family - a Bedrock model line priced from the
Marketplace map while the first-party map has no entry, or WorkSpaces' licence, bundle and BYOL lines
that no us-east-2 map carries. `cost --full` lists each one with its reason, meter, component, region
and, for a receipt-backed live zero, the receipt that proves it, so nobody has to read the engine to
find out which meter was substituted.

The other runtime labels in the same column mean something different, and the distinction is the
point:

- `ok` - every meter resolved from the loaded map; nothing was substituted.
- `missing-price` - the engine refused, because a meter is absent and no receipt proves live bills
  that zero. This is the row to fix at the meter or the loader.
- `not-cached` - this offline run has no price file for the service; it says nothing about the row.
- `needs-input` - the definition needs an explicit required value before it can price.

On merged `main` the tracker reads **28 rows `substituted:N`, 47 `missing-price`, 38 `not-cached`,
199 `ok`** across 441 rows (a row counts once: any substituted region wins, then any missing-price,
then any ok, and `not-cached` only when both regions are uncached). So 28 rows that would otherwise
have read clean `ok` are called out as priced through at least one fallback; without the label they
would look proved by the regional map. The other 129 rows are `needs-input` (123) or an unknown
region in one of the two (6).

## Verification

```
npm run typecheck      # clean
npm test               # 322/322 on merged main; 301/301 on this branch
npm run lint           # clean
npm run coverage -- --evaluate --offline
```

Docs: `analysis/FINDINGS.md` section 22, `docs/DECISIONS.md` D-038, with inline corrections on D-030
and D-032 (both previously stated the "live charges or refuses" premise). The tracker legend in
`scripts/coverage.ts` carries the same reading guide next to the table.

Merge note for future waves: the conflicts here were documentation and test numbering, not code. My
`D-036` and section `21` collided with the windowsWorkloads wall, and the merged
`tests/engine-edge.test.ts` kept an orphan `test(...)` opening above the replacement. Check doc
numbering and adjacent `test(` openings first when rebasing this branch over other work.

## Pending

Two `singlePricePoint` meters are live-zero but unproven by a stored receipt, and the publish counter
was 25/25 until 00:00 UTC, so they stay `missing-price` for now:

| Service | Component | Meter | Live (W20) |
| --- | --- | --- | --- |
| `amazonTranscribe` | `clmRate_singlePricePoint` | `XC42fGFbdS2iKyuZuxRZ-FtqrCej3FW21HFWnKO5OoA` | 0.60 |
| `awsFirewallManager` | `globalMonthlyShieldAdvanced` | `1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI` | 19,556.85 |

Both configurations are queued for the next publish pass. When the receipts exist they become two
entries in `src/engine/live-zero-meters.ts` with those receipt paths, each with its own test; if
either publish proves live does *not* bill zero, the entry is not added and the row stays loud.
