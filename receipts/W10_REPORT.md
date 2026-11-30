# W10 receipt report

Branch `cardovaeric/w10-receipts`, commit `52d6667`, based on main `69fee4a`.
12 of 12 allowed publishes used. `src/ledger.ts` has one row per receipt below,
and `COVERAGE.md` was regenerated with `npm run ledger`.

## Passing receipts

All rows below are `verdict: pass` with `oracle: pass` (`--oracle-editor`), a
public estimate link, and a screenshot in `receipts/screenshots/`.

| Receipt | Services and native monthly | Rendered live total |
| --- | --- | --- |
| `p1-w10-simple.json` | AppStream 41.90; Elastic Graphics 292.00; Elastic VMware 2686.40; GameLift 97.11; GameLift Streams 436.32; Managed Blockchain 240.90; MemoryDB 1825.20; SimSpace Weaver 4438.40 | 10,058.23 USD monthly / 120,698.76 USD annual |
| `p1-w10-selector-children.json` | EMR on EKS 0.08; EMR Serverless 1.53; WebRTC Media 102.00; Chime Messaging 7.19; Chime Call Analytics 16.50; Translate real-time 15.00; batch 15.00; active custom 60.00 | 217.30 USD monthly / 2,607.60 USD annual |
| `p1-w10-dynamodb.json` | on-demand 205.68; provisioned 51.14 + 180.00 upfront; streams 0.20; backup 10.00; CDC 26.28; export 10.00; import 15.00 | 318.30 USD monthly / 180.00 USD upfront / 3,999.60 USD annual |
| `p1-w10-lightsail.json` | server 6.86; database 14.72; container 9.81; object storage 1.00; CDN 0.00; load balancer 17.66; block storage 1.60; data transfer 92.16 | 143.81 USD monthly / 1,725.72 USD annual |
| `p1-w10-omics.json` | workflows 1.38; Ready2Run 6.00; storage 1.38; analytics 7.00 | 15.76 USD monthly / 189.12 USD annual |
| `p1-w10-sagemaker.json` | parent form carries all 15 served children, 702.16 monthly + 1.00 upfront | 702.16 USD monthly / 1.00 USD upfront / 8,426.92 USD annual |
| `p0-w10-rds-family.json` | Aurora MySQL 110.54; Aurora PostgreSQL 110.54; MariaDB 64.06; MySQL 64.06; PostgreSQL 64.79; Custom SQL Server 230.50; Db2 2.30 + 1,138.27 upfront; Outposts 109.50 | 756.29 USD monthly / 1,138.27 USD upfront / 10,213.75 USD annual |

Live links are stored in each receipt and in `COVERAGE.md`.

## Publish usage

1. Selector-children first attempt: browser flake, no receipt.
2. Selector-children retry: pass.
3. RDS family plus EC2 Dedicated Hosts: render fail because the page named the
   host service `ec2dedicatedHost`.
4. RDS family including SQL Server: render pass, editor oracle fail on SQL Server.
5. RDS family without SQL Server: pass.
6. Simple P1 services: pass.
7. DynamoDB children: pass.
8. Lightsail children: pass.
9. HealthOmics children: pass.
10. SageMaker as 15 top-level services: render fail; the live page kept only 10.
11. SageMaker as one parent with 15 children: pass.
12. RDS for SQL Server retry: render pass, editor oracle fail again.

## Unproven services

- `awsElementalMediaLive` and `elementalMediaConvert`: no receipt. MediaLive
  output pricing returns 0.00 for offered On Demand/AVC/Standard SD and HD rows.
  MediaConvert Basic tier throws `pricingComboV2 "audioNormalizationAddOnPrice"
  needs component "audioNormalizationAddOn"` because the hidden Professional
  add-on components are still priced. A Professional workaround prices 48.00,
  but no publish budget remained.
- `amazonRDSForSQLServer`: no passing receipt. With the live defaults the page
  rendered 694.86 and the editor recomputed 724.71 (+29.85). With the optional
  proxy, Database Insights, and extended support off, the page rendered 645.51
  and the editor recomputed 715.51 (+70.00). The Express edition prices negative
  (-35.58) because the engine applies a -67.70 license credit.
- `amazonEc2DedicatedHosts`: no passing receipt. The service rendered, priced
  3,703.37, but the live row name was `ec2dedicatedHost`, not
  `Amazon EC2 Dedicated Hosts`, so the publish diff failed.
- `amazonWorkSpaces`: skipped as instructed; another worker is fixing its case
  mismatch.

## Coverage delta

Tracked rows are 441. Static class is unchanged: `clean` 438, `blocked:subtype`
3. Priority moved 15 verified non-P0 rows from P2 to P3: P2 141 -> 126, P3
269 -> 284, P0 unchanged at 31.

Evidence counts moved as follows:

- `ledger_receipt=yes`: 57 -> 122 (+65).
- any proof: 66 -> 124 (+58).
- no proof: 375 -> 317 (-58).
- P0 `ledger_receipt=yes`: 18 -> 26 (+8); P0 no proof 4 -> 3.
- P3 `ledger_receipt=yes`: 39 -> 96 (+57).
- simulation-only rows: 9 -> 2 (`ec2Enhancement`, `amazonRDSForSQLServer`).

## Verification

`npm run typecheck`, `npm test` (195 pass), and `npm run lint` pass.
`npm run coverage -- --evaluate --offline` and `npm run ledger` are stable when
rerun. Per the coordinator's instruction, the regenerated
`analysis/coverage-matrix.csv`, `analysis/COVERAGE_TABLE.md`, and
`analysis/RECEIPT_QUEUE.md` are left uncommitted for the main-tree owner.

## Engine defects exposed

1. RDS for SQL Server license math: editor recompute does not match native and
   the Express edition produces a negative monthly total.
2. Elemental MediaLive output components price at zero, and MediaConvert prices
   hidden add-on components on the Basic tier.
3. EC2 Dedicated Hosts is published under the code `ec2dedicatedHost` instead of
   its display name, which breaks render verification.
4. The live page truncates a top-level estimate to 10 services; the selector
   parent shape is required to render all 15 SageMaker children in one estimate.
