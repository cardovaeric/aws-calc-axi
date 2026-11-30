# W43 - windowsWorkloads saved payload now matches live, and live recomputes it

Branch: `cardovaeric/w43-windows-save-format`, off `main` at `585976b`.

## Verdict

Both surfaces rehydrate from the engine's payload and the live editor recomputes
them instead of echoing the posted cost or failing:

| Surface | Live link | Read-only | Editor recompute | Row status | Config summary |
| --- | --- | --- | --- | --- | --- |
| shared (300.08 reference config) | https://calculator.aws/#/estimate?id=d02e93d2bff1be9fbdf91566bd4376e2f893554e | 300.08 USD / 3,600.96 USD annual | 300.08 USD, state total 300.08 | `-` | `EC2 Windows LI with SQL Server Standard BYOL (m7i-flex.xlarge x 1), EBS gp3 (1 volume, 1000 GiB)` |
| dedicated (6,153.90 reference config) | https://calculator.aws/#/estimate?id=0d1aed4eccb8023e445f30afc5914b24a819a0fa | 6,153.90 USD / 73,846.80 USD annual | 6,153.90 USD, state total 6,153.90, banner = own rows | `-` | `EC2 Windows BYOL with SQL Server Standard LI, M6A Dedicated Host (1), C5D Dedicated Host (1)` |

Both config summaries are byte-identical to the ones live itself stored in the
reference payloads (`receipts/probes/w42-windows-save-format.json`).

The editor oracle is a real recompute, not an echo. Posting each built payload
again with `serviceCost.monthly` deliberately replaced by `1.00`:

| Surface | Wrong-cost link | Read-only page | Editor after `Update estimate` |
| --- | --- | --- | --- |
| shared | https://calculator.aws/#/estimate?id=09a6e143bf4b410ecdae2dcefb7c60f4745f89fd | 1.00 USD | 300.08 USD, status `Cost updated`, state total 1 |
| dedicated | https://calculator.aws/#/estimate?id=43fc677bdde949947034698f38a31b65f4b844e2 | 1.00 USD | 6,153.90 USD, status `Cost updated`, state total 1 |

That is the D-040 check from the probe: the read-only page echoes the stored
cost, the editor rebuilds it from `calculationComponents`.

## Method

1. Fetched live's two saved payloads from the retrieve endpoint
   (`.../7512ec0c...`, `.../8681331f...`). They are now kept as fixtures:
   `tests/fixtures/windows-workloads-live-shared.json` and
   `tests/fixtures/windows-workloads-live-dedicated.json`.
2. Built the same two configurations through the engine and diffed the saved
   service JSON against live's after every gap, normalising only the ids live
   mints per save (card id, volume id) and JSON key order.
3. Read the save/format code in the live bundle (sha256 `adbd5f41...`):
   `handleAddService` 8965450 (save builder), the per-component
   `convertToSaveFormat` methods, and the config-summary generator at 404871.

## The seven gaps

| Gap | Before | After (live's shape) |
| --- | --- | --- |
| 1. both pricing strategies | shared saved only `pricingStrategy`, dedicated only `pricingStrategyDedicatedHosts` | both keys on both paths; the hidden component is resolved from its own definition/overrides in `prepareWindows`, not copied from the visible one |
| 2. `dhRecommendationWorkflow` | dedicated only, `{value}` only | both paths. shared: `subType: "workflowInstruction"`, `uploadedFile: null`, empty maps. dedicated: `subType: "uploadTable"`, `uploadedFile: {}`, `allText` = the uploaded CSV with no trailing newline, `machineSpecs` with the job's fields |
| 3. maths `subType` | `workloadInstanceMath`/`workloadStorageMath` were `{value}` | `{subType, value}` on both; the dedicated path saves empty `value: {}` for both because live keeps the entries after the shared card disappears |
| 4. numbers vs strings | numbers for quantity, cpuInput, memoryInput, instanceMath quantity/vcpus, storage volumeSize | strings, as live's text inputs hold them. Also `machineSpecificationSqlPassiveNode` (`"0"`) and the job's `machineSpecs.vCPU`/`memoryGiB`, which live's payload also carries as strings |
| 5. dropdowns | `{selectedId, selectedLabel, ...}` objects | plain id strings: `"windows-li"`, `"std-byol"`, `"4"` (the runtime value is unchanged; only the save format is live's) |
| 6. cost table | our names were already `dhCostTableAllItems`/`dhPricingMap` but without `subType`, and the map was an object | both carry `subType: "dedicatedHostsCostTable"`; `dhPricingMap` is live's array of `[family, {hourly, upfront}]` entries (`[["m6a",...],["c5d",...]]`). No `DedicatedHostsCostTable`, `sqlSummary`, `windowsSummary`, `sqlLicenseSummary`, `tenancyWorkflow`, `instanceTypeSearch` or null purchase-date components are saved |
| 7. config summary | per-component dump on shared, `Pricing strategy (...)` on dedicated | live's own sentence, generated from the saved components exactly as the bundle does (grouped by licence/instance, then the EBS volume totals; dedicated uses the licence pair plus one line per recommended host) |

Structurally, the shared payload now differs from live's only in the per-save
volume id. The dedicated payload differs only by the hidden machine-card
components live happens to keep from its own card mount (see below).

## Where matching live meant keeping something odd

- **The SQL BYOL core sentence never renders.** Live's generator adds
  `SQL Server BYOL (N cores)` when a machine is SQL BYOL and its passive-node
  component has no state, but it reads `initialState.value`, where the stored
  `"0"` is a truthy string. Live's own reference payload therefore has no core
  sentence even though it is SQL BYOL. The generator mirrors that truthiness, so
  we match the payload rather than the tidier output.
- **`sqlServer` can be `no-sql`.** For a machine whose licence answers include
  no SQL licence, live's instance maths saves `no-sql` and the summary drops the
  SQL phrase (`EC2 Windows LI (m7i-flex.2xlarge x 2)`). That is live's spelling,
  not the dropdown label.
- **Two different volume sizes for one volume.** `machineSpecificationStorage`
  saves `volumeSize` as a string (`"1000"`) but `workloadStorageMath` saves it as
  a number (`1000`). Both are live's, and both are matched.
- **`dhPricingMap` is an object in the engine and an array of pairs on the wire.**
  Live holds a `Map`; JSON.stringify of a `Map` is `{}`, so its save conversion
  writes `Array.from(map.entries())`. The engine keeps its keyed record and only
  converts at save.
- **`allText` is re-parsed by live on load.** It must not end with a newline:
  live splits on `\n` and calls `toUpperCase()` on the blank final row, which is
  the `Sorry, something went wrong` crash in the probe. The engine strips
  trailing newlines from a CSV upload and serialises a structured upload to the
  same six-column text. Covered by tests in `tests/dedicated-hosts.test.ts`.
- **Live saves the hidden machine card on dedicated.** Its payload keeps
  `machineSpecificationDescription`, `machineSpecificationStorage`, the OS/SQL
  dropdowns (null), `cpuInput`, `memoryInput`, quantity, passive node, optimize
  vCPUs and the instance choice, all at the card's defaults, even though
  `sharedTenancy.value` is `[]`. The engine does not save those; live's
  rehydration expands the machine card from `sharedTenancy.value`, so on
  dedicated it never reads them. This is the one remaining structural
  difference and it is inert for the render and the recompute above.

## Checks

- `npm run typecheck`, `npm run lint` clean.
- `npm test`: 450 pass, 1 skipped (was 445 pass, 1 skipped at `585976b`).
- `npm run coverage -- --evaluate --offline`: 441 rows, `clean=441`; the matrix
  files were regenerated but are unchanged in git.
- Payload fixtures hold live's own saved services, and a test feeds live's
  components through the engine's config-summary generator and requires an
  exact string match on both surfaces.

## Not proved here

- No receipt was written and the ledger/tracker were not touched (out of this
  task's scope). The links above are the evidence a receipt can be minted from.
- The 12,668.42 SQL-BYOL dedicated configuration was not re-published in this
  session; the 6,153.90 Windows-BYOL reference configuration was.

## Follow-up: the two links are now receipted

The published links had no matching fixture on disk (the existing
`examples/windows-workloads-*.yaml` build 980.32 and 12,668.42). Two fixtures now
build exactly what live recomputed, and both links were re-read from the
fixtures with `verify --receipt --oracle-editor`, without publishing anything:

| Receipt | Fixture | Figure | Origin | Editor recompute |
| --- | --- | --- | --- | --- |
| `receipts/w46-windows-workloads-shared.json` | `analysis/fixtures/windows-workloads-live-shared.yaml` | 300.08 USD | `existing-link` | 300.08 USD, row status `-`, state total 300.08 |
| `receipts/w46-windows-workloads-dedicated.json` | `analysis/fixtures/windows-workloads-live-dedicated.yaml` | 6,153.90 USD | `existing-link` | 6,153.90 USD, row status `-`, state total 6,153.90, banner = own rows |

Both are ledger rows (`w46-windows-workloads-shared-use2`,
`w46-windows-workloads-dedicated-use2`) and both receipts verify against the
current build (`reverify: yes`); the tracker row reads `Done - ledger receipt`.
The dedicated re-read rebuilt the 6,153.90 layout from the fixture (running the
`WSPCDedicatedHost` job again) and matched the stored payload hash, so the saved
host layout and the job output agree. The upload fixture uses the `|-` block
scalar (no trailing newline), because live re-parses `allText` on load.

## The dedicated orphan machine-card components

Live's own saved dedicated payload carries the ten hidden machine-card
components (description, storage, both dropdowns as `null`, instance choice,
cpu, memory, quantity, passive node, optimize vCPUs) at the card's defaults even
though `sharedTenancy.value` is `[]`; our payload does not, and that absence is
deliberate rather than a stray component on our side - live rebuilds the machine
card from `sharedTenancy.value` and never reads them on a re-read, which the
receipts above demonstrate.
