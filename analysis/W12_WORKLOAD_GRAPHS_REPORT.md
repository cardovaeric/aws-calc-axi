# W12: EC2 workload graphs and the cost-optimized mix

Branch `cardovaeric/w12-workload-graphs`, based on `main` at `f7d421d` (the merge
of the implementation; the first half of this report was written against
`b75f0e5`). Not pushed, not merged. This report records the live evidence, the
implementation, the receipt verdict rule, the allowlist and coverage delta, and
what is still failing closed. The generated trackers are regenerated here and
are stable on a second run.

## Live evidence

`analysis/bundle.js` (sha256 `adbd5f41de571332731f4900784216ad1e26b0473d17449e21e271d61f0ada9c`,
the live `.../static/js/bundle.js`). All offsets are byte offsets into that file.
Every value below was also produced by executing the live functions themselves
(a stubbed webpack module, not a re-read) and diffed against this engine.

| What | Offset |
| --- | ---: |
| Units JSON (`HOURS_IN_DAY`, `MINUTES_IN_HOUR`, `AVG_WEEKS_IN_MONTH` 4.345238095238095, `HOURS_PER_WEEK` 168, `HOURS_IN_MONTH` 730) | 114550 |
| Daily editor (`formatInitialState`, items, default Mon-Fri pattern) | 572586 |
| Consistent editor (`calculateWorkload("consistent", value)`) | 585071 |
| Weekly editor (`calculateWorkload("weekly", item)`) | 586709 |
| Monthly editor (`calculateWorkload("monthly", item)`) | 592617 |
| `calculateWorkload` value/display split | 598531 |
| `getConfigSummaryString` | 599252 |
| Workload `convertToSaveFormat` (receives `initialState`) | 602973 |
| Splitter module | 856514 |
| Daily splitter `a` | 856575 |
| Monthly splitter `s` | 858647 |
| Weekly splitter `c` | 859821 |
| Consistent splitter `l` | 861142 |
| Breakeven hours `h` | 861365 |
| Splitter entrypoint `sn.b` | 861633 |
| `getSelectedItem` (legacy table row) | 143454 |
| `calculateCosts` (breakeven into the split) | 143824 |
| `generateAdvancePricingValues` | 145130 |
| Break-even branch `y` (savings plans and cost-optimized) | 130785 |
| `pricingModel["cost-optimized"].cost = "monthlyCost"` | 137050 |
| Canonical plan-key list; fetch order builds `price` | 1358442 / 1360140 |
| Legacy `convertToSaveFormat` | 619721 |
| Legacy onChange summary | 619410 |
| Live rehydrate: workload shape / V1 labels / `We` | 3001757 / 3002234 / 3010722 |

### The value shapes

The workload value is two different shapes, and both are load-bearing:

- Runtime (`calculationComponents[id].value`, what the strategy maths reads in a
  session):

  ```json
  { "workloadType": "daily",
    "data": [{ "id": "...", "baseline": "1", "peak": "2", "hours": "8", "minutes": "30",
               "days": { "Monday": { "value": true, "disabled": false }, "...": {} } }],
    "selectedDays": ["Monday","Tuesday","Wednesday","Thursday","Friday"] }
  ```

- Saved (`convertToSaveFormat(t.initialState)` at 602973, so the display shape):

  ```json
  { "workloadType": "daily",
    "data": [{ "baseline": "1", "peak": "2", "hours": "8", "minutes": "30",
               "days": ["Monday","Tuesday","Wednesday","Thursday","Friday"] }],
    "selectedDays": ["Monday","Tuesday","Wednesday","Thursday","Friday"] }
  ```

`We` (3010722) turns the saved `days` array back into the `{day: {value: true}}`
map before the splitter runs. Consistent is a scalar string; weekly and monthly
save `{baseline:{value,isInError}, peak, days, hours, minutes}` unchanged.

The summary text is `getConfigSummaryString` (599252), which branches on
`isNaN(Number(data))` rather than on the pattern id. This reproduces:

- `Workload (Consistent, Number of instances: 1)`
- `Workload (Daily, (Workload days: Monday, Tuesday, Wednesday, Thursday, Friday, Baseline: 1, Peak: 2, Duration of peak: 8 Hr 30 Min))`
- `Workload (Weekly, Baseline: 1, Peak: 2, Duration of peak: 3 Day 0 Hr 0 Min)`
- `Workload (Monthly, Baseline: 1, Peak: 2, Duration of peak: 3 Day 0 Hr 0 Min)`

An empty daily array prints `Workload (Daily, Number of instances: )`, because
`Number([]) === 0`; that quirk is reproduced too.

### The hours maths per pattern

Constants are the live units JSON: `HOURS_IN_DAY` 24, `MINUTES_IN_HOUR` 60,
`AVG_WEEKS_IN_MONTH` 4.345238095238095, `HOURS_PER_WEEK` 168, `HOURS_IN_MONTH` 730.
`slot` is 1-based.

**consistent** (`l`, 861142): `reservedCount = Number(data)`,
`reservedHours = data * 730`, no on-demand hours. The breakeven is never compared.

**daily** (`a`, 856575), per spike pattern and per week day:

- `totalHours = round4(hours + minutes/60)` (the peak duration).
- `totalInstance = max(peak, baseline)`; the slot count is the max of that over all
  patterns.
- For every selected day: `slot <= baseline` bills 24 h; `slot <= totalInstance`
  bills `totalHours`; otherwise 0. If two patterns select the same day, the last
  pattern in `data` owns that day (the live `d[i]` assignment).
- `perWeek = round4(sum of the seven days)`, `perMonth = min(round4(perWeek *
  4.345238095238095), 730)`.
- `perMonth > breakeven` is reserved, otherwise on-demand (strict `>`; equality is
  on-demand). Counts increment by one slot; hours accumulate.

Default pattern (baseline 1, peak 2, 8h30m, Mon-Fri):
slot 1 = 5 x 24 = 120 h/week = 521.4286 h/month; slot 2 = 5 x 8.5 = 42.5 h/week =
184.6726 h/month. At breakeven 0: 2 reserved / 706.1012 h. At the live default
Compute Savings 3yr No Upfront breakeven 365: 1 reserved (521.4286) + 1 on-demand
(184.6726).

**weekly** (`c`, 859821):

- `duration = days*24 + hours + minutes/60` capped at 168.
- `peakMonthly = duration * 4.345238095238095`;
  `peakHours = (peak - baseline) * peakMonthly`.
- Baseline row: `baseline * 730` hours, reserved while `730 > breakeven`,
  otherwise on-demand.
- Peak row: `round4(peakHours)` hours; reserved while `peakMonthly > breakeven`.
  A zero-duration peak row has `type: ""` and is still added to the on-demand
  bucket (live reducer quirk).
- Counts add (`parseInt(count)` per row).

**monthly** (`s`, 858647):

- `duration` capped at 730; `peakMonthly = duration`; `peakHours = (peak -
  baseline) * duration`.
- Baseline row is always reserved; peak row is reserved while `duration >
  breakeven`.
- Counts **overwrite** (`ondemandCount = parseInt(count)`), they do not add. With
  baseline 1 / peak 2 / 3 days the final `reservedCount` is the peak row's 1, not
  2. This oddity is live and is asserted by a test.

For `standard`/`convertible` strategies the entrypoint returns only
`reservedCount`: consistent `Number(data)`, daily `max(Number(baseline) +
Number(peak))`, weekly/monthly `Number(peak.value) + Number(baseline.value)`.

### The cost-optimized mix

The legacy `ec2AdvPricingStrategy` (only declared by `eC2Next`) reads
`pricingStrategySelection` and builds the reserved price table for `cost-optimized`
(`getReservationTableProperties` default branch). `getSelectedItem` (143454) seeds
the selection with `{term:"1 Year", payment:"None", model:"No"}` when the previous
selection is nil/empty, then keeps a row only when
`!!isNil(row.model) || equals(row.model, "No")`. Standard rows carry `"No"`, so the
default row is **Standard 1 Year No Upfront** (not Convertible).

`calculateCosts` (143824) computes `breakeven = h(upfrontCost, onDemandRate,
effectiveHourlyRate, term)` (861365) and runs the splitter with that breakeven.
`generateAdvancePricingValues` routes `cost-optimized` to `y` (130785), which writes:

- `monthlyCost = reservedCount * 730 * (singleMonthlyCost / 730)`
- `onDemandCost = onDemandRate * workloadUtilization.onDemandHours`
- `upfrontCost = reservedCount * singleUpfrontCost`
- `totalInstanceHours = (reservedCount * 730 + onDemandHours).toFixed(0)`

and leaves `instanceSavingsCost` / `computeSavingsCost` at 0.
`pricingModel["cost-optimized"].cost` is `monthlyCost` (137050), which is why the
"Reserved instances cost" row reads it. `getCostOptions` adds
`onDemandRate * onDemandHours` to the reserved monthly for the service subtotal.

Saved shape (`convertToSaveFormat`, 619721) is
`{term:"1 Year", model:"standard", upfrontPayment:"None"}`. The strategy summary
(onChange, 619410) is `Pricing strategy (On-Demand and Reserved 1 Year  None upfront)`;
it is now written unconditionally, like the V2 component.

## What was implemented

- `src/engine/ec2.ts`
  - `normalizeWorkload` returns both live shapes (raw and saved/display), validates
    every field, accepts the saved daily shape, and fails closed on an unknown
    pattern or a missing field.
  - `workloadSummary` is the live `getConfigSummaryString`, including the
    `isNaN(Number(data))` branch.
  - `splitWorkload` implements all four graphs (and the reserved `reservedCount`
    shortcut) with the live rounding, strict breakeven comparison, weekly count
    accumulation, and monthly count overwrite.
  - `modelOfOption` is shared with the loader; `costOptimized` is a first-class
    model; `planOf` returns `standard / 1yr / No Upfront`.
  - `breakEvenValues` writes `monthlyCost` for cost-optimized and rounds
    `totalInstanceHours` to whole hours (`toFixed(0)`) like live `y` and `b`.
- `src/engine/inputs.ts`
  - The `workload` branch returns the raw value, saves the display shape, and
    writes the live summary for all four patterns.
  - Savings plans and the cost-optimized plan compute the breakeven from the
    selected row and pass it to the splitter.
  - V2 on-demand uses the utilization hours only for a `consistent` workload; a
    graph workload contributes the split's total hours, as live does.
  - The legacy `ec2AdvPricingStrategy` no longer fails closed on cost-optimized;
    its saved shape and summary follow live.
- `src/engine/ec2-loader.ts`: the explicit cost-optimized throw is removed and the
  shared option map replaced the local copy.
- `examples/ec2-workload-graphs.yaml`: one configuration per pattern (consistent,
  daily, weekly, monthly) on `ec2Enhancement`.
- `examples/ec2-cost-optimized.yaml`: the legacy cost-optimized plan on `eC2Next`.

## Tests

`tests/ec2.test.ts` (14 new or rewritten tests) asserts exact live numbers, so wrong maths fails:

| Proof | Test |
| --- | --- |
| Daily slots, strict breakeven, two-pattern day ownership | `daily spike traffic bills...`, `daily patterns combine...` |
| Weekly normalization and baseline/peak classification | `weekly traffic normalizes...` |
| Weekly count add vs monthly count overwrite | `weekly adds both row counts while monthly overwrites...` |
| Reserved `reservedCount` per graph | `reserved strategies take the pattern's peak instance count` |
| Saved/raw daily shapes, summary text | `the workload input saves the live display shape...`, `weekly and monthly workloads save...` |
| Display -> raw rehydration | `the daily display shape rehydrates to the raw shape` |
| Fail closed on malformed graphs / unknown pattern | `malformed graph workloads fail closed...`, `an unknown workload pattern fails closed...` |
| Cost-optimized plan, option map, saved shape, monthlyCost | `the option map knows...`, `cost-optimized mixes reserved and on-demand hours...`, `the legacy cost-optimized input prices...` |
| Cost-optimized missing rate | `cost-optimized fails closed when the reserved rate is missing` |

`npm run typecheck`, `npm run lint`, `npm test` (241 pass, including the five
receipt-verdict tests in `tests/publish-verdict.test.ts`) and
`npm run coverage -- --evaluate --offline` are clean.

## Receipt and live numbers

Published editor-oracle receipt: `receipts/w12-workload-graphs.json`,
https://calculator.aws/#/estimate?id=acd353800b0911484dfb6561cb763313c5ef2525,
screenshot `receipts/screenshots/w12-workload-graphs.png`. The render check is a
pass with no row mismatches. The receipt's top-level `verdict` is **`fail`**,
because the ledger rule is "render pass AND oracle pass" and the oracle failed on
the banner. `verdictReason` names both checks:
`oracle: monthly, annual; oracle banner: 8.51 vs service rows 8.53 (state total
8.53)`.

Publishing is a public mutation capped per UTC day. One link was used by this
work; the shared counter was 24/25 before it and 25/25 after. The counter resets
at 2026-12-01T00:00Z, about 19 hours after the last attempt, so a fresh publish
was not possible in this session: the attempt answered
`publish budget exhausted: 25/25 links today`. The same saved link was re-read on
2026-11-30T04:58Z and the banner was still stale (8.51), so this is recorded as a
live defect, not a transient, and no `src/ledger.ts` row was added.

| Pattern | Reserved hours | On-demand hours | Monthly |
| --- | ---: | ---: | ---: |
| consistent | 730 | 0 | 1.53 |
| daily | 521.4286 | 184.6726 | 2.31 |
| weekly | 730 | 312.8571 | 2.85 |
| monthly | 730 | 72 | 1.84 |
| total | | | 8.53 (102.36 / 12m) |

The live editor recompute was read from the editor's own redux state. For all four
services its `pricingStrategy.initialState.selectedResOption.workloadUtilization`
matched this engine digit for digit, including the daily `perMonth` table
(`521.4286 Reserved`, `184.6726 On-Demand`), the weekly baseline/peak rows
(`730 Reserved`, `312.8571 On-Demand`), the monthly rows (`730 Reserved`,
`72 On-Demand`), `breakeven: "365.0000"`, and `totalMonthlyCost` 1.53 / 2.31 /
2.85 / 1.84. Its recomputed estimate object also holds
`totalCost.monthly = 8.53` and those four `serviceCost` values.

The editor banner is internally inconsistent: its own four rows sum to 8.53, its
redux `totalCost` and `serviceCost` are 8.53, but the banner carries a stale 8.51
(and 8.51 x 12 = 102.12). Those are the only two oracle mismatches
(`monthly` 8.53 vs 8.51, `annual` 102.36 vs 102.12). This engine does not
reproduce the stale banner; doing so would make the estimate total disagree with
its own rows.

The receipt now records that evidence itself. `src/verify.ts` extracts the
running app's `totalCost.monthly` from the React tree when the editor recompute
runs (the same walk that found `pricingStrategy.initialState`), and
`finalizePublicationReceipt` in `src/commands/publish.ts` recomputes the banner
evidence from the recorded rows and applies the ledger rule. The migrated
receipt carries:

```json
"oracle": {
  "mismatches": [
    { "field": "monthly", "expected": "8.53", "actual": "8.51" },
    { "field": "annual", "expected": "102.36", "actual": "102.12" }
  ],
  "banner": {
    "bannerMonthly": 8.51,
    "serviceRowsMonthly": 8.53,
    "stateTotalMonthly": 8.53,
    "bannerMatchesServiceRows": false
  },
  "verdict": "fail"
}
```

`verdict` stays `fail` rather than gaining a new value such as `stale-banner`:
every consumer (the CLI exit code, `src/ledger.ts`, the coverage table) already
branches on the ledger's binary `pass`/`fail`, and a third value would silently
fall through them. The named reason lives in `verdictReason`; the banner numbers
live in `oracle.banner`. `publishOutput` now prints `render` (the DOM comparison)
and `verdict` (the ledger rule) separately, plus `verdictReason`,
`oracleMismatches` and `oracleBanner` when present.

Cost-optimized native figures (`eC2Next` advance estimate, us-east-2, t4g.nano,
daily default, standard 1yr No Upfront 0.0026/h, 30 GB gp3 + snapshot defaults):
monthly `13.90` = reserved share `1.898` + on-demand share `0.77562492` + EBS
`11.23`, upfront `0`. `eC2Next` has `calculatorNotification: ec2Down`, so there
is no live editor to be its oracle; this row is implemented and unit-tested but
not editor-proven.

## Allowlist and coverage delta

`scripts/coverage.ts` now lists `workload` and `ec2AdvPricingStrategy` in
`SUPPORTED_INPUT`, with the proving tests named next to them. The retired
`closedOptions` note is gone: nothing in these two rows claims a closed pattern
any more.

| Proof | Test |
| --- | --- |
| `input:workload` | `daily spike traffic bills...`, `daily patterns combine...`, `weekly traffic normalizes...`, `weekly adds both row counts while monthly overwrites...`, `reserved strategies take the pattern's peak instance count`, the workload input/saved-shape/summary tests, and the malformed-pattern fail-closed test |
| `input:ec2AdvPricingStrategy` | `the option map knows...`, `cost-optimized mixes reserved and on-demand hours...`, `the legacy cost-optimized input prices...`, `cost-optimized fails closed when the reserved rate is missing` |

Regenerated with `npm run coverage -- --evaluate --offline` (stable across a
second run):

| Cell | Before | After |
| --- | --- | --- |
| `ec2Enhancement` | 93/94, 98.9%, `blocked:subtype` on `input:workload` | 94/94, 100%, `clean` |
| `eC2Next` | 104/106, 98.1%, `blocked:subtype` on `workload` + `ec2AdvPricingStrategy` | 106/106, 100%, `clean` |
| blocked:subtype | 3 | 1 |
| clean | 438 | 440 |
| P0 / P2 / P3 | 31 / 123 / 287 | 31 / 123 / 287 |
| Plan phase | EC2 module 3, Done 133, Phase 1 certify 1 | EC2 module 1, Done 134, Phase 1 certify 2 |
| Receipt queue | 305 clean-unproven, P0 1 | 306 clean-unproven, P0 2 |

`windowsWorkloads` did **not** move: it still declares neither `workload` nor
`ec2AdvPricingStrategy` (it has its own `workloadsConditionalComponent`,
`workloadDropdown`, `workloadInstanceMath` and friends), so it stays 17/48,
35.4%, `blocked:subtype` on its own 24 subtypes. The extra queue row is
`eC2Next`: clean but with no live page and no ledger receipt, so it joins
`amazonEc2DedicatedHosts` in the P0 clean-unproven queue with its `ec2Down`
keep-native note. The only remaining `blocked:subtype` row is
`windowsWorkloads`.

No `src/ledger.ts` row was added for this receipt: it does not pass both tests.

## Remaining fail-closed surface

- Dedicated **Hosts** tenancy still fails closed (`dedicatedhost-calc` is not
  priced).
- A plan not selected at fetch time has no rate and fails closed with
  `MISSING_PRICE` (unchanged, by design).
- The legacy table row is modelled only at its live default (1yr / No Upfront);
  the spec cannot pick another row of the legacy table (pre-existing limitation).
- The split's live `utilization` display tables (`perDay` / `perMonth` rows for
  the modal) are not part of `Ec2WorkloadSplit`; only counts and hours are. If
  `windowsWorkloads` needs those tables, that is a follow-up.
- `selectedDays` is derived in week order when the spec does not pass it; live
  keeps the order the user checked the days. It is UI state only and does not
  change the maths.

## Deliberately not done

- No fresh publish: the UTC-day cap was reached (25/25) and resets about 19 hours
  after this session; raising `AWSCALC_MAX_PUBLISHES_PER_DAY` was not considered.
  The receipt therefore keeps the original link and a `fail` verdict instead of a
  passing replacement.
- No `src/ledger.ts` row for `p0-ec2-workload-graphs`; the ledger rule is not
  satisfied and a row would claim a pass that the evidence does not support.
- The cost-optimized example was not published because `eC2Next` is unserved
  (`ec2Down`).
- Existing receipts and examples were not modified beyond this task's receipt
  migration; the two example files and the receipt/screenshot are the only new
  evidence files.

## Reproduce the differential

The splitter module evaluates on its own with three stubs: `r(5)` is Babel's
`_objectSpread2` (a variadic `Object.assign` is equivalent here), `r(30)` is the
units JSON at 114550, and `r(43).b` is `{reserved:{label:"Reserved"},
ondemand:{label:"On-Demand"}}`. Extract the module whose source contains
`return h}))` and `AVG_WEEKS_IN_MONTH`, wrap it with `require.d` filling `exports`,
then call `exports.b(workload, strategy, breakeven)` and compare with
`splitWorkload`. `exports.a` is the breakeven helper. The cost-optimized fields are
proved the same way by extracting `y=(e,t,r)=>{...}` (130785) and calling it with a
`decimal.js` stub, the `pricingModel` table and a state whose
`selectedResOption.workloadUtilization` carries the split.
