# W14: windowsWorkloads - the Windows workload editor

Branch `cardovaeric/w14-windows-workloads`, based on `main` at `187c062`. Not
pushed, not merged. Publish and receipt verification are out of scope for this
wave (the publish budget is exhausted); every number below is proved against
`analysis/bundle.js` and the live data plane.

`analysis/bundle.js` is the live `.../42c3e45d-da28-4f7f-9043-598b787291c1/static/js/bundle.js`,
sha256 `adbd5f41de571332731f4900784216ad1e26b0473d17449e21e271d61f0ada9c`
(re-fetched 2026-11-30, same bytes). All offsets are byte offsets into it.

## What the service is

One template (`sharedTenancy`), 11 cards, 48 components, 29 distinct subtypes.
It is a real editor, not a mislabelled row:

- Card 0 decides licensing and tenancy with `conditionalCheckboxes` and five
  `workloadsConditionalComponent` blocks. The tenancy answer is stored as the
  virtual `workflow` component (`shared` / `dedicated`).
- Cards 1-6 are tagged `host` (bulk upload, review table, dedicated-host pricing
  strategy, cost table, `sqlSummary` / `windowsSummary`).
- Cards 7-10 are tagged `shared` (the machine specification editor, pricing
  strategy, the calculation cards).
- The machine specification card is a **dynamic card**: live repeats it once per
  machine and suffixes every id with `_<cardId>`.

The 17 already-supported components were `numericInput` (3), `priceDisplay` (9),
`condition` (2), `pricingStrategy` (2), `radioTiles` (1).

## Per-component verdict

Each verdict cites the live implementation. "Shape" is the value live writes
into `calculationComponents` (or the state the component owns).

| subtype | x | verdict | live offset | shape / behaviour |
| --- | ---: | --- | ---: | --- |
| `workloadsConditionalComponent` | 5 | implemented | `Zi` 682880, matcher `$i` 682642, validator `Yi` 682483 | stores the matched option's value under `storeVariable` (`workflow`, `windowsLicensePurchaseDate`, `sqlLicensePurchaseDate`); `{value}`. The match compares **raw** values, not truthiness, and every refer that is not in the condition list must be falsy. |
| `workloadDropdown` | 3 | implemented | `Qo` 722415, default picker 718720, converter `Jo` 725832 | `{value:{attributeId, selectedId, selectedLabel, newOptions?, newInitialState?}}`; summary `label (selectedLabel)`. Defaults: BYOL answers pick `defaultDropDownItem2`, otherwise `defaultDropDownItem`. Options are filtered by `displayIf` (`Xo`, 722000). |
| `conditionalCheckboxes` | 2 | implemented | `Wn` 647702, option `Vn` 646167, converter `Gn` 646167 | each option is its own boolean component; the container saves `{checkedStates}`. `prechecked` only applies while the option is visible, and `haveSoftwareAssurance` is only visible while `bringSQLLicense` is checked. |
| `workloadPriceSetFetcher` | 1 | implemented (data) | `qo` 709727, payload 707166 | fetches the EC2 price set for `(associatedOS, preInstalledSw)` with `license: "No License required"` and tenancy `Shared`; writes no component value. The engine loads the same set from the `ec2-calc` PLC_2.0 files it already uses for `ec2PriceFetcher`. |
| `workloadStoragePricing` | 1 | implemented | `No` 705437 | one price per storage type from the flat `ebs` mapping; each type is written as its own component id (the maths reads them by type name). |
| `workflowInstruction` | 1 | implemented (presentational) | `sa` 728033 | static instructions plus the template download; no calculation component. |
| `uploadTable` | 1 | implemented (presentational) | `Aa` 748190 | file upload that feeds the dedicated-host recommendation job; no calculation component. |
| `dedicatedHostsReviewTable` | 1 | **blocked, fails closed** | `va` 733412 | reads `dhRecommendationWorkflow`, which only the `WSPCDedicatedHost` job fills (`Sa` 740000). Not determinable from the bundle. |
| `dedicatedHostsCostTable` | 1 | **blocked, fails closed** | `Ua` 764473 | fetches `dedicatedhost-calc` + `ec2-winsql-calc` prices per recommended host family (`Ia.a` 706130) - needs the same job's output. |
| `dedicatedHostsMath` | 1 | implemented, guarded | module 703 at 2845215, totals `l` 2845333 | sums `MonthlyCost` / `UpfrontCost` of `dhCostTableAllItems`; throws when the table is absent, because that is where live gets it. |
| `sqlSummary` | 1 | implemented | `za` 771509, `Fa` 770400 | sums `licenseCount` per `SQL SERVER STANDARD/ENTERPRISE/WEB` from `hostToLicensesMapping`; zeros when there is no recommendation, exactly like live. |
| `windowsSummary` | 1 | implemented | `qa` 772538 | same for `WINDOWS SERVER STANDARD/DATACENTER`. |
| `inputField` | 1 | implemented | `Yn` 648988, converter `$n` 650162 | `{value}`; default is `<definition value> <card sequence>` (`Server 1`). Summary `label (value)`. |
| `windowsWorkloadStorage` | 1 | implemented | `Bi` 677762, maths `v` 677020, grouping `b` 678880, converter `Fi` 678754 | repeater of `{volumeType, volumeSize, provisionedIops, volumeThroughput}` per volume id; default one gp3 1000 GB volume. Summary `Volume #n : <type> with <size> GB` (plus the IOPS phrase for io1/io2). |
| `instanceRecommendation` | 1 | implemented | `Io` 700894, filter/reduce 701330 | display; writes the recommended instance object and summary `label (instanceType)`. |
| `workloadsInstanceSearch` | 1 | implemented | `jo` 695340, `Oo` 692980, converter `To` 697452 | advanced-view table; writes the selected instance (`{instanceType}` saved) and refreshes its price from the table. |
| `sqlPassiveNode` | 1 | implemented | `Ho` 714569, converter `Wo` 716236 | numeric `{value}`; a zero default writes no summary (`componentDidMount` only dispatches a truthy default). |
| `workloadInstanceMath` | 1 | implemented | module 561 at 2422380, `b` 2423480, `y` 2424430 | per dynamic card: `quantity*rate*730` (2dp), `quantity*rate*8760` first year, `quantity*upfront`; writes the five model subtotals and the upfront subtotal. Saved shape at 8965450. |
| `instanceCostSummary` | 1 | implemented | `Oe` 2059736 | renders the per-machine cost breakdown from `workloadInstanceMath`; no subtotal. |
| `workloadStorageMath` | 1 | implemented | module 562 at 2428800 | per card and storage type: storage GB cost plus billable IOPS/throughput (gp3 free tier, io1 single rate, io2 three tiers) times volume count and machine quantity; writes `totalStorageCost`. Saved shape at 8965450. |
| `storageCostSummary` | 1 | implemented | `je` 2080125 | renders the storage breakdown. Its id **is** the storage subtotal id, so it must not overwrite the number the maths wrote - live keeps the number in that component. |
| `instanceCostSummaryTable` | 1 | implemented | `Ke` 2074823, rows `We` 2073300 | one row per machine: hourly, monthly, first 12 months (`firstYearRateCost + totalUpfrontCost`), description, OS, SQL edition, passive nodes, SQL cores, instance, vCPU, memory, quantity, optimized vCPUs. |
| `storageCostSummaryTable` | 1 | implemented | `Je` 2080125 (rows 2077900) | one row per volume group: type, unit monthly, monthly, first 12 months, quantity, size, IOPS, throughput. |
| `sqlLicenseSummary` | 1 | implemented | `Ne` 2065275, `Le`/`Re` 2065227 | BYOL core totals per edition. Cores per machine: `optimized !== cpu ? optimized : cpu` with `optimized = max(optimizeCpus, 4)`; a passive node subtracts `cores * passive` only on the no-Software-Assurance branch. Saved `{value:{sqlServerStandard, sqlServerEnterprise, sqlServerWeb}}`. |

## Implementation

- `src/engine/windows-workloads.ts` - pure logic: licence/tenancy graph, OS map
  (`_o` / module 330), dynamic card expansion, recommendation, IOPS optimisation,
  instance maths, storage grouping and maths, SQL cores, and the table rows.
- `src/engine/windows-loader.ts` - the prefetch: resolves the tenancy and the
  licence answers, loads the navigator instance-type file
  (`https://dzzn6wbl7e9ou.cloudfront.net/instance-types-{region}.json`, from
  `RESOURCES.NAVIGATOR_API_URL`), loads the EC2 price set for each machine's OS
  and SQL combination, picks the instance, and expands the template. The
  expanded overrides are rewritten onto the suffixed ids so the ordinary input
  handlers read the same values the loader resolved.
- `src/engine/inputs.ts` - handlers for the ten input subtypes plus the two
  dedicated-host tables (fail closed).
- `src/engine/template.ts` - `workloadInstanceMath`, `workloadStorageMath`,
  `dedicatedHostsMath`, `workloadStoragePricing`, and the display components.
- `src/engine/expression.ts` - `checkboxChecked` / `checkboxNotChecked` now
  accept the declarative `{type:"component", id}` operand the service uses; the
  bare-id form still works.
- `src/engine/service.ts` - wires `prepareWindows` in and evaluates the expanded
  template with the rewritten overrides.

### Two workload shapes matched against live

Both were also recomputed by an independent script over the live data plane (the
`ec2-calc` and `ebs` files), not just from the engine's own output.

1. **Default shared tenancy** (no `set`): OS `windows-li`, SQL `std-byol`
   (Software Assurance default), 4 vCPU / 16 GiB, one gp3 1000 GB volume.
   - Recommendation: `m7i-flex.xlarge`, standard 1yr No Upfront,
     effective hourly `0.30148`; `0.30148 * 730 = 220.0804` -> **220.08**.
   - Storage: `1000 * 0.08 = 80` (IOPS 0 and throughput 0 are below the gp3
     free thresholds of 3000 / 125 MiB/s).
   - Service: **300.08** monthly, first 12 months 3600.96.
2. **SQL Server BYOL, passive node, io2** (`cpuInput 8`, `memoryInput 32`,
   quantity 2, passive 1, io2 200 GB / 40000 IOPS):
   - Instance: `2 * 0.2 * 730 = 292` (with a 0.2 effective hourly rate).
   - Storage: storage `200*0.125*2 = 50`, tier 1 `32000*0.065*2 = 4160`,
     tier 2 `8000*0.0455*2 = 728` -> **4938**.
   - `sqlLicenseSummary`: `8*2 - 8*1 = 8` standard cores.
   - Service: **5230** monthly.

A third shape exercises SQL Server licence-included (`haveSoftwareAssurance
false`, `sqlLicensePurchaseDate after`): associated OS `windows-std`, price set
Windows / SQL Std, recommendation `m7i-flex.xlarge` at `570.48` plus storage
80 -> **650.48**. On-demand, convertible and 3yr / upfront plans were exercised
against the same data plane (for example on-demand `267.41 + 80 = 347.41`).

### Differential against the executed live functions

The bundle modules were loaded in node (module 561 `b`/`y`, module 562 `v`/`b`
with modules 224/563/564 as their real arithmetic, module 307 `_o`, and the live
`instanceRecommendation` mapState extracted from module 140 with the real `Oo`
helper) and compared field by field with the engine:

| what | cases | mismatches |
| --- | ---: | ---: |
| instance rate/upfront maths (4 plans x quantities 1,3 x 7 fields) | 56 | 0 |
| storage maths (11 volume shapes x machine quantity 1,2: gp3 free tier and over, io1, io2 tiers 1-3, gp2, st1) | 22 | 0 |
| recommendation + optimize-vCPU selection (windows / windows-std, 4 CPU/memory shapes) | 8 | 0 |

The live results for the shapes used in the tests, for example: reserved 1yr No
Upfront quantity 2 -> `totalMonthlyCost "204.98"`, `unitMonthlyCost "102.49"`,
`firstYearRateCost "2459.81"`, `totalHourlyCost 0.2808`; gp3 1000 GB @ 5000 IOPS
/ 325 MiB/s on two machines -> `196.00` (`98.00` per machine); io2 200 GB /
70000 IOPS on two machines -> `7504.20`.

### Tests

`tests/windows-workloads.test.ts`, 45 tests: the tenancy matrix, the
radio defaults, the override contradictions that fail closed, `_o` and module
330, the instance maths (reserved / on-demand / all-upfront / missing plan), the
optimize-vCPU options, the recommendation filter (filtered prefixes, AMD,
arm64, comma-memory parse, tie order, savings-plan on-demand comparison), the
storage groupings and each EBS branch (gp3 free tier, io1, io2 three tiers,
gp2/st1, quantity, missing price), the SQL core deduction, the card expansion,
and two template evaluations that assert the exact subtotals and saved shapes.
On top of that, one proof per allowlisted subtype through `evaluateInput` or a
full template evaluation, the five refused subtypes' fail-closed errors, and a
tracker guard that asserts this row's numbers, class and `missing_subtypes`.
`npm test` is 286/286, `npm run typecheck` and `npm run lint` are clean.

## Surface

The 19 subtypes below are allowlisted in `scripts/coverage.ts` (landed with the
follow-up), each with a handler-level proof in
`tests/windows-workloads.test.ts`; the row reads **43/48 = 89.6%**,
`blocked:subtype`, with exactly the five dedicated-host instances left. The
allowlist is additive by nature, so the proof matters more than the listing:

```
conditionalCheckboxes, workloadsConditionalComponent, workloadDropdown,
inputField, windowsWorkloadStorage, sqlPassiveNode, workflowInstruction,
uploadTable, workloadPriceSetFetcher, workloadStoragePricing,
workloadInstanceMath, workloadStorageMath, instanceCostSummary,
storageCostSummary, instanceCostSummaryTable, storageCostSummaryTable,
sqlLicenseSummary, instanceRecommendation, workloadsInstanceSearch
```

The five instances that stay listed
(`dedicatedHostsReviewTable`, `dedicatedHostsCostTable`, `dedicatedHostsMath`,
`sqlSummary`, `windowsSummary`) are the dedicated-host cards. They cannot be
reached by a successful evaluation until the recommendation job is reproducible,
so they stay out of the addlist and the tracker's action names that wall
(`analysis/FINDINGS.md` section 21, `docs/DECISIONS.md` D-036).

## Still failing closed (and why)

- **Dedicated hosts.** Tenancy `dedicated` evaluates cards 1-6, whose review
  table needs `dhRecommendationWorkflow`. Live fills that from the
  `WSPCDedicatedHost` job (`createDedicatedHostRecommendations` /
  `batchAssociateServer` / `startDedicatedHostRecommendations` /
  `listDedicatedHostJobRecommendations`, `Sa` 740000). The bin-packing and
  licence-grouping algorithm is server-side and not in the bundle, so the engine
  raises an `UNSUPPORTED_COMPONENT` error naming the job instead of inventing a
  host layout. `dedicatedHostsMath` keeps its cost-row summation as a tested
  helper (`sumDedicatedHostCosts`) but refuses to run without the job's table,
  and `sqlSummary`/`windowsSummary` now fail closed rather than reporting zeros:
  with no job there is no licence mapping to summarise.
- **Savings plans.** Live asks the price API for `pricingModel:
  ["OnDemand","Reserved"]` only (707166) and its savings-plan top-up path
  (`.../compute-instance-savings-plan-ec2-calc/<instance>/...`, 709900) answers
  404 for every Windows workload we probed. The savings rate therefore never
  reaches `instance.price`, the instance maths contributes nothing, and the
  pricing-strategy component marks itself "not available". The engine fails
  closed with that explanation instead of pricing a row live leaves unpriced.
  Reserved (standard/convertible) and on-demand are priced normally.
- **A machine that no instance fits.** If the vCPU/memory request has no
  candidate after live's filters, the engine raises `MISSING_INPUT` rather than
  emitting 0.
- **A plan or storage type with no rate** raises `MISSING_PRICE`; missing
  `ebs` meters and unknown volume types fail closed with the offered list.

## Divergences that do not affect the price

- The saved `pricingStrategy`, `sqlPassiveNode` and container
  `conditionalCheckboxes` shapes are close but not byte-identical to live's
  state dump (`pricingStrategy` uses the ECM `{model,term,upfrontPayment}`
  shape the engine already had). These matter only when a published link is
  compared byte for byte, not for the cost.
- The live savings-plan component can leave an `optimizeCpus` value and a
  summary even when the Optimize-vCPUs dropdown is hidden for license-included
  SQL; the engine always writes it. Cosmetic only.
- Live's comma-memory parse (`parseFloat("1,952 GiB".split(" ")[0]) === 1`) is
  reproduced deliberately, so a large-memory instance is not recommended for a
  smaller request.
