# W30: the fileSize unit live cannot rehydrate

Branch `cardovaeric/w30-filesize-unit` from `main` at `565d3da`. Evidence:
`receipts/prep-d-02.json` (editor recompute 900.11 against native 923.12) and
the live bundle `analysis/bundle.js` (sha256 `adbd5f41...`).

## 1. The two fileSize shapes

The receipt's stored payload for `awsIoTAnalytics` carried:

```
Data_generation_by_each_device: { value: 100, unit: "kb|NA" }
Data_queried_per_month:          { value: 100, unit: "gb|NA" }
Data_scanned_per_query:          { value: 1,   unit: "gb|NA" }
```

The third input is the control: it kept its unit and its price. The difference
is the component, not the saved string:

| input | `dropDownFrequency` | live option ids |
| --- | --- | --- |
| Data generation by each device | `month` | `kb|month`, `mb|month`, `gb|month` |
| Data queried per month | `month` | `kb|month`, `mb|month`, `gb|month` |
| Data scanned per query | absent | `mb|NA`, `gb|NA`, `tb|NA` |

Live builds the option list first (`y`, bundle 2177350): with no frequency
dropdown it appends `|NA`; with a frequency dropdown it builds the full
`<size>|<frequency>` cross product. Rehydration (`Me`, bundle 2995311) finds
the saved `unit` by exact id over that list:

```js
const r = y(e.dropDownSize, e.dropDownFrequency);
b = r?.find(e => e.id === c);          // c = saved unit
const n = b?.id;
if (n) {
  t.initialState.selectedId = n;
  m = calculateFileSize(s, u, r[0], r[1], i).value;
  t.value = m;
}
```

When the lookup misses, `b` is undefined, `t.value` is never assigned, and the
summary still prints `${value} ${b?.label}`. That is exactly the observed
`100 undefined`, and the missing value prices as absent: raw data storage
23.00 becomes 0 while query scanning (the control) keeps 0.63.

## 2. The fix

`src/engine/inputs.ts`, `fileSize`:

- an override is resolved to an offered live option id before it is saved.
  Size is matched by id, lowercased id, or label; frequency by id, lowercased
  id, or label;
- a bare size or an `NA` frequency on a component that offers a frequency
  resolves to that component's default frequency, so `kb|NA` on a monthly
  input saves `kb|month`;
- an exact offered id is kept untouched, so `gb|NA` on the control stays
  `gb|NA`;
- a frequency the component does not offer still fails closed with the existing
  `frequency "..." is not supported` error.

The engine-facing value is unchanged: it already converted the entered amount
with the requested size and frequency. Only the wire unit changes.

## 3. The discriminator test

`tests/filesize-unit.test.ts` evaluates one template holding the monthly
`Data_generation_by_each_device` input and the `NA`-frequency
`Data_scanned_per_query` control, with overrides `kb|NA` and `gb|NA`.

It asserts:

- monthly saves `kb|month`, and `kb|month` is in the ids live rebuilds from
  that component's dropdowns;
- control saves `gb|NA`, and `gb|NA` is in the ids live rebuilds from its own
  dropdowns. A fix that forces every fileSize onto a frequency fails here;
- both engine values are converted (100 KB = 9.5367432e-7 GB, 1 GB =
  9.765625e-4 TB), so neither is undefined;
- the summaries read `100 KB per month` and `1 GB`.

## 4. Before and after for the three inputs

| input | saved before | live before | saved after | live after |
| --- | --- | --- | --- | --- |
| Data generation by each device | `{100, kb|NA}` | `100 undefined`, value absent | `{100, kb|month}` | 9.5367432e-7 GB/month, `100 KB per month` |
| Data queried per month | `{100, gb|NA}` | `100 undefined`, value absent | `{100, gb|month}` | 100 GB/month, `100 GB per month` |
| Data scanned per query | `{1, gb|NA}` | 9.765625e-4 TB, `1 GB` | `{1, gb|NA}` | 9.765625e-4 TB, `1 GB` |

Native `awsIoTAnalytics` stays 23.637176 -> 23.64, made of raw data
23.002412 plus query scanning 0.634764. The editor's 0.63 was only query
scanning because the raw-data value was never rehydrated. Once the payload is
re-minted, the editor recompute should restore the 23.64 row and the 923.12
estimate total.

## 5. Other unit-bearing input classes

Audit of all 137 stored receipt payloads (602 service entries) against the
component definition live rehydrates from:

| subtype | saved units | live lookup | invalid |
| --- | ---: | --- | ---: |
| durationInput | 417 | `dropDownDuration[].value` | 6 (stale receipt, engine already fixed) |
| fileSize | 430 | `<size id>|<frequency id>` over `dropDownSize` x `dropDownFrequency` | 2 (this fix) |
| frequency | 393 | `options[].id` | 0 |
| throughput | 12 | option `value` | 0 |
| utilization | 39 | `UTILIZATION_DURATIONS` id | 0 |
| dataTransferV2 rows | 81 | row `tb_month` unit | 0 |

The six duration hits are all `prep-c-09-comprehend-use2`: both Comprehend
cards' `modelTrainingRunTime`, `modelTrainingRunTime_1` and
`endpointActiveDuration` still carry `"hours"`. The engine saves `"hr"` since
the W28 fix; that receipt predates the re-mint and is not a new defect. The two
fileSize hits are this report's inputs; no other stored payload has a unit live
cannot read.

The same audit over every current example build (160 fixtures, 1610 saved
units: 544 frequency, 521 fileSize, 492 durationInput, 39 utilization, 14
throughput) found 0 invalid units. A static scan of all 442 cached definitions
found no frequency, throughput or utilization default outside its live lookup;
the only fallbacks are the already-handled Lookout fileSize default and the
Comprehend duration defaults.

Across all 160 example builds, this fix changes exactly two saved components,
both in `examples/prep-d-02.yaml`:

```
awsIoTAnalytics Data_generation_by_each_device  100 kb|NA -> 100 kb|month
awsIoTAnalytics Data_queried_per_month          100 gb|NA -> 100 gb|month
```

No other service's saved value and no example's monthly total changes.
