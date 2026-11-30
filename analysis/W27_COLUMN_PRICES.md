# W27 - a price row can carry its amount in a named column

Original branch `cardovaeric/w27-column-prices`, off `main` at `5bc92d2`, merged as `bc58c49`.
Follow-up branch `cardovaeric/w27-followup`, off `main` at `e4e620e`, which already carries the
column rule and the W26 free-tier change. Checks on the follow-up branch: `npm run typecheck`,
`npm test` (351/351) and `npm run lint`. The tracker is not regenerated. Nothing is pushed or
merged.

Starting point: `receipts/w23-awsSnowball-children.json` (stored 3,073.00, editor recompute
6,272.00) and `receipts/prep-c-10-snowball.json` (stored 50,749.00, editor recompute 53,948.00).
Both gaps are exactly 3,199.00 on the same Snowball row.

## Bottom line

1. **Live reads a component-declared column before the `price` field.** The editor recompute is
   `n[resolvedKey] || n.price` (`analysis/bundle.js` offset 498506). The maths path resolves the
   same column and reads `map[meter][column]` (`analysis/bundle.js` offset 2991348). The key is
   `component.key`, or the selected value of `component.variableKeyId`, and defaults to `price`.
2. **Only `awsSnowball` uses the shape today.** Across 441 published service definitions, two
   `singlePricePoint` components declare `key` (both the 210TB child's job fees); twelve
   `pricingComboV2` refers declare a non-`price` `key`; four `pricingComboV2` refers declare
   `variableKeyId`. Every one of those components belongs to `awsSnowball` or one of its
   children. The price-file scan found no other service with a monetary column beside a
   placeholder.
3. **The fix is in the price resolver, not a fixture.** `priceFromRecord` in
   `src/data/pricing.ts` reads the declared column and falls back to `price` only when the
   column is absent or empty. `singlePricePoint` passes `component.key` /
   `component.variableKeyId` through it.
4. **Snowball's two job fees now match live:** the more-than-100TB row bills 3,200 (was 1), so
   the child is 6,272 (was 3,073); the up-to-100TB row bills 1,800 (was 1), so a one-device
   estimate is 4,872 (was 3,073). The prep-c-10 estimate becomes 53,948, exactly the editor
   recompute.
5. **The rehydration hypothesis is disproved, then the fixture that can tell the difference is
   published.** 6,272 = 3,072 data transfer + 3,200 job fee + 0 extra-day fee; the extra-day term
   is `(15 - 15) * 250 * 1`. The first fixture is non-discriminating because every saved input
   equals its default. The follow-up fixture `examples/w27-snowball-rehydration.yaml` saves 20
   days and 0 over-100TB devices, and live's editor recomputed exactly **6,122.00**, not the
   4,323.00 placeholder-bug number and not the 6,272.00 defaults-only number. That proves both
   that the saved values reached live and that live reads the `Job Fee` column.
6. **The composed path now uses the same rule.** `pricingComboV2` resolved a literal `key` but
   ignored `variableKeyId`; four Snowball `1YrJobFee`/`3YrJobFee` components use it. A 3-year
   storage-with-EC2 estimate now bills `3-Year Price` 38,325.00 (was 1.00), total 41,397.00.
   The composed scan is as narrow as the singlePricePoint scan: only Snowball declares a
   non-`price` column.

## 1. The live rule

The editor recompute, offset 498506:

```javascript
const p = "undefined" !== typeof l,
      {key: h, variableKeyId: m} = t.inputData;
let v = n[resolveKey(h, m)] || n.price;
```

`resolveKey` is at offset 498512:

```javascript
function (e) {
  const {key: r, variableKeyId: n} = e;
  if (!r && !n) return;
  let i = r;
  n && t[n] && (i = t[n].value?.selectedId || t[n].value);
  return i;
}
```

The maths path, offset 2991348 (and the helper `d` just above it at 2991007):

```javascript
d = (key, variableKeyId) => {
  let field = key || "price";
  return variableKeyId && !isMagicWord(variableKeyId)
    ? values.get(variableKeyId)
    : field;
};
// singlePricePoint
s = (pricingData?.[meter]?.[d(key, variableKeyId)]) || 0;
```

So the resolution order is:

1. if `variableKeyId` is declared and is not a magic word, the column is that component's
   selected value (the estimator defaults to `price` when no value is present);
2. otherwise the column is the literal `key`, defaulting to `price` when no key is declared;
3. the amount is the column's value. When the column is absent or empty, the editor falls back
   to `price`; the estimator has no `price` fallback and bills 0. The editor path is the receipt
   oracle, so the engine follows `column || price`.

`"0"` is truthy in JavaScript, so a zero in the declared column is a real zero and is not
replaced by the fallback.

## 2. The Snowball data

`ingestionservicesnowball-snowball.json` (published 2026-09-15), `US East (N. Virginia)`:

| Metered unit | `price` | `Job Fee` | `Extra Day Fee` | `Free Days` |
| --- | --- | --- | --- | --- |
| `ASV1FTY4NdrGlTw49fKaLIUdsMHXZBMVd2cD969Z4_M` (>100TB) | `1.0000000000` | `3200` | `250` | `15` |
| `tA56PiTm7QInuuskx7y_Ej61buG69UUmsSYOd5OR74Y` (<=100TB) | `1.0000000000` | `1800` | `250` | `15` |

The definition `snowballEdgeStorageOptimized210TbDataTransferOnly` declares
`"key": "Job Fee"` on both `singlePricePoint` components (`jobFee100TB`,
`jobFeemorethan100TB`). The old engine read `price`, so it billed 1.00.

Before/after, from `cost --full`:

| Case | Before | After | Live editor |
| --- | --- | --- | --- |
| >100TB job fee, 1 device, 15 days | 3,073.00 | 6,272.00 | 6,272.00 |
| <=100TB job fee, 1 device, 15 days | 3,073.00 | 4,872.00 | 4,872.00 |
| prep-c-10 total | 50,749.00 | 53,948.00 | 53,948.00 |

`w23-awsSnowball-children` becomes 47,304.00, exactly its editor recompute.

## 3. Scan: is it general?

Method (one-off, no new machinery): every distinct published flat metered-unit map with region
buckets in the local HTTP cache (`~/.cache/aws-calc-axi/http`, 2026-11-30), deduplicated by URL,
then every row in every region bucket. The cache also holds 229 PLC_2.0 metadata and
`primary-selector-aggregations` files; they are not flat price maps and are excluded.

- 439 distinct flat mapping files, 1,486,246 rows.
- 41 services carry at least one row whose `price` is exactly `1.0000000000`.
- Only five of them carry a populated non-price numeric column beside such a row:

| Service | Column(s) | Rows | What the columns are |
| --- | --- | --- | --- |
| `ingestionservicesnowball` | `Job Fee`, `Extra Day Fee`, `Free Days`, `1-Year Price`, `3-Year Price` | 394 | money and free days |
| `rds` | `vCPU` | 656 | instance shape |
| `appstream` | `vCPU`, `Memory (GiB)`, `GPU Memory (GiB)` | 84 | instance shape |
| `gamelift` | `vCPU`, `Memory` | 12 | instance shape |
| `es` | `vCPU`, `Memory (GiB)` | 3 | instance shape |

The four non-Snowball families are specification columns, not prices. A broader scan for any
populated column whose name looks like a price (`price|fee|cost|rate`) finds the namespaced
`PricePerUnit` attributes in `gamelift`, `deadline`, `computesavingsplan`,
`databasesavingsplans`, `workspaces` and `directconnect`. No flat pricing component binds those
as a `key`. The three definitions that mention them (`amazonWorkSpaces`, `workSpacesCore`,
`awsDirectConnect`) do so through PLC_2.0 `$overridePriceKeyWith`, which the column-form path
already implements.

Definition scan (441 published definitions):

| Declaration | Count | Services |
| --- | --- | --- |
| `singlePricePoint.key` | 2 | `snowballEdgeStorageOptimized210TbDataTransferOnly` (both `Job Fee`) |
| `pricingComboV2.refers[].key`, non-`price` | 12 | Snowball children (`Job Fee`, `Extra Day Fee`, `Free Days`) |
| `pricingComboV2.refers[].variableKeyId` | 4 | Snowball children (`1YrJobFee`, `3YrJobFee`) |

So the shape is general in the engine and Snowball-only in the published data today. The fix is
data-driven: any future definition that declares a column gets the rule without another change.

## 4. The fix

- `src/data/pricing.ts`: `priceFromRecord(record, column)` implements live's
  `column || price`. `PriceResolver.price` and `requirePrice` take an optional column, defaulting
  to `price`.
- `src/engine/pricing-engine.ts`: `priceColumn(component, get)` resolves
  `key` / `variableKeyId` with live's precedence. `singlePricePoint` passes it to
  `requirePrice`.
- `src/commands/pricing.ts`: the debug view passes the same column so it does not print the
  placeholder.
- `tests/column-price.test.ts`: 3200 and 1800, the 6272 total, absent/empty column fallback, a
  real zero in the column, a `variableKeyId` selection, and a loop asserting the placeholder is
  never preferred. Seven of the nine tests fail on `main`; the two that pass are the fallback
  cases, which the old engine already handled by accident.

## 5. Rehydration and payload shape

The SPA rehydrates each saved service by reading `calculationComponents[id]` and calling
`Me` per input (`analysis/bundle.js` offset 2992494):

- `numericInput` reads `r.value` directly (offset 2992707);
- `dropdown` reads the saved id string and rebuilds `{selectedId, selectedLabel}` (offset
  2993316);
- the saved shapes are `{value: <number>}`, `{value: <id>}` and `{value, unit}`, exactly what
  our `evaluateInput` writes and what live's own `convertToSaveFormat` writes (offset 486518).

The maths path runs against a pseudo-estimate built from the rehydrated
`calculationComponents` plus the inputs (`Le`, offset 2985231). The Snowball job fee is not
composed from the dropdown: `jobFee100TB` and `jobFeemorethan100TB` are fixed meters, multiplied
by `numberOfDevices_100TB = devices - over100TB` and by
`numberOfDevicesmorethan100TB_onDemand`, then summed. The saved payload for the 210TB row
carries `numberOfDays: 15`, `numberOfDevices_onDemand: 1`,
`numberOfDevicesmorethan100TB_onDemand: 1`, `snowBallDevice: "Snowball Edge Storage Optimized
210TB - Data Transfer Only"`, `storageAmount: {value: 100, unit: "tb|NA"}`. All are in the shape
live expects.

The first fixture is non-discriminating: 15/1/1 are exactly the definition defaults. If live
dropped every saved value it would still recompute 6,272. The 3,199 gap is entirely
`3200 - 1`; if the day count had been dropped, the 15-free-day term would still be zero.

The follow-up fixture `examples/w27-snowball-rehydration.yaml` saves values that differ from
every default: 20 days, 1 device, 0 over-100TB devices. The three candidate hypotheses give
three different answers:

| Hypothesis | Extra days | Job fee | Data transfer | Total |
| --- | ---: | ---: | ---: | ---: |
| old engine: saved values, placeholder `price` | 1,250 | 1 | 3,072 | **4,323** |
| fixed engine: saved values, `Job Fee` column | 1,250 | 1,800 | 3,072 | **6,122** |
| saved values dropped, definition defaults (15 days, 1 over-100TB) | 0 | 3,200 | 3,072 | **6,272** |

Published on 2026-11-30: <https://calculator.aws/#/estimate?id=ae19e1d17ba0746acf4b165eb803a283dd301387>
(`receipts/w27-snowball-rehydration.json`, screenshot
`receipts/screenshots/w27-snowball-rehydration.png`). The read-only render is 6,122.00 and the
`--oracle-editor` recompute is 6,122.00, with no mismatch and a matching banner (0/0/0). The
recomputed config summary says 20 days, 1 device and 0 over-100TB devices. Live therefore
produced the middle row: the saved values reached the editor and the column was read. It did
not produce 4,323 (placeholder) or 6,272 (defaults).

## 6. Composed meters

`pricingComboV2` had the same defect in its own read: it resolved a literal `refers[0].key`
but ignored `refers[0].variableKeyId`, then read `record[key] ?? price`. Four Snowball
components use `variableKeyId: "termSelect"` (`1YrJobFee`, `3YrJobFee`) to choose
`1-Year Price` or `3-Year Price`.

The fix uses the same `priceColumn` helper. Live's composed path is `record[column] || 0`
(offset 2991348): `price` is only the default when the refer declares no column, and a declared
but unresolved `variableKeyId` is 0, not `price`. Before/after on
`snowballEdgeStorageOptimizedWithEc2ComputeInstances`, 3 years, 1 device, 100 TB export:

| Case | Before | After |
| --- | ---: | ---: |
| job fee (`1YrJobFee`) | 1.00 | 38,325.00 |
| data transfer | 3,072.00 | 3,072.00 |
| upfront total | 3,073.00 | 41,397.00 |

The composed scan is equally narrow. Across 441 definitions, 312 `pricingComboV2` refers name
`price`; twelve name `Job Fee`, `Extra Day Fee` or `Free Days`; four name `variableKeyId:
"termSelect"`. All twelve and all four are Snowball. Across 439 flat price maps and 1,486,246
rows, the only `price: "1.0000000000"` rows with a declared combo column populated are
`ingestionservicesnowball`: 216 with `Job Fee`/`Extra Day Fee`/`Free Days`, 132 with the full
1-year/3-year family, and 46 with `Job Fee` alone. No other service has a composed meter with
this shape.

Tests: `tests/column-price.test.ts` has five composed-path cases (3-year, 1-year,
`variableKeyId` over a literal key, literal key, unresolved `variableKeyId` = 0). Five fail on
`e4e620e` and pass on this branch.

## 7. Found but not changed

- **41 services have a legitimate 1.00 price row.** They are not placeholders. Only Snowball
  pairs the 1.00 with a declared monetary column. The scan in section 3 is the evidence.
- **PLC_2.0 `$overridePriceKeyWith` is a separate, already-implemented path.** `amazonWorkSpaces`,
  `workSpacesCore` and `awsDirectConnect` name `workspaces:PricePerUnit`/`port:PricePerUnit`
  through column forms, not the flat resolver. Touching it was out of scope and unnecessary.
