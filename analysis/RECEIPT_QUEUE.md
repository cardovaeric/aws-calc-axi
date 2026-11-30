# Receipt queue

Clean tracker rows with no proof, in the order to work down them.

Generated from `analysis/coverage-matrix.csv` by `scripts/receipt-queue.ts`.
`npm run coverage` rewrites it in the same pass that builds the matrix;
`npm run receipt-queue` rebuilds it from the committed matrix alone.
There is no timestamp on purpose: regenerating when nothing changed leaves no diff.

## What is queued

- **1** clean rows have no proof at all. They are the queue below.
- **0** clean rows have a stored simulation as their only proof.
  They are listed separately under "Phase 1 - promote simulation": the fix is a
  per-service editor recompute, not another stored render of the same batch.
- Rows whose `next_action` says **no live page** are not queued: the calculator's
  `#/addService` route no longer renders them (a stale `isActive=false` catalog
  entry, or a service that redirects to another form), so the research probe is
  their ceiling. See `analysis/FINDINGS.md` section 25.
- Everything else is either not statically clean (an engine or tracker task, not
  a receipts task) or already proven by a ledger receipt.

| Priority | Queued |
| --- | ---: |
| P0 | 1 |
| P1 | 0 |
| P2 | 0 |
| P3 | 0 |
| all | 1 |

## Ordering

1. **Priority** - `P0` before `P1` before `P2` before `P3`.
2. **Services before selectors** - a selector can only be proven through its
   children, so proving the child first is the only order that works.
3. **Fewest components first** - a receipt is one row of ledger evidence whatever
   its size, so the cheapest rows land first.
4. **Service code** - makes the order total, so the file regenerates byte for byte.

## Queue

| # | Priority | Service | Kind | Components | Selector proved | Next action |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | P0 | windowsWorkloads | service | 48 | - | Blocked on the server-side WSPCDedicatedHost recommendation job: the five remaining subtypes are the dedicated-host cards (review table, host cost table, their maths, sqlSummary, windowsSummary) and live only fills them from that job, whose host grouping is not in the bundle; the two savings plans are refused because live never fetches a Windows savings rate (analysis/FINDINGS.md section 21) |

## Phase 1 - promote simulation

0 clean rows are proven only by `receipts/sim-top-services.json`:
one batch estimate, not a rendered and recomputed row per service. Each needs its
own fixture and an editor recompute (`--oracle-editor`) before it can hold a ledger
receipt. Ordering is the same rule, so the batch is worked top down.

| # | Priority | Service | Kind | Components | Next action |
| ---: | --- | --- | --- | ---: | --- |

## Rebuild

```sh
npm run coverage -- --evaluate --offline
npm run receipt-queue
```
