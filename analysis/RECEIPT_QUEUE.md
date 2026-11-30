# Receipt queue

Clean tracker rows with no proof, in the order to work down them.

Generated from `analysis/coverage-matrix.csv` by `scripts/receipt-queue.ts`.
`npm run coverage` rewrites it in the same pass that builds the matrix;
`npm run receipt-queue` rebuilds it from the committed matrix alone.
There is no timestamp on purpose: regenerating when nothing changed leaves no diff.

## What is queued

- **20** clean rows have no proof at all. They are the queue below.
- **0** clean rows have a stored simulation as their only proof.
  They are listed separately under "Phase 1 - promote simulation": the fix is a
  per-service editor recompute, not another stored render of the same batch.
- Everything else is either not statically clean (an engine or tracker task, not
  a receipts task) or already proven by a ledger receipt.

| Priority | Queued |
| --- | ---: |
| P0 | 2 |
| P1 | 0 |
| P2 | 11 |
| P3 | 7 |
| all | 20 |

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
| 1 | P0 | amazonEc2DedicatedHosts | service | 30 | - | Keep the native fixture; no live page (ec2Down: #/addService redirects to the EC2 form); a research probe is the only possible evidence |
| 2 | P0 | eC2Next | service | 106 | - | Keep the native fixture; no live page (ec2Down: #/addService redirects to the EC2 form); the native figures are evidenced by receipts/ec2-next-render-probe.json |
| 3 | P2 | amazonLookoutForEquipment | service | 17 | - | Add fixtures and a rendered receipt |
| 4 | P2 | awsIoTThingsGraph | service | 18 | - | Add fixtures and a rendered receipt |
| 5 | P2 | awsWickr | service | 26 | - | Add fixtures and a rendered receipt |
| 6 | P2 | awsDataPipeline | service | 27 | - | Add fixtures and a rendered receipt |
| 7 | P2 | awsIoTDeviceManagement | service | 30 | - | Add fixtures and a rendered receipt |
| 8 | P2 | amazonFraudDetector | service | 31 | - | Add fixtures and a rendered receipt |
| 9 | P2 | awsIoTAnalytics | service | 32 | - | Add fixtures and a rendered receipt |
| 10 | P2 | amazonPinpoint | service | 33 | - | Add fixtures and a rendered receipt |
| 11 | P2 | amazonHealthImaging | service | 34 | - | Add fixtures and a rendered receipt |
| 12 | P2 | awsIoTDeviceDefender | service | 34 | - | Add fixtures and a rendered receipt |
| 13 | P2 | amazonSimpleEmailService | service | 365 | - | Add fixtures and a rendered receipt |
| 14 | P3 | amazonDevOpsGuru | service | 1 | - | Add fixtures and a rendered receipt |
| 15 | P3 | awsOutposts | service | 1 | - | Add fixtures and a rendered receipt |
| 16 | P3 | awsSnowmobile | service | 1 | - | Add fixtures and a rendered receipt |
| 17 | P3 | modularDataCenter | service | 1 | - | Add fixtures and a rendered receipt |
| 18 | P3 | amazonS3 | service | 7 | - | Add fixtures and a rendered receipt |
| 19 | P3 | codeGuruReviewer | service | 15 | - | Add fixtures and a rendered receipt |
| 20 | P3 | amazonElasticIP | service | 20 | - | Add fixtures and a rendered receipt |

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
