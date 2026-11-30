# W19: three engine defects the preparation pass exposed

Branch `cardovaeric/w19-defects`, based on `main` at `0eb3a98`. Nothing published, nothing
pushed, nothing merged. Every live claim below is proved from `analysis/bundle.js` (the live
`.../42c3e45d-da28-4f7f-9043-598b787291c1/static/js/bundle.js`, sha256 `adbd5f41...`, re-fetched
2026-11-30, identical bytes) and the live data plane; every number was reproduced locally before
the code changed. `scripts/coverage.ts`, `src/ledger.ts`, `receipts/` and `examples/` were not
touched.

## 1. amazonLookoutForEquipment rejected its own declared input default

**Cause.** `Average_amount_of_data_to_be_ingested_per_month_per_asset` declares
`defaultOption {size: "gb", frequency: "month"}`, only a `dropDownSize` (`gb`), no
`dropDownFrequency`, and `outputFrequency: "NA"`. `src/engine/inputs.ts` read the declared default
straight into the selection (`gb|month`) and then validated it against the frequency list, which
only exists when `dropDownFrequency` or a non-`NA` `outputFrequency` does. The service therefore
threw on its own definition, and a preparation worker had to send `gb|NA` in the fixture.

**Live behaviour.** Live builds the option list *first* (`y`, bundle 2177350): with no
`dropDownFrequency` every option is `<size>|NA` (`gb|NA` here). `_getDefaultOption` (bundle
2177602) then looks the default up in that list and falls back to the first option:

```js
if (t) { const e = "".concat(t.size, "|").concat(t.frequency || "NA"); return r.find(t => t.id === e) || r[0] }
```

`gb|month` is not in the list, so live selects `gb|NA` and prices. The live figure at defaults
(us-east-1, the only region the calculator offers this service in) is **185.78 USD/month**:
12 training hours x 0.24 + 2 GB ingested x 0.20 (one-time) + 1 asset x 730 hours x 0.25
(`lookoutequipment` USD price file, US East (N. Virginia)).

**Fix.** `src/engine/inputs.ts` now builds the same option list (`<size>|<frequency>` pairs, or
`<size>|NA` when there is no frequency dropdown) and resolves `defaultOption` against it, falling
back to `options[0]`. The frequency validation for *user* overrides is unchanged, so
`{unit: "gb|month"}` still fails closed (`tests/engine-edge.test.ts`, existing test). Scanning all
452 `fileSize` components in the 441 live definitions, this changes exactly this one definition.

**Before/after.** `aws-calc-axi cost` of an estimate with this service at defaults:

- before: `error: invalid value for "Average_amount_of_data_to_be_ingested_per_month_per_asset"
  ... frequency "month" is not supported by this input`
- after: monthly **185.78**, upfront 0, total12m 2229.36

us-east-2 still fails closed with `no price for metered unit "Machine Learning Hourly cost for
training"`, which is a genuine data gap: the live catalog does not offer this service in us-east-2
either (`visible_use2: no` in `analysis/coverage-matrix.csv`).

**Test.** `tests/engine-edge.test.ts` - "a fileSize default naming an unoffered frequency resolves
like live" (asserts the value, the saved `gb|NA` wire unit and the summary).

## 2. awsSnowball priced its device line at 0.00

**Cause.** The Upfront card builds its meter as
`concatenate(snowBallDevice, typeSelect, termSelect, dimensionMeasures)` and rewrites it to
`Yearly_104`/`Yearly_52`. `dimensionMeasures` (and `dimensionMeasuresMonthly`) is a hidden
dropdown with `defaultDropDownItem: ""` and a single option, `vcpu104`. `src/engine/inputs.ts`
treated the empty string as a declared selection (`??` instead of a truthiness test), so the
dropdown produced no value, `concatenate` skipped it, the meter became
`Snowball Edge Compute Optimized with EC2 Compute Instances11Year Price`, the `replace` never
matched, and `pricingComboV2` read a meter that does not exist. Live's `pricingComboV2` bills an
absent meter as 0, so the device line silently showed 0.00.

**Live behaviour.** `_getDefaultOption` (bundle 487319) tests the field for truthiness -
`if (t) return options.find(...) || options[0]` - so `""` falls through to `options[0]` exactly
like a missing key. The meter the engine now composes is `Yearly_104`, and the live price file
`ingestionservicesnowball/USD/current/ingestionservicesnowball-snowball.json` carries it for
US East (Ohio): `price: "37960.0000000000"`. The definition's chain is
`priceYearly = numberOfDevices_upFront x upfrontPriceyearly` = 1 x 37,960, and `DisplayPrice`
reads it with `costType: "Upfront"`. Live therefore charges **37,960.00 USD upfront for the
device line**, plus the export line.

**Fix.** `src/engine/inputs.ts`: the declared dropdown default is only used when it is truthy, so
the empty string falls through to the first option (and `noDefaultItem` still keeps the dropdown
empty). The same truthiness rule already lived in `src/engine/ec2-loader.ts`; `inputs.ts` now
agrees with it and with live. Only 11 dropdowns in all 441 definitions declare `""`, and a full
defaults sweep of every definition in both regions moves only these three services:
awsSnowball (this fix), amazonDocumentDB (summary gains `Number of vCPUs per Node ... (2)`, the
price is unchanged) and awsDrsRecoveryReplication (`ebsVolumeCostType` now selects `avg`, which
live also picks, and the default price is unchanged).

**Before/after** (`examples/prep-a-10.yaml`, us-east-2, Snowball Edge Compute Optimized):

- before: `DisplayPrice Upfront 0`, `dataTranCost Upfront 3`, service upfront **3**
- after: `DisplayPrice Upfront 37960`, `dataTranCost Upfront 3`, service upfront **37,963**

**Tests.** `tests/engine-edge.test.ts` - "an empty declared dropdown default selects the first
option, like live" and "the Snowball device meter composes from the hidden dimension default"
(concatenate -> replace -> `pricingComboV2` -> multiplication -> `priceDisplay`, asserting
`Yearly_104`, 37,960 and the upfront subtotal).

## 3. windowsWorkloads `conditionalCheckboxes`: the handler existed, its visibility did not

The task's premise came from `analysis/COVERAGE_TABLE.md`, which still says windowsWorkloads
supports 17 of 48 components and lists `conditionalCheckboxes` as missing. That row is stale:
`conditionalCheckboxes` was implemented in `8057872` (the last wave, see
`analysis/W14_WINDOWS_WORKLOADS_REPORT.md`), and the tracker is only stale because
`scripts/coverage.ts` keeps its own `SUPPORTED_INPUT` list, which does not name the
windowsWorkloads subtypes. That file belongs to another worker this wave.

The handler was also **wrong**, which the stale row hid. `resolveCheckboxValues` /
`defaultLicenseState` computed every option's visibility from the *pre-override* answers and then
applied overrides, so an option that the answers no longer offer kept its prechecked or
overridden value.

**Repro.** `bringSQLLicense: false` (so Software Assurance is not offered) failed closed:

```
error: "no tenancy option matches these licence answers
({"bringWindowsLicense":false,"bringSQLLicense":false,"haveSoftwareAssurance":true,...});
live renders no tenancy choice"
```

**Live behaviour.** Live renders one checkbox per option (`Hn`, bundle 648241) and recomputes
`visible` from the referer's current answer; `Vn` (bundle 646167) forces a hidden option to
`null` (`onVisibilityChange(null)`) and only applies `prechecked` while it is visible. The
container (`Wn`, 647702) saves `{checkedStates}` (`Gn`, 647020) with those `null`s, and the tenancy
matcher (`Zi`, 682880; `$i`, 682447) treats a `null` refer as falsy for a condition that does not
mention it. With `bringSQLLicense` unchecked, `haveSoftwareAssurance` is therefore `null`, the
shared option's empty condition list matches, and live prices shared tenancy with
license-included Windows Server and SQL Server.

**Fix.** `src/engine/windows-workloads.ts` resolves the checkbox answers to the same fixed point
live settles on: visible options take the override or `prechecked`, hidden options are `null`, and
the visibility test is re-evaluated until nothing changes. `WindowsLicenseState` carries the raw
`checkedStates` map, so the tenancy matcher sees `null` where live sees `null`.
`defaultLicenseState` and the `conditionalCheckboxes` handler in `src/engine/inputs.ts` share that
one resolver, so the saved components match live (`{checkedStates: {bringSQLLicense: false,
haveSoftwareAssurance: null}}`, `haveSoftwareAssurance: {value: null}`). A *checked* answer for an
option the answers hide fails closed (`VALIDATION_ERROR`) rather than silently switching the
tenancy: live cannot hold that answer at all.

**Before/after.** A shared-tenancy estimate with `bringSQLLicense: false`, 2 x 8 vCPU/32 GiB
license-included: before, the error above; after, monthly **1040.32** (880.32 Standard Reserved
instances + 160 gp3 storage), upfront 0. The saved components now include
`haveSoftwareAssurance: null` instead of `true`.

**Tests.** `tests/windows-workloads.test.ts` - "unchecking SQL BYOL hides Software Assurance and
keeps shared tenancy" (state, `checkedStates` and `resolveWorkflow` = shared), "a checked answer
for an option the licence answers hide fails closed", and "the licence cards save a hidden
checkbox as null, like live" (through `evaluateTemplate`).

## Gates

`npm run typecheck`, `npm test` (277 pass), `npm run lint`, and
`npm run coverage -- --evaluate --offline` all pass. The regenerated
`analysis/coverage-matrix.csv` / `analysis/COVERAGE_TABLE.md` /
`analysis/RECEIPT_QUEUE.md` are left uncommitted; the only matrix change is
amazonLookoutForEquipment's runtime columns `error,error` -> `ok,missing-price`. Every
`examples/*.yaml` estimate was priced before and after the change; the only numeric differences
are the two fixes above.
