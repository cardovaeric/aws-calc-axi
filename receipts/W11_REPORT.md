# W11 pricing-defect report

Branch `cardovaeric/w11-pricing-defects`, engine fix commit `550e82b`, cut from main `8ee3de7`.
Not pushed and not merged. The regenerated `analysis/coverage-matrix.csv`,
`analysis/COVERAGE_TABLE.md`, and `analysis/RECEIPT_QUEUE.md` are left uncommitted.
`COVERAGE.md` was regenerated with `npm run ledger` and committed.

## Defect 1: RDS for SQL Server licence and storage math

Live editor recompute was reproduced first. The native result was wrong in two places.

1. Hidden inputs were zeroed instead of removed. Live deletes every component whose
   `displayIf` is false before evaluating the card (bundle offset 2985838:
   `delete n.calculationComponents[e], delete t.calculationComponents[i][e]`). Only
   hidden maths and variables are then written back as 0 by `v` (offset 2986094).
   `src/engine/template.ts` wrote 0 for hidden inputs too, so RDS gp2 configs
   evaluated `0 - 3000` and `0 - 125` on the gp3 baseline subtractions and billed a
   `-67.70` storage credit. Hidden non-maths components are now deleted.

2. The utilization row of `amazonRDSForSQLServer` has no `selectorId`, so live never
   saves or re-exports its `utilizationOut` (`createRows` at offset 2880698 guards
   on `e.exportValueAs && h[e.selectorId]`; the rehydrator at 2890354 iterates only
   `initialState` row values). `src/engine/column-form.ts` exported the hours anyway,
   so the SQL Proxy and Database Insights cards charged 21.90 + 18.25 = 40.15 that
   the editor does not charge. A utilization row now exports hours only when it has
   a selector id. EMR and WorkSpaces keep their export because their rows do.

Before and after, us-east-2:

| Configuration | Before native / live editor | After native / live editor |
| --- | --- | --- |
| db.m5.large Standard, live defaults, 100 GB gp2 | 694.86 / 724.71 | 724.71 / 724.71 |
| db.m5.large Standard, proxy and Insights off, 20 GB gp2 | 645.51 / 715.51 | 715.51 / 715.51 |
| db.t3.small Express, proxy and Insights off, 20 GB gp2 | -35.58 / 34.42 | 34.42 / 34.42 |

Receipt `receipts/w11-sqlserver-pricing.json`, fixture
`examples/w11-sqlserver-pricing.yaml`, screenshot
`receipts/screenshots/w11-sqlserver-pricing.png`. Link
`https://calculator.aws/#/estimate?id=8fb0785d9f9aa3d8d8b3fb1810312ec135961afa`.
Native, rendered, and editor recompute are all 1,474.64 monthly, 0.00 upfront,
17,695.68 annual, mismatches `[]`.

## Defect 2: MediaLive output rows priced 0.00

Live evaluates every input, including the values a column form exports, before it
applies `displayIf` (`createRows` at offset 2880698 and the rehydrator at 2890354;
the `displayIf` pass in `Le` is at offset 2985997). `src/engine/template.ts`
evaluated inputs in definition order, so `mediaLiveOutput1` hid the On Demand
active-hours input because the column form that exports `emlOutput1_resType` is
declared later in the same card. The output then billed `price x 0`.

Inputs are now precomputed in dependency order, first the inputs that do not read a
form export, then the form, then the inputs that do, while saved values and summaries
still land in definition order.

| Row | Before | After native / live editor |
| --- | --- | --- |
| mediaLiveInput1, AVC SD input, 730 hours | 87.60 | 87.60 / 87.60 |
| mediaLiveOutput1, On Demand / AVC / Standard SD | 0.00 | 258.42 / 258.42 |
| mediaLiveOutput1, On Demand / AVC / Standard HD | 0.00 | 643.86 / 643.86 |

Receipt `receipts/w11-medialive-output.json`, fixture
`examples/w11-medialive-output.yaml`, screenshot
`receipts/screenshots/w11-medialive-output.png`. Link
`https://calculator.aws/#/estimate?id=6526867fbab2a5d04b52d807e996ad0804ad18dd`.
Native, rendered, and editor recompute are all 989.88 monthly, 0.00 upfront,
11,878.56 annual, mismatches `[]`.

## Defect 3: MediaConvert Basic tier failed on hidden Professional add-ons

Live deletes the hidden Professional dropdowns from state. Its concatenate component
skips an operand that is not present (`operands.forEach` at offset 2833461) and
`pricingComboV2` returns 0 when the label is absent
(`y.hasOwnProperty(a) ? y[a][o] : ... : 0`, the `Re` evaluator after offset 2989914).
`src/engine/template.ts` threw from `concatenate` and from `pricingComboV2` instead.

`concatenate` now skips absent operands, and `pricingComboV2` bills 0 when its
selector label is not a non-empty string. The price map still fails closed when the
mapping itself never loaded.

| Tier, 1,000 minutes | Before | After native / live editor |
| --- | --- | --- |
| Basic | error: `audioNormalizationAddOnPrice` needs `audioNormalizationAddOn` | 30.00 / 30.00 |
| Professional | 48.00 | 48.00 / 48.00 |

Receipt `receipts/w11-mediaconvert-tiers.json`, fixture
`examples/w11-mediaconvert-tiers.yaml`, screenshot
`receipts/screenshots/w11-mediaconvert-tiers.png`. Link
`https://calculator.aws/#/estimate?id=b20e1c7af1d4946c397a9ab2fb67ffb4bf03717e`.
Native, rendered, and editor recompute are all 78.00 monthly, 0.00 upfront, 936.00
annual, mismatches `[]`.

## WorkSpaces add-on

One extra receipt proves the fourth served WorkSpaces child. Receipt
`receipts/w11-workspaces-pools.json`, fixture `examples/w11-workspaces-pools.yaml`,
screenshot `receipts/screenshots/w11-workspaces-pools.png`. Link
`https://calculator.aws/#/estimate?id=a16e2608a3ca936bb0a062bcd4d98c627c160f65`.
Personal Monthly 33.00, Personal Hourly 55.25, Core Bundles 29.00, Core Managed
Instances 2,180.33, WorkSpaces Pools 1,767.50. Native, rendered, and editor
recompute are all 4,065.08 monthly, 0.00 upfront, 48,780.96 annual, mismatches `[]`.
`workSpacesPools` has no us-east-2 price map, so that row uses us-east-1.

## Ledger and coverage

Four new rows in `src/ledger.ts`: `w11-rds-sqlserver-pricing-use2`,
`w11-medialive-output-use2`, `w11-mediaconvert-tiers-use2`, and
`w11-workspaces-pools-use2-use1`. `npm run ledger` reports 44 rows, all with a
passing rendered receipt.

Static classes are unchanged: `clean` 438, `blocked:subtype` 3. Priority moved
P2 126 -> 125 and P3 284 -> 285 because the WorkSpaces parent is now fully proved.
Plan phase moved: `Done - ledger receipt` 122 -> 128, `Phase 1 - promote simulation`
1 -> 0, `Phase 1 - receipts` 314 -> 309. Runtime offline moved RDS for SQL Server
to `needs-input` in us-east-1 because its default form has no instance type; the
receipt uses us-east-2. Snowball's changed runtime labels come from the cache, not
from this branch.

## Verification

`npm run typecheck`, `npm test` (200 pass; 195 before, with five engine regression
tests added), and `npm run lint` pass. `npm run coverage -- --evaluate --offline`
regenerates the matrix, table, and queue. All `receipts/*.json` parse.

Five publishes were needed for the four receipts after one earlier SQL attempt hit
a browser flake and was replaced; that attempt created a link but no receipt. The
daily counter is shared with the other W11 worker.

## Found but deliberately not fixed

`exportTagsAsValue` is still not implemented in the column-form engine. RDS instance
rows declare `vCPU` and `Memory` tags, but the engine never writes them to
`extraValues`; the proxy and Insights cards fall back to their constant 2 vCPU. The
SQL receipt does not depend on it after the utilization fix, and implementing it
would change several column-form services, so it is left for a separate pass.

The MediaConvert parent still proves one of its two served children. This change
fixes `outputConfiguration1` on Basic and Professional; `outputConfiguration2` has
no receipt yet.

The SQL unbundled-licence path (`Unbundled Licensing: TRUE`) still depends on the
column-form `utilizationOut` export that the live editor drops. The receipt covers
License included with unbundled FALSE, which is the reported defect. A follow-up
should decide whether native should model the live form or the live editor for that
optional path.
