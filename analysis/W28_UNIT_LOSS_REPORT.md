# W28: the unit a live rehydrator cannot find, and the row name live does not use

Branch `cardovaeric/w28-unit-loss` from `main` at `473c2fe`. Evidence: the saved
payload for `receipts/w23-amazonComprehend-children.json`
(`https://d3knqfixx3sbls.cloudfront.net/3fbed726a62a9d802c1760c43db2d0e6272b25f9`),
the live bundle `analysis/bundle.js` (sha256 `adbd5f41...`), and an audit of all
116 stored receipt payloads.

## 1. The unit loss

The payload saved for `comprehendCustomClassification` and
`comprehendCustomEntities` carried:

```
modelTrainingRunTime:     { value: 1, unit: "hours" }
modelTrainingRunTime_1:   { value: 1, unit: "hours" }
endpointActiveDuration:   { value: 12, unit: "hours" }
```

The field live reads is the same field we write, `calculationComponents[id].unit`.
The mismatch is the value, not the name. Live rehydration (`Me`,
`analysis/bundle.js` 2994600) does:

```js
t.initialState.selectedId = c;                          // c = saved unit
b = e.dropDownDuration.find(e => e.value === c);
const r = calculateDuration(e.label, s, b?.value, e.outputDurationUnit);
Ge(e, t, `${e.label} (${s} ${b?.label})`);
```

`dropDownDuration` for this input is `[{label:"seconds",value:"sec"},
{label:"minutes",value:"min"}, {label:"hours",value:"hr"}]`. `"hours"` is the
*label*, not a `value`, so `b` is `undefined`:

- the summary becomes `Model training run time (1 undefined)`;
- `calculateDuration(label, 1, undefined, "sec")` returns the raw `1` because the
  function starts with `if (!i || !o) return {durationValue: r || 0, ...}`
  (bundle 6853229). One hour was priced as one second;
- `endpointActiveDuration` 12 was priced as 12 seconds instead of 43,200.

`modelTrainingRunTime_1` and `endpointActiveDuration` also declare
`defaultDuration: "hours"` while their options are `hr|sec|min`. Live's
`_getDefaultOption` (bundle 490612) matches only option values and otherwise
takes `options[0]`, so a default left alone also saves `"hr"`. Our engine saved
the declared default verbatim, which is the same defect without an override.

## 2. Scope across services with units

The audit loaded every stored payload (116 receipts) and checked every saved
`unit` against the definition the live rehydrator looks it up in:

Every example build was scanned after the fix:

| subtype | unit-bearing components | live lookup | invalid before fix | invalid after fix |
| --- | ---: | --- | ---: | ---: |
| durationInput | 411 | dropdown option `value` | 16 | 0 |
| frequency | 380 | option `id` | 0 | 0 |
| fileSize | 334 | `<size id>|<frequency id>` | 0 | 0 |
| utilization | 34 | `UTILIZATION_DURATIONS` id | 0 | 0 |
| throughput | 3 | option `value` | 0 | 0 |

The separate audit of stored payloads fetched all 116 receipt links and checked
988 saved unit fields; it found the same 16, all duration inputs saved as
`"hours"`, in four fixtures:
Comprehend custom classification/entities (both cards plus the endpoint in each
service), `omicsWorkflows.Estimated_run_time_per_task`,
`amazonEmrOnEks.jobRuntime`, `amazonEmrServerless.EMR_Serverless_jobRuntime`,
and `amazonGameLiftStreams.StreamedPerDay`.

Three of those receipts pass today because the lost conversion does not move the
dollar result (`p1-w10-omics`, `p1-w10-selector-children`, `p1-w10-simple`). They
are "proved by luck": the oracle deliberately ignores summary text and the maths
happened to be insensitive to the seconds. Comprehend is the case where the same
defect changes the price.

## 3. The three figures on one page

From the receipt's editor recompute:

| figure | value | what it is |
| --- | ---: | --- |
| banner | 174.86 | live's recomputed total, `Object(_b.a)` over the whole estimate |
| visible row sum | 104.28 | 10 rendered rows of 12 |
| redux `totalCost` | 575.56 | the stored pre-recompute total |

The banner helper is `analysis/bundle.js` 873512:

```js
const a = e => Number(new Decimal(e).toFixed(2));   // per subtotal, not per service
const c = (subTotals) => subTotals.forEach(st => {
  if (st.costType === "Monthly") t.monthly += a(st.value);
  ...
});
```

So the banner adds each **priceDisplay subtotal** rounded to cents; a service row
adds its subtotals at full precision and rounds once. For one custom-label child
the two subtotals are 0.7508 and 0.5548, so the banner uses 0.75 + 0.55 = 1.30
while the row shows 1.31. Two children therefore put the banner 0.02 below the
rounded-row sum: 174.88 - 0.02 = 174.86. `prep-c-09-comprehend-use2` reproduces
the same 0.02 with fewer rows: banner 3.10, rows 3.12. `w12-workload-graphs`
shows the same per-subtotal effect.

The redux total is the stored estimate total, not a recompute result. In every
failing editor receipt it still equals the native total (575.56 here, 403.80 in
`prep-c-09`, 3863.33 in `w23-awsBackup-children`, 154.83 in
`w23-s3-children-use2`). It only looks right when nothing changed.

The remaining gap between the banner and the visible rows is the known 10-row
page cap: the banner includes Topic Modeling (40.60) and Event Detection (30.00),
which the table does not render. 104.28 + 40.60 + 30.00 = 174.88, again within
the 0.02 per-subtotal rounding.

Which figure is authoritative for a receipt:

- **Per-service rows** are authoritative for each service: they are the direct
  recompute output and the thing our expectation diffs.
- **The banner** is authoritative for the estimate total. It includes services
  the table paginates away, and it can differ from the rounded-row sum by cents
  by construction (per-subtotal rounding). Comparing it to the visible-row sum
  is only valid when every service is on the page.
- **The redux total** is never evidence for an editor recompute. It is the
  stored total from before the edit.

## 4. The fix

`src/engine/inputs.ts`, `durationInput`:

- an override is resolved to an offered dropdown option by exact value, then by
  label, then by the normalised time unit (so `hours`, `hour`, and `hr` all name
  `value: "hr"`), and the option's `value` is what goes on the wire;
- an override that names no offered option fails closed instead of writing a
  unit live cannot rehydrate;
- an absent override follows live's `_getDefaultOption`: exact `defaultDuration`
  match, otherwise `options[0]`.

`src/engine/service.ts`, `serviceRowName`:

- live discards the posted `serviceName` and rebuilds it as
  `definition.serviceName || estimateFor` (`Ae`, bundle 2975600);
- live's definition loader only registers catalog entries with
  `isActive === "true"` (`sI`, bundle 9289000), so an inactive saved service is
  rehydrated from a stub with no `serviceName` and its row is named by
  `estimateFor`, the template id;
- that is the expected name now: `amazonChime` (inactive) renders
  `amazonChimeClassesGroup`; `eC2Next` (inactive) renders `quickEstimate` and
  `advanceEstimate` even though its templates are titled "Quick estimate" and
  "Advanced estimate". Template titles never name a row.

Both defects are the same class: a payload field authored from our own
vocabulary (unit labels, catalog names) instead of the value live's rehydration
looks up (dropdown ids, definition-or-template id).

## 5. Comprehend before and after

Pricing in us-east-2: training 0.000833/s, inference 0.0005/unit, storage 0.5
per model, endpoint inference 9 IU x 0.0005/s.

Before, payload `unit: "hours"`:

- training 1 s = 0.0008 (4 dp), endpoint 12 s: 9 x 12 x 0.0005 = 0.054;
- AsyncCost 0.25 + 0.0008 + 0.5 = 0.7508, syncCost 0.054 + 0.0008 + 0.5 = 0.5548;
- service 1.3056 -> row 1.31 (receipt 1.31; 200.34 below native).

After, payload `unit: "hr"`:

- training 3,600 s = 2.9988, endpoint 43,200 s: 9 x 43,200 x 0.0005 = 194.40;
- AsyncCost 0.25 + 2.9988 + 0.5 = 3.7488, syncCost 194.40 + 2.9988 + 0.5 = 197.8988;
- service 201.6476 -> row 201.65, banner 3.75 + 197.90 = 201.65, same as native.

The estimate total returns to 575.56. The 10-row cap (visible rows 504.96) is a
separate fixture and is not changed here.
