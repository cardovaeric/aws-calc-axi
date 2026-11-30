# W36: the reuse hash covers the priced configuration, and the tracker says whether a pass can be re-read

Branch `cardovaeric/w36-reuse-hash` from `main` at `4398832` (386/386 green).

Two changes, in the order they were asked for: narrow the reuse guard to the
priced configuration, then publish the re-verifiability of every pass in the
tracker.

## 1. The guard: `pricedConfiguration`

`src/contract.ts` gains `PRICED_CONFIGURATION_VERSION` (2),
`pricedConfiguration(estimate)` and `pricedConfigurationHash(estimate)`.
`canonicalPayload` is gone; `assertSameConfiguration` in
`src/commands/publish.ts` compares the new shape and is exported so the rule can
be tested directly.

What the hash covers now: for every service row, `serviceCode`, `estimateFor`
(template), `region`, `version`, every `calculationComponent` (key order
normalised), `serviceCost`, and `subServices`; for every group, its member
services and groups, `groupSubtotal` and `totalCost`; plus the estimate's
`groupSubtotal`, `totalCost`, `support` (plan and its components) and `metaData`
(currency and locale stay - they decide the money). Costs are normalised so the
wire's omitted zero `upfront` cannot make two equal payloads differ.

What it no longer covers: the estimate `name`, `serviceName`, `regionName`,
`configSummary`, `description`, and a group's `name`. That is not a weaker
guard, because a re-read still diffs every rendered label against the link;
those fields cannot change what live bills, and hashing them was costing
re-verifiability for nothing.

Measured on the 131 ledger links, with `assertSameConfiguration` applied to the
live stored payload and a fresh build of each fixture (same population, same
day):

| guard | links that can be re-read | links refused |
| --- | ---: | ---: |
| old (whole saved payload, `main`) | 103 | **28** |
| new (priced configuration) | **131** | 0 |

The 28 are the audit's rows, and none of them differs in anything priced: 24
differ only in the estimate `name` (a fixture renamed after minting), 4 only in
a `serviceName` label (a trailing/leading space, or `&` where live stores
`&amp;`). 28 of 28 come back.

`publish --receipt` keeps a fast path (both hashes still match, no read) and
gains a fallback: when they cannot match - a v1 receipt, or a rename that moves
`specHash` - the link itself decides, through the same `assertSameConfiguration`
that guards `--reuse`. So a rename re-reads its own link instead of spending a
new one, and a changed component or price still posts.

Receipts now record `payloadVersion`. Absent means version 1, which nothing can
compare: a reader that sees no version must not treat a mismatch as a stale
payload.

### Proof the path works end to end

Two of the 28, re-read with no new link:

- `prep-b-04-use2-use1` (name-only): `verify <url> --expect examples/prep-b-04.yaml
  --oracle-editor --receipt receipts/prep-b-04.json` - `origin: existing-link`,
  render pass, oracle pass, same link `57a553c5fdf3`, now `payloadVersion: 2`.
- `w23-amazonQuickSight-children-use1-use2` (serviceName `&amp;`):
  `publish examples/w23-amazonQuickSight-children.yaml --oracle-editor --receipt
  receipts/w23-amazonQuickSight-children.json` - `origin: reused-receipt`, same
  link `9d133844638e`, render pass, oracle pass, now `payloadVersion: 2`. This is
  the fallback path: the receipt could not match on hashes and the link decided.

Both receipts are part of this branch; no other receipt moved and no link was
posted.

## 2. The tracker: `reverify`

`analysis/coverage-matrix.csv` and `analysis/COVERAGE_TABLE.md` gain a
`reverify` column beside `ledger_receipt`, derived in the same pass that builds
the table: every ledger fixture is built by the engine and compared with what
its receipt recorded (`reverifyState` in `src/ledger.ts`).

- `yes` - today's build still produces the receipt's payload;
- `stale` - it does not, so the pass cannot be re-read;
- `unchecked` - the fixture did not build in this run (not evidence either way);
- `unmapped` - proved by a receipt no ledger entry declares, so there is no
  fixture to rebuild;
- empty - no receipt at all.

Two sources in `reverifyState`, hashed first: a receipt that records
`payloadVersion` 2 is compared on the priced hash, exactly as reuse does. A
receipt minted earlier has no comparable hash, so its recorded money is
compared - the estimate total and each service's code, template, region, cost
and config summary. That path cannot see a quantity that leaves the price alone,
which is why the hash answers wherever it exists and every new receipt records
it.

The receipt queue gets the category the coordinator asked for:
`staleProofRows()` and a "Stale proofs - re-read, do not re-mint" section that
says the fix is a re-read of the recorded link (no link spent), not a publish.
A stale row is still `isProved` - it was proved when minted - so it stays out of
the publish queue and appears only there.

Numbers, `npm run coverage -- --evaluate --offline`:

| row state | rows |
| --- | ---: |
| `reverify=yes` | 434 |
| `reverify=stale` | 0 |
| `reverify=unmapped` | 2 |
| `reverify=unchecked` | 0 |
| no receipt | 5 |

436 rows read `ledger_receipt=yes`, and every one of them now carries a state:
the column cannot disagree with the proof rule. The 28 rows part 1 made
re-readable read `yes` because that is now true - their money never moved, only
their labels did, and the guard was the thing refusing them. What the column
catches is a row whose number moved, and `tests/reverify.test.ts` proves it with
the superseded Glue receipt: 537.80 with 25.00 on the DataBrew row, read against
today's build of 514.21 with 1.41, is `stale`.

Two rows need a follow-up that is not a receipt: `amazonRdsForOracle` and
`amazonRdsCustomForOracle` are proved by `receipts/rds-native2.json`, which no
ledger entry declares, so they read `unmapped` - a pass with no fixture behind
it in the ledger. Either the ledger declares that receipt with a fixture or the
row keeps saying it cannot be rebuilt.

`analysis/RECEIPT_QUEUE.md` is byte-identical: with no stale row the section is
absent, and the queue-sync test still passes against the committed file.

## Deliberately not done

- No re-mint of the 28. Part 1 returns them to re-readable without spending a
  link, and a fresh post would only re-prove the same figures.
- No receipt is re-read except the two above, which the task asked for to show
  the path end to end. The other 129 receipts still record version 1; their
  column value comes from the recorded-money comparison until someone re-reads
  them (which costs no link).
- `analysis/coverage-matrix.csv` and `analysis/COVERAGE_TABLE.md` are left
  uncommitted, as asked. `COVERAGE.md` is regenerated: it was stale on `main`
  (the Glue row still read 537.80 against the re-minted ledger, and the SES and
  prep-d-02 rows merged after the last regeneration were missing), which is the
  same defect this branch is about.
