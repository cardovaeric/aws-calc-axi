# W9: EC2 advanced-pricing modules (ec2Enhancement, eC2Next)

Branch `cardovaeric/w9-ec2-modules`, based on `e05eebe`. Not pushed, not merged.
`main` has since moved to `8ee3de7` (W10). The only overlap is the generated
`analysis/COVERAGE_TABLE.md` / `analysis/coverage-matrix.csv`; regenerate them after the merge.

## Per-component verdict

The tracker's blocker list is a declaration count (`scripts/coverage.ts` allowlists), so each
entry was checked against `analysis/bundle.js` and the live page before writing code.

| Tracker entry | Verdict | Evidence and what it actually is |
| --- | --- | --- |
| `maths:ec2PriceDisplay` (5 + 5) | mislabel | The components declare `type: "ec2PriceDisplay"`, so the tracker counts them as maths. Mechanism is `priceDisplay` plus a `value[path]` read (bundle `ye`, offset 2081700). Implemented as a path display. |
| `maths:ec2Variable` (2 + 1) | already accepted, incomplete | The engine's `variable` branch already matched `type: "variable", subType: "ec2Variable"`; it ignored `path`, so the EBS card's `totalHours/730` was NaN and every storage row priced 0. Now reads `value[path]`. |
| `pricing:ec2PriceFetcher` (1 + 2) | genuinely missing, but not the GraphQL blocker the code suggests | The bundle's GraphQL query host (`7bena91p37.execute-api.us-west-2.amazonaws.com`) is NXDOMAIN. A network capture of the deployed page shows the PLC_2.0 `ec2-calc` and `computesavingsplan` trees instead. Implemented from those public files. |
| `input:radioTiles` (1 + 2) | genuinely missing | Radio card group; value is the selected option value. Implemented. |
| `input:workload` (1 + 1) | genuinely missing | Returns `{workloadType, data}`; summary `Workload (Consistent, Number of instances: N)`. Implemented for `consistent`. |
| `input:ec2InstanceSearch` (1 + 1) | genuinely missing | Instance table value (attributes + rates). Default is the cheapest current-generation instance, which is what live shows (t4g.nano in us-east-1 and us-east-2). Implemented. |
| `input:ec2AdvPricingStrategyV2` (1) | genuinely missing | Saves `{selectedOption, term, upfrontPayment, model}` (+ spot discount or utilisation pair); defaults compute-savings / 3 Year / None. Implemented. |
| `maths:ec2AdvPricingStrategyMath` (1 + 1) | genuinely missing | `generateAdvancePricingValues` plus the workload splitter (offsets 145130 and 861300). Implemented. |
| `input:ec2AdvPricingMetrics` (1) | genuinely missing | Instance count from the workload split; feeds the CloudWatch tier maths. Implemented. |
| `input:priceSelector` (5, eC2Next) | genuinely missing | Builds `price.<plan>:<term>:<payment>.<rate>.<currency>` from `path` / `attributes` / `generatePriceFor` / `pathSuffix` and reads it off the instance value. Implemented. |
| `input:instanceFinder` (1, eC2Next) | genuinely missing | Same instance table as `ec2InstanceSearch`. Implemented. |
| `input:pricingStrategy` (1, eC2Next) | genuinely missing | Three radio groups (model/term/payment) yielding `value.attributeId`. Implemented. |
| `input:ec2AdvPricingStrategy` (1, eC2Next) | genuinely missing | Legacy table driven by `pricingStrategySelection`; default row is 1yr / no upfront. Implemented; `cost-optimized` fails closed. |

## What was implemented

- `src/data/ec2-pricing.ts`: loads the `ec2-calc` on-demand and reserved index files and the
  `compute-ec2-calc` / `instance-ec2-calc` savings plan files for one OS/tenancy, derives the
  live rate shape (`adjustedMonthlyRate`, `effectiveHourlyRate`, `monthlyRate`, `upfrontRate`,
  `savingsPlanRate`), and reads the spot advisor discount.
- `src/engine/ec2.ts`: OS/tenancy mapping, strategy defaults, workload splitter, the four
  advanced-pricing branches (on-demand, spot, reserved, savings plans), break-even hours, and the
  `value[path]` readers.
- `src/engine/ec2-loader.ts`: prefetches the index for the selected tenancy/OS/plan (the engine is
  synchronous, like `prepareColumnForms`).
- `src/engine/inputs.ts`, `src/engine/template.ts`, `src/engine/service.ts`: the nine input
  subtypes, the `ec2PriceFetcher` data component, `ec2AdvPricingStrategyMath`,
  `ec2PriceDisplay` and `path` variables.
- Data is fetched only for the selected plan, so an unrequested plan has no rate and fails closed
  with `MISSING_PRICE` instead of guessing.

## Receipt: ec2Enhancement

`receipts/p0-ec2-advanced.json`,
https://calculator.aws/#/estimate?id=bdcd135425a77feebf67230ac4c43c56a1aff682 (render pass,
editor recompute pass, zero mismatches). Rows: 1.53 / 3.07 / 22.00 upfront + 0.00 monthly /
11.63; total 16.23 monthly, 22.00 upfront, 216.76 for 12 months. Screenshots:
`receipts/screenshots/p0-ec2-advanced.png` and `p0-ec2-advanced-rows.png`.

Live editor figures reproduced exactly (us-east-2, shared, Linux, t4g.nano, 1 instance):

| Configuration | Upfront | Monthly |
| --- | ---: | ---: |
| Compute Savings 3yr No Upfront | 0.00 | 1.53 (0.0021/h) |
| Compute Savings 3yr Partial Upfront | 24.97 | 0.69 |
| Compute Savings 3yr All Upfront | 49.93 | 0.00 |
| Instance Savings 3yr No Upfront | 0.00 | 1.31 (0.0018/h) |
| Instance Savings 1yr No Upfront | 0.00 | 1.90 (0.0026/h) |
| Standard Reserved 3yr No Upfront | 0.00 | 1.31 |
| Standard Reserved 1yr All Upfront | 22.00 | 0.00 |
| Convertible Reserved 3yr No Upfront | 0.00 | 1.53 |
| On-Demand | 0.00 | 3.07 (0.0042/h) |
| On-Demand, 2 instances | 0.00 | 6.13 |
| Spot, 54% historical | 0.00 | 1.41 |
| Compute Savings + 100 GB gp3 + detailed monitoring | 0.00 | 11.63 |
| Dedicated t3.nano on-demand 100% | 0.00 | 1,463.80 |
| Dedicated t3.nano on-demand 2 instances | 0.00 | 1,467.59 |
| Dedicated t3.nano on-demand 50% | 0.00 | 731.90 |

The dedicated rows corrected an initial mistake: the per-region fee is `$2 x per-instance hours`
(the dedicated file's rate equals the shared rate; the fee is added on top), not `$2 x months`.

## eC2Next: native price, no live oracle

`eC2Next` is no longer served: `#/addService/eC2Next` redirects to `ec2Enhancement`, and the
public estimate page renders its rows under the template ids. The probe
(`receipts/ec2-next-render-probe.json`, kind `research-probe`) published
https://calculator.aws/#/estimate?id=3c809fb2a95a9b0cbc3cda2f3660ba5b7a139621 and the page carries
the engine's figures (4.90 + 10.89 = 15.79 monthly) but labels the rows `quickEstimate` and
`advanceEstimate`. The only mismatch is that label, so a passing render receipt and an editor
oracle are both impossible. Screenshot: `receipts/screenshots/p0-ec2-next.png`.

The eC2Next numbers use the same rate files and maths that the ec2Enhancement receipt proves:
quick estimate = instance savings 1yr no upfront 1.90 + 30 GB gp2 3.00 = 4.90; advanced estimate
adds the snapshot defaults (8.99 EBS total) to the same 1.90 instance cost.

## Coverage delta

| Row | Before | After |
| --- | --- | --- |
| ec2Enhancement runtime us-east-1/us-east-2 | unsupported / unsupported | ok / ok |
| eC2Next runtime us-east-1/us-east-2 | unsupported / unsupported | ok / ok |
| ec2Enhancement ledger receipt | no | yes (`receipts/p0-ec2-advanced.json`) |
| static class (both) | blocked:subtype | blocked:subtype (unchanged) |
| class counts | blocked:subtype 3, clean 438 | blocked:subtype 3, clean 438 |
| priorities | P0 31, P2 141, P3 269 | unchanged |

The static class cannot move without editing `scripts/coverage.ts`, which this task excludes. Its
allowlists need these 11 subtypes: `radioTiles`, `workload`, `ec2InstanceSearch`,
`ec2AdvPricingStrategyV2`, `ec2AdvPricingStrategy`, `ec2AdvPricingMetrics`, `instanceFinder`,
`pricingStrategy`, `priceSelector` (input); `ec2PriceFetcher` (pricing); `ec2AdvPricingStrategyMath`,
`ec2Variable`, `ec2PriceDisplay` (maths). With those, ec2Enhancement goes 80/94 to 94/94 (100%)
and eC2Next 85/106 to 106/106 (100%), and both classify `clean`. The ledger row also needs
`src/ledger.ts`, which this task excludes.

Regenerating the tracker also moved a few cells that this change did not cause: upstream
definition drift from today's cache (awsGlue, awsFirewallManager, Glue ETL) and runtime cells that
flip when cached data is present (amazonRdsForDb2, amazonRDSForSQLServer,
amazonElasticVMwareService, simSpaceWeaver). No regression: none of those rows got worse.

## Verification

- `npm run typecheck`, `npm run lint`: clean.
- `npm test`: 202 pass, 0 fail (22 new EC2 tests in `tests/ec2.test.ts`, including a template-level
  run of fetcher -> instance search -> workload -> strategy -> maths -> display -> variable).
- `npm run coverage -- --evaluate --offline` then `npm run ledger`: no diff after the commit.
- `verify` on the published link: pass, stored service costs 1.53 / 3.07 / 0+22 / 11.63.
- Publish budget: 3 links from this task (two for the final receipt after a code change, one for
  the eC2Next probe); `AWSCALC_MAX_PUBLISHES_PER_DAY` was not touched (shared counter 17/25).

## Deliberately left alone

- `windowsWorkloads` (the third EC2 P0 row): a different module, untouched.
- Dedicated **Hosts** tenancy: `dedicatedhost-calc` PLC_2.0 tree, not priced; fails closed with an
  explicit error.
- `daily` / `weekly` / `monthly` workload patterns: separate baseline/peak/duration editors; the
  engine refuses them instead of guessing billed hours.
- The `cost-optimized` eC2Next strategy: a Reserved/On-Demand mix, refused.
- Plans not selected at fetch time have no rate and fail closed (`MISSING_PRICE`).
- `scripts/coverage.ts`, `src/ledger.ts`, `receipts/*.json` (existing), and the
  column-form/remap/additionalPricingData paths were not edited.

## Follow-up: the tracker now records the proof

Branch `cardovaeric/w9-ec2-tracker` off `cfe734e`. `scripts/coverage.ts` and `src/ledger.ts`
were edited only where this needed it.

Allowlisted (each has a handler, unit tests, and a live receipt): `radioTiles`,
`ec2InstanceSearch`, `ec2AdvPricingStrategyV2`, `ec2AdvPricingMetrics`, `priceSelector`,
`instanceFinder`, `pricingStrategy` (input); `ec2PriceFetcher` (pricing); `ec2PriceDisplay`,
`ec2Variable`, `ec2AdvPricingStrategyMath` (maths).

Deliberately **not** allowlisted:

- `workload`: the live editor offers four graphs and only `consistent` runs (daily, weekly and
  monthly fail closed), so the component is only partly implemented.
- `ec2AdvPricingStrategy` (eC2Next legacy): five of its six plans run, the `cost-optimized`
  Reserved/On-Demand mix fails closed.

Both rows therefore stay `blocked:subtype`, but on exactly that surface:

| Row | Before | After |
| --- | --- | --- |
| ec2Enhancement | 80/94, 85.1%, 9 missing subtypes | 93/94, 98.9%, `input:workload:1` |
| eC2Next | 85/106, 80.2%, 11 missing subtypes | 104/106, 98.1%, `input:workload:1;input:ec2AdvPricingStrategy:1` |
| classes | blocked:subtype 3, clean 438 | unchanged |
| priorities | P0 31, P2 126, P3 284 | unchanged |
| ledger | p0-ec2-advanced absent | `p0-ec2-advanced-use2` pass, editor oracle |

`next_action` names what remains instead of listing implemented components as "to implement":
ec2Enhancement reads `Implement input:workload:1; fails closed: the daily, weekly, monthly
workload patterns (only consistent is implemented)`. eC2Next adds the cost-optimized note and
`no live page (ec2Down: #/addService redirects to the EC2 form); the native figures are evidenced
by receipts/ec2-next-render-probe.json`. The proof lives in `analysis/COVERAGE_TABLE.md`; the
`ec2Down` rule is data-driven (`calculatorNotification === "ec2Down"`, which also covers
`amazonEc2DedicatedHosts`, whose queue action previously asked for an impossible render).

The alternative, if the allowlist should mean "has a handler and fails closed on unimplemented
options at runtime" rather than "declared option surface implemented": adding `workload` and
`ec2AdvPricingStrategy` to `SUPPORTED_INPUT` gives `clean 440, blocked:subtype 1` (windowsWorkloads
only), P0 unchanged, with the same fail-closed notes kept in `next_action`. Measured, then
reverted: the rows stay blocked here because an allowlist that claims a component the engine
refuses for 3 of 4 options is the same defect as before, only smaller.

Incidental but honest: `windowsWorkloads` moves 14/48 (29.2%) to 17/48 (35.4%) because it declares
`radioTiles` and a three-radio-group `pricingStrategy`, both now implemented. Its class, priority
and runtime are unchanged, so it is not a regression and not claimed as progress.
