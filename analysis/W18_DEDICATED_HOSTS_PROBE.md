# W18: windowsWorkloads dedicated hosts - the job, the grouping and the prices

Branch `cardovaeric/w18-dedicated-probe`, based on `main` at `8754ad7`.
Research probe only: no engine, tracker, ledger or receipt changes. Every number
below was read from the live calculator on 2026-11-30, region US East (Ohio),
currency USD, default pricing strategy Standard Reserved Instances, 1 Year, No
Upfront unless stated otherwise. Screenshots are in
`receipts/screenshots/w18-dh-*.png`; the machine-readable evidence is
`receipts/w18-dedicated-hosts-probe.json`.

## Verdict

The five blocked components are not blocked by an unknown review-table formula
or an unknown licence-summary formula. They are blocked because the host layout
is produced by a server-side job. That job is publicly callable. Its response
fully determines the review table, both licence summaries, the cost rows and
the totals. The only input still missing is the job's internal choice of host
family and instance type: that choice is a deterministic server-side packing
over a catalogue the response does not expose, and I did not reduce it to a
closed formula. I did not guess one.

The smallest faithful implementation is therefore: call the job (same public
endpoint, same five operations), map its response exactly as the bundle does,
then price the rows from `dedicatedhost-calc` and `ec2-winsql-calc`. That makes
the dedicated-host path available without reproducing the server-side heuristic.
The capacity and licence arithmetic is proved below and can be implemented and
tested independently.

## Method and evidence

- Browser: `agent-browser` session `aws-cal-w18-dh-probe`, page
  `https://calculator.aws/#/addService/windowsWorkloads` (redirects to
  `#/createCalculator/EC2WinSQL`). Tenancy radio "Amazon EC2 Dedicated Hosts".
  Machine specs are not typed row by row: the dedicated path replaces the
  machine cards with a bulk upload table. A CSV was uploaded for each case.
- No estimate was published. The numbers are the live editor's review table,
  cost table and sticky totals before "Save and view summary".
- Network capture: the editor calls the `WSPCDedicatedHost` job directly. The
  request/response pairs are recorded in the probe JSON; the same payloads were
  then replayed with `curl` and Python against both production endpoints.
- Bundle: `analysis/bundle.js`, sha256
  `adbd5f41de571332731f4900784216ad1e26b0473d17449e21e271d61f0ada9c`,
  downloaded from
  `https://calculator.aws/42c3e45d-da28-4f7f-9043-598b787291c1/static/js/bundle.js`.
  The client is `Sa` at byte 740000; the upload preprocessing is at 748190; the
  service model is at 7806828; the cost table is `Ua` at 764473 with the
  arithmetic at 768000-770100; the summaries are at 770400 (`Fa`), 771509
  (`sqlSummary`) and 772538 (`windowsSummary`).

## 1. What appears when Dedicated Host tenancy is selected

Before upload (screenshots `w18-dh-20` and `w18-dh-21`):

- "Bulk upload instructions for Dedicated Hosts" with Step 1 Download template,
  Step 2 Fill in the template, Step 3 Upload file.
- "Machine specifications (0)" table with columns Row #, Quantity, Status,
  Machine Specification, OS Edition, SQL Edition, vCPU, Memory(GB). Empty state:
  "For bulk upload, you must fill in the Excel template and then upload it here".
- "Review Dedicated Hosts (0)" table with columns Host family, Host description,
  Instances, License Count, Used capacity (virtual cores). Empty state:
  "Dedicated Hosts generate automatically when your machine specification are
  uploaded." (live grammar, verbatim).
- Pricing strategy, empty "Dedicated Host Costs" table, and License(s) Summary
  with SQL/Windows BYOL sections at zero.
- Sticky totals 0.00 / 0.00.

The old machine cards (vCPU, memory, instance recommendation, storage, quantity)
are gone. There is no explicit "recommend" button: uploading the file starts the
job immediately. The review table shows "Loading resources" while it runs.

After upload the job fills the review table, the two summaries and the cost
table. The shared-tenancy subtotals are cleared (`clearSharedTenancySubtotals`).

## 2. The job contract

Service model (bundle 7806828): `WSPCDedicatedHost`, API version `2018-05-10`,
protocol `rest-json`, auth `sigv4`, signing name `execute-api`, service id
`WSPCDedicatedHostLambda`.

Endpoints from module 225 (bundle 1128600), production:

```
primary  https://d3pv0p0lgn4sbz.cloudfront.net/DedicatedHostCostCalculator
failover https://d1cec4jo95y6k9.cloudfront.net/DedicatedHostCostCalculator
```

The app randomly picks one, signs with the dummy credentials
`{accessKeyId:"key", secretAccessKey:"creds"}`, region `us-east-1`, and fails
over to the other endpoint on any error. The browser run used the failover
(`d1cec4jo95y6k9`) endpoint. Both endpoints returned HTTP 200 to unsigned `curl`
POSTs in this probe; a caller may mirror the dummy SigV4 or use unsigned.

Operations, with the exact observed payloads:

```
POST /
  { "licenseInformation": [
      { "LicenseId": "license-0",
        "LicensedSoftware": "WINDOWS_SERVER_STANDARD_2019",
        "CustomerLicenseTerm": { "LicenseEntitlement": "MICROSOFT_SOFTWARE_ASSURANCE",
                                 "LicenseEffectiveDate": "2019/05/20" } },
      { "LicenseId": "license-1",
        "LicensedSoftware": "SQL_SERVER_STANDARD_2019",
        "CustomerLicenseTerm": { ... } } ],
    "dedicatedHostPreferences": { "PreferredRegion": "us-east-2" },
    "sessionID": "<uuid>" }
  -> { "DedicatedHostJobId": "<uuid>" }

POST /{jobId}/batch
  { "InputServers": [ { "ServerId": "server-0", "NumCpus": 2,
      "MemoryInGB": 4, "ApplicableLicenses": ["license-0","license-1"],
      "Hypervisor": "ESXi" } ],
    "DedicatedHostJobId": "<uuid>", "sessionID": "<uuid>" }
  -> { "FailedServers": [] }

POST /{jobId}/start
  { "TotalServerCount": 1, "DedicatedHostJobId": "<uuid>", "sessionID": "<uuid>" }
  -> { "JobStatus": "IN_PROGRESS" }

POST /{jobId}/describe
  { "DedicatedHostJobId": "<uuid>", "sessionID": "<uuid>" }
  -> { "JobStatus": "COMPLETE", "InputServerCount": 1, "licenseInformation": [...],
       "DedicatedHostPreferences": { "PreferredRegion": "us-east-2" } }

POST /{jobId}/list
  { "DedicatedHostJobId": "<uuid>", "sessionID": "<uuid>", "NextToken": ... }
  -> { "DedicatedHostRecommendationSummaryList": [ ... ], "NextToken": ... }
```

`sessionID` is an arbitrary UUID from the browser session; any UUID worked.
The list operation pages with `NextToken`. The client polls `describe` every
5 seconds, up to 18 times, then fails.

Each host in `DedicatedHostRecommendationSummaryList` has:

```
DedicatedHostInstanceFamily           e.g. "c5d"
DedicatedHostLicenseInformation[]     { LicenseCount, LicenseProvider, LicensedSoftware }
OfferCode                             the OnDemand Linux host offer code of the family
ServerMatches[]                       { InstanceType, OptimizedVCPUCount, ServerId }
UnallocatedVirtualCores               integer
UnallocatedVirtualCoresPercentage     number, 2dp
```

The client post-processing (`Sa`, 740000) builds exactly the four values the
five components read:

```
recommendationResult   one row per host:
                       { id, hostFamily, description:"Host N",
                         instances: ServerMatches.length,
                         licenseCount: sum(DedicatedHostLicenseInformation[].LicenseCount),
                         unusedVCPUs: UnallocatedVirtualCores,
                         unusedVCPUsPercentage: UnallocatedVirtualCoresPercentage,
                         usedVCPUs: sum(machineSpecs[ServerId].vCPU),
                         usedCapacity: 100 - UnallocatedVirtualCoresPercentage }
hostToServersMapping   { hostIndex: [ServerId, ...] }
hostToLicensesMapping  { hostIndex: [ {licenseType, licenseVersion, licenseCount}, ... ] }
machineSpecs           { ServerId: {id, machineSpecification, operatingSystem,
                                     sqlEdition, vCPU, memoryGiB, quantity:1} }
```

`licenseType` is `LicensedSoftware` with the trailing `_YYYY` removed and
underscores replaced by spaces, e.g. `SQL_SERVER_STANDARD_2019` ->
`SQL SERVER STANDARD`; `licenseVersion` keeps the full string.

## 3. Input format and the trailing-newline crash

The template (`Template.xlsx`, downloaded from the page) has one sheet with the
header row and a second sheet with the allowed values. The upload parser
(`bundle 748190`) requires exactly these six headers:

```
Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity
```

Accepted OS editions are Linux, Windows Server Datacenter 2008/2012/2016/2019,
Windows Server Standard 2008/2012/2016/2019. Accepted SQL editions are SQL Server
Standard 2008-2019, SQL Server Enterprise 2008-2019 and `--`. SQL Server Web is
**not** accepted, even though `sqlSummary` has a Web field: the UI marks the row
Declined and the job returns HTTP 400 if it is sent.

A CSV with a trailing newline crashes the whole page. The parser splits on
`\n` and keeps the final empty row; validation calls `toUpperCase()` on the
missing `OSEdition`. Console:

```
TypeError: Cannot read properties of undefined (reading 'toUpperCase')
    at bundle.js:1:5482653
```

The React error boundary replaces the page with "Sorry, something went wrong"
(`receipts/screenshots/w18-dh-03-first-upload.png`). Workaround for probes:
write the CSV without a trailing newline. This is a live defect, not a probe
artifact.

## 3.1 Browser cases: input, output, screenshot

All cases use Windows Server Standard 2019, SQL Server Standard 2019, region
US East (Ohio), and the default Standard Reserved Instances / 1 Year / No
Upfront unless stated. `Licence` is the review-row total (SQL + Windows).

| Input | Observed output | Total | Screenshots |
| --- | --- | ---: | --- |
| 1 x 2 vCPU / 4 GB | c5d, 1 instance, 38 licences, 2.78% (2 of 72 used), cost 2.49 / 1,815.51 / 21,786.12 | 1,815.51 monthly | `w18-dh-25`, `w18-dh-26`, `w18-dh-27` |
| 1 x 4 vCPU / 16 GB | c5d, 1 instance, 44 licences, 11.11% (4 of 68 used), cost 2.76 / 2,016.99 / 24,203.88 | 2,016.99 monthly | `w18-dh-14`, `w18-dh-15` |
| 1 x 4 vCPU / 256 GB | z1d, 1 instance, 72 licences, 100% (4 of 4 used), cost 5.3 / 3,870.46 / 46,445.52 | 3,870.46 monthly | `w18-dh-18`, `w18-dh-19`, input `w18-dh-22`, `w18-dh-23`, `w18-dh-24` |
| 5 x 2 vCPU / 4 GB | c5d, 5 instances, 118 licences, 13.89% (10 of 72 used), cost 2.86 / 2,084.15 / 25,009.8 | 2,084.15 monthly | `w18-dh-09`, `w18-dh-10`, `w18-dh-11` |
| 2 vCPU / 4 GB + 192 vCPU / 768 GB | two hosts: m6a (1 instance, 288 licences, 100%) + c5d (1 instance, 38 licences, 2.78%) | 12,668.42 monthly | `w18-dh-05`, `w18-dh-06`, `w18-dh-07`, `w18-dh-08` |
| 1 x 4 vCPU / 256 GB, Windows BYOL | z1d, 1 instance, 72 licences, 100%, cost 3.09 / 2,258.62 / 27,103.44 (no instance licence fee) | 2,258.62 monthly | `w18-dh-12`, `w18-dh-13` |
| 1 x 4 vCPU / 256 GB, 3 Year Full Upfront | z1d, 1 instance, 72 licences, 100%, cost 0 / 0 / 104,343.24 | 104,343.24 upfront, 0.00 monthly | `w18-dh-17` |
| 1 x 64 vCPU / 256 GB | m5d, 1 instance, 112 licences, 66.67% (64 of 96 used), cost 3.76 / 2,744.07 / 32,928.84 | 2,744.07 monthly | `w18-dh-28`, `w18-dh-29` |
| 1 x 64 vCPU / 512 GB | r5d, 1 instance, 112 licences, 66.67% (64 of 96 used), cost 4.79 / 3,496.70 / 41,960.4 | 3,496.70 monthly | `w18-dh-16` |

The 4/16 case is the capacity-display bug: the matched instance is
`c5d.2xlarge` (8 vCPU) on a 72 vCPU host with 64 unallocated, but the review
table prints `11.11% (4 of 68 used)` from the requested 4 vCPU plus the 64
unallocated.

## 4. The single-machine mapping (observed)

For one machine, the job returns one host and one matched instance type. The
mapping is deterministic and repeatable. Full table, region us-east-2, Windows
Server Standard 2019 + SQL Server Standard 2019:

| Request | Host family | Matched instance | Matched vCPU | Unallocated vCPU | SQL Std | Windows Std |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 2 vCPU / 4 GB | c5d | c5d.large | 2 | 70 | 2 | 36 |
| 2 vCPU / 8 GB | c5d | c5d.xlarge | 4 | 68 | 4 | 36 |
| 2 vCPU / 16 GB | c5d | c5d.2xlarge | 8 | 64 | 8 | 36 |
| 4 vCPU / 8 GB | c5d | c5d.xlarge | 4 | 68 | 4 | 36 |
| 4 vCPU / 16 GB | c5d | c5d.2xlarge | 8 | 64 | 8 | 36 |
| 4 vCPU / 32 GB | c5d | c5d.4xlarge | 16 | 56 | 16 | 36 |
| 4 vCPU / 64 GB | c5d | c5d.9xlarge | 36 | 36 | 36 | 36 |
| 4 vCPU / 96 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 4 vCPU / 128 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 4 vCPU / 192 GB | c5n | c5n.18xlarge | 72 | 0 | 72 | 36 |
| 4 vCPU / 256 GB | z1d | z1d.12xlarge | 48 | 0 | 48 | 24 |
| 8 vCPU / 16 GB | c5d | c5d.2xlarge | 8 | 64 | 8 | 36 |
| 8 vCPU / 32 GB | c5d | c5d.4xlarge | 16 | 56 | 16 | 36 |
| 8 vCPU / 64 GB | c5d | c5d.9xlarge | 36 | 36 | 36 | 36 |
| 8 vCPU / 128 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 8 vCPU / 192 GB | c5n | c5n.18xlarge | 72 | 0 | 72 | 36 |
| 8 vCPU / 256 GB | z1d | z1d.12xlarge | 48 | 0 | 48 | 24 |
| 16 vCPU / 32 GB | c5d | c5d.4xlarge | 16 | 56 | 16 | 36 |
| 16 vCPU / 64 GB | c5d | c5d.9xlarge | 36 | 36 | 36 | 36 |
| 16 vCPU / 128 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 16 vCPU / 256 GB | z1d | z1d.12xlarge | 48 | 0 | 48 | 24 |
| 32 vCPU / 64 GB | c5d | c5d.9xlarge | 36 | 36 | 36 | 36 |
| 32 vCPU / 128 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 32 vCPU / 256 GB | z1d | z1d.12xlarge | 48 | 0 | 48 | 24 |
| 48 vCPU / 384 GB | z1d | z1d.12xlarge | 48 | 0 | 48 | 24 |
| 64 vCPU / 128 GB | c5d | c5d.18xlarge | 72 | 0 | 72 | 36 |
| 64 vCPU / 256 GB | m5d | m5d.16xlarge | 64 | 32 | 64 | 48 |
| 64 vCPU / 512 GB | r5d | r5d.16xlarge | 64 | 32 | 64 | 48 |
| 96 vCPU / 384 GB | m5d | m5d.24xlarge | 96 | 0 | 96 | 48 |
| 128 vCPU / 512 GB | m6id | m6id.32xlarge | 128 | 0 | 128 | 64 |
| 192 vCPU / 768 GB | m6a | m6a.48xlarge | 192 | 0 | 192 | 96 |
| 256 vCPU / 1024 GB | - | no recommendation | - | - | - | - |

Two further single-machine probes isolate the large end:

| Request | Host family | Matched instance | Unallocated vCPU |
| --- | --- | --- | ---: |
| 100 vCPU / 200 GB | c6i | c6i.32xlarge (128/256) | 0 |
| 100 vCPU / 384 GB | c6a | c6a.48xlarge (192/384) | 0 |
| 160 vCPU / 512 GB | m6a | m6a.48xlarge (192/768) | 0 |
| 192 vCPU / 1024 GB | r6a | r6a.48xlarge (192/1536) | 0 |

What this proves about the instance-size choice: within the chosen family, the
job picks the smallest size whose vCPU is at least the requested vCPU **and**
whose memory is at least the requested memory. It does not pick the cheapest
instance in the region and it does not pick the smallest vCPU that fits:

- 4 vCPU / 16 GB -> `c5d.2xlarge` (8 vCPU / 16 GB). `m5.xlarge` (4 / 16) and
  `m5d.xlarge` (4 / 16) are cheaper and fit, but live does not choose them.
- 4 vCPU / 64 GB -> `c5d.9xlarge` (36 / 72). `c5d.4xlarge` (16 / 32) is too
  small on memory.
- 4 vCPU / 256 GB -> `z1d.12xlarge` (48 / 384). `c5d` and `c5n` cannot reach
  256 GB.
- 64 vCPU / 256 GB -> `m5d.16xlarge` (64 / 256); 64 vCPU / 512 GB ->
  `r5d.16xlarge` (64 / 512).
- 128 vCPU / 512 GB -> `m6id.32xlarge` (128 / 512); 192 vCPU / 768 GB ->
  `m6a.48xlarge` (192 / 768).

What it does **not** prove: the choice of the family. The published host prices
rule out simple cost minimisation: `c5` 1yr No Upfront is `2.121`/h versus
`c5d` `2.395`/h, and `m5` is `3.193`/h versus `m5d` `3.759`/h, yet `c5` and
`m5` never appear in any probe. The family is chosen by an internal order or
heuristic, not by the cheapest host in the price list. I did not find that order
in the bundle or in the response.

## 5. Grouping and host capacity

The host capacity comes from the `dedicatedhost-calc` primary-selector
aggregations. A family is a single fixed host size, not a range:

| Family | Host vCPU | Physical cores | 1yr No Upfront $/h | 3yr All Upfront $ |
| --- | ---: | ---: | ---: | ---: |
| c5d | 72 | 36 | 2.395 | 36514 |
| c5n | 72 | 36 | 2.694 | 35520 |
| z1d | 48 | 24 | 3.094 | 46317 |
| m5d | 96 | 48 | 3.759 | 58956 |
| m5n | 96 | 48 | 3.958 | 55412 |
| r5d | 96 | 48 | 4.790 | 75129 |
| m6id | 128 | 64 | 5.262 | 82538 |
| m6a | 192 | 96 | 6.035 | 94663 |
| r6id | 128 | 64 | 6.690 | 105216 |
| c6i | 128 | 64 | 3.958 | 60260 |
| c6a | 192 | 96 | 5.344 | 81351 |
| r6a | 192 | 96 | 7.921 | 124245 |

For reference, `c5` and `m5` are also present and cheaper, but never chosen:

| Family | Host vCPU | Physical cores | 1yr No Upfront $/h |
| --- | ---: | ---: | ---: |
| c5 | 72 | 36 | 2.121 |
| m5 | 96 | 48 | 3.193 |

### The proved capacity rule

Each server consumes the **full vCPU count of its matched instance type**, not
the requested vCPU. The host holds servers while the sum of those matched
instance vCPUs fits the host vCPU. The job then reports:

```
UnallocatedVirtualCores            = host vCPU - sum(matched instance vCPU)
UnallocatedVirtualCoresPercentage  = UnallocatedVirtualCores / host vCPU * 100
```

This is proved by every row in the table above and by these multi-server cases:

| Case | Hosts and matched instances | Host vCPU | Unallocated | SQL Std | Windows Std |
| --- | --- | ---: | ---: | ---: | ---: |
| 2 x 2/4 | one c5d: 2 x c5d.large | 72 | 68 | 4 | 36 |
| 5 x 2/4 | one c5d: 5 x c5d.large | 72 | 62 | 10 | 108 |
| 36 x 2/4 | one c5d: 36 x c5d.large | 72 | 0 | 72 | 648 |
| 37 x 2/4 | one m5d: 37 x m5d.large | 96 | 22 | 74 | 912 |
| 10 x 8/16 | one m5d: 10 x m5d.2xlarge | 96 | 16 | 80 | 240 |
| 4 x 4/256 | one r6id: 4 x r6id.8xlarge | 128 | 0 | 128 | 128 |
| 2 x 64/256 | one m6id: 2 x m6id.16xlarge | 128 | 0 | 128 | 64 |
| 2 x 128/512 | m6id: 1 x m6id.32xlarge; m6a: 1 x m6a.32xlarge | 128 / 192 | 0 / 64 | 256 (128 + 128) | 160 (64 + 96) |
| 2 x 192/768 | two m6a: 1 x m6a.48xlarge each | 192 / 192 | 0 / 0 | 384 (192 + 192) | 192 (96 + 96) |
| 5 x 48/384 | z1d: 1 x z1d.12xlarge; r6a: 4 x r6a.12xlarge | 48 / 192 | 0 / 0 | 240 (48 + 192) | 216 (24 + 192) |

The 36-server case is the clean proof of the capacity rule: 36 x 2 vCPU = 72,
exactly the c5d host vCPU, and the job reports 0 unallocated. The 37-server case
is the clean proof that the job does not simply add a second small host: 37 x 2
= 74 does not fit c5d (72), so the job moves the whole set to one m5d host (96
vCPU), leaving 22 unallocated. It does not return 36 servers on c5d plus 1 on a
second c5d.

Multi-host and multi-family cases are real. One row is produced per host, not
per family, so the same family can appear twice and two different families can
appear in one table:

- 100 x 2/4: c6a host with 96 x c6a.large (0 unallocated) + c5d host with
  4 x c5d.large (64 unallocated).
- 200 x 2/4: c6a (96) + c5d (8) + c6a (96).
- 2 x 128/512: m6id (1 x m6id.32xlarge) + m6a (1 x m6a.32xlarge).
- 5 x 48/384: z1d (1 x z1d.12xlarge) + r6a (4 x r6a.12xlarge).
- 2/4 + 192/768: m6a (192/768) + c5d (2/4), two host families, two rows.

### The part I could not reduce to a formula

The family choice and the packing objective are server-side and not exposed by
the response. Mixed-size inputs show the job switching family in ways that are
not explained by the host price list:

- 2/4 alone -> c5d; 8/16 alone -> c5d; 2/4 + 8/16 together -> c5n with
  `c5n.large` + `c5n.2xlarge` (same two shapes, different family).
- 64/256 alone -> m5d.16xlarge; 2/4 + 64/256 -> m5n with `m5n.16xlarge` +
  `m5n.large`.
- 4/256 alone -> z1d.12xlarge; 2/4 + 4/256 -> m5n with `m5n.16xlarge` +
  `m5n.large`.
- 2 x 128/512 -> m6id + m6a rather than two m6id hosts, although two m6id hosts
  are cheaper by the published 1yr No Upfront rates (`2 * 5.262 = 10.524`
  versus `5.262 + 6.035 = 11.297`).

These are deterministic: the same input repeated five times returned the same
layout. They are not random, but they are the output of a heuristic over a
catalogue I cannot see. The response contains only the chosen layout, not the
candidate list or a score. I did not invent a rule for this part.

## 6. Licence totals: `sqlSummary` and `windowsSummary`

Both summaries read only `dhRecommendationWorkflow.value.hostToLicensesMapping`.
They do not read the cost table, and the cost table does not read them. The
mapping is the job's `DedicatedHostLicenseInformation`, grouped by host. The
summary components simply sum `licenseCount` by `licenseType`:

```
sqlSummary       enterprise = sum(licenseCount where licenseType = "SQL SERVER ENTERPRISE")
                 standard   = sum(licenseCount where licenseType = "SQL SERVER STANDARD")
                 web        = sum(licenseCount where licenseType = "SQL SERVER WEB")
windowsSummary   standard   = sum(licenseCount where licenseType = "WINDOWS SERVER STANDARD")
                 datacenter = sum(licenseCount where licenseType = "WINDOWS SERVER DATACENTER")
```

The job's own licence counts follow these rules, all proved by the probes:

- **SQL Server Standard**: sum of the matched instance type vCPU on the host.
  It is not the requested vCPU. 1 x 2/4 on c5d.large -> 2; 1 x 4/16 on
  c5d.2xlarge -> 8; 5 x 2/4 -> 10; 36 x 2/4 -> 72; 4 x 4/256 on r6id.8xlarge
  (32 vCPU each) -> 128.
- **SQL Server Enterprise**: host physical cores. It supersedes Standard on
  that host. 3 x 2/4 on c5d (36 cores) -> Enterprise 36; 1 x 4/256 on z1d
  (24 cores) -> Enterprise 24; 4 x 4/256 on r6id (64 cores) -> Enterprise 64.
  A host with any Enterprise server emits Enterprise and no Standard.
- **SQL Server Web**: same shape as Standard, but the upload table rejects Web
  (UI Declined / HTTP 400), so it is always 0 in a real estimate.
- **Windows Server Standard**: `host physical cores * ceil(number of Windows
  Standard servers on the host / 2)`. 1 or 2 servers -> one host-core multiple;
  3 or 4 -> two multiples; 5 or 6 -> three. On c5d (36 cores): 1 -> 36,
  2 -> 36, 3 -> 72, 5 -> 108, 36 -> 648. On z1d (24 cores): 1 -> 24.
- **Windows Server Datacenter**: host physical cores, once, for any number of
  servers on the host. It supersedes Standard. 3 x 2/4 on c5d -> Datacenter 36;
  4 x 4/256 on r6id -> Datacenter 64.
- A mixed Standard/Datacenter host emits only Datacenter. A mixed
  Standard/Enterprise host emits only Enterprise. Linux machines contribute no
  Windows or SQL licence.
- The two editions are independent: a host can emit SQL Enterprise 36 and
  Windows Standard 36, or SQL Standard 48 and Windows Datacenter 24.

Observed summary arithmetic:

| Case | `sqlSummary` | `windowsSummary` |
| --- | --- | --- |
| 1 x 2/4 c5d | Enterprise 0, Standard 2, Web 0 | Standard 36, Datacenter 0 |
| 5 x 2/4 c5d | Enterprise 0, Standard 10, Web 0 | Standard 108, Datacenter 0 |
| 1 x 4/256 z1d | Enterprise 0, Standard 48, Web 0 | Standard 24, Datacenter 0 |
| 2 hosts m6a + c5d | Enterprise 0, Standard 192 + 2 = 194, Web 0 | Standard 96 + 36 = 132, Datacenter 0 |
| 3 x SQL Enterprise 2/4 c5d | Enterprise 36, Standard 0, Web 0 | Standard 72, Datacenter 0 |
| 3 x Windows Datacenter 2/4 c5d | Enterprise 0, Standard 6, Web 0 | Standard 0, Datacenter 36 |

The 5-server case is the exact arithmetic to reproduce: c5d host, SQL Standard
`5 * 2 = 10`, Windows Standard `36 * ceil(5 / 2) = 36 * 3 = 108`, total
license count shown in the review row `10 + 108 = 118`. The mixed two-host case:
m6a SQL Standard 192 + c5d SQL Standard 2 = 194; m6a Windows Standard 96 + c5d
Windows Standard 36 = 132.

## 7. The cost table and the exact prices

`dedicatedHostsCostTable` (`Ua`, 764473) is a client component, not part of the
job response. It builds one row per host from `recommendationResult`,
`hostToServersMapping`, `machineSpecs`, the pricing strategy, the BYOL answers
and two price sets:

1. **Host rate** from `dedicatedhost-calc` for the host family, region,
   pricing model, term and payment option.
2. **Instance licence rates** from `ec2-winsql-calc`, path
   `OnDemand/Host/Windows/NA/No License required/Yes/index.json`, one lookup per
   matched instance type. The rate is always the OnDemand Windows Host rate,
   0.046 per vCPU for the families observed. It is added only when
   `Ma(bringWindowsLicense, bringSQLLicense, windowsLicensePurchaseDate)` is
   true, which is the Windows license-included branch. With Windows BYOL the
   rate is not added. The instance rate is summed for every server on the host,
   so a host with 5 x c5d.large adds `5 * 0.092`.

Then:

```
hourlyCost   = hostHourly + sum(instanceHourly for each server on the host)
monthlyCost  = 730 * hourlyCost
first12      = 730 * hourlyCost * 12 + upfrontCost
```

For All Upfront the host hourly is 0 and the host upfront is read from the
`Reserved` index; the client computes:

```
upfront = (730 * hourlyCost * 12 * years + upfront) * fraction
hourlyCost = hourlyCost * (1 - fraction)
```

with fraction 0 (No Upfront), 0.5 (Partial Upfront) or 1 (All Upfront). There is
an early return for `upfront > 0 && payment !== "AllUpfront"`: Partial Upfront
uses the host's hourly and upfront exactly as the price file gives them.

Exact numbers read from the live page:

| Case | Host family | Host rate | Instance fee | Hourly shown | Monthly shown | First 12 shown | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 x 2/4, 1yr No Upfront | c5d | 2.395 | 0.092 (c5d.large) | 2.49 | 1,815.51 | 21,786.12 | monthly 1,815.51 |
| 1 x 4/16, 1yr No Upfront | c5d | 2.395 | 0.368 (c5d.2xlarge) | 2.76 | 2,016.99 | 24,203.88 | monthly 2,016.99 |
| 5 x 2/4, 1yr No Upfront | c5d | 2.395 | 5 x 0.092 = 0.460 | 2.86 | 2,084.15 | 25,009.8 | monthly 2,084.15 |
| 1 x 4/256, 1yr No Upfront | z1d | 3.094 | 2.208 (z1d.12xlarge) | 5.3 | 3,870.46 | 46,445.52 | monthly 3,870.46 |
| 1 x 4/256, 1yr No Upfront, Windows BYOL | z1d | 3.094 | 0 | 3.09 | 2,258.62 | 27,103.44 | monthly 2,258.62 |
| 1 x 4/256, 3yr All Upfront | z1d | 0 hourly + 46,317 upfront | 2.208 | 0 | 0 | 104,343.24 | upfront 104,343.24 |
| 1 x 192/768, 1yr No Upfront | m6a | 6.035 | 8.832 (m6a.48xlarge) | 14.87 | 10,852.91 | 130,234.92 | monthly 10,852.91 |
| 2 hosts: m6a 192/768 + c5d 2/4 | m6a + c5d | 6.035 + 2.395 | 8.832 + 0.092 | 14.87 / 2.49 | 10,852.91 / 1,815.51 | 130,234.92 / 21,786.12 | monthly 12,668.42 |
| 1 x 64/256, 1yr No Upfront | m5d | 3.759 | 0 (m5d.16xlarge missing from index) | 3.76 | 2,744.07 | 32,928.84 | monthly 2,744.07 |
| 1 x 64/512, 1yr No Upfront | r5d | 4.790 | 0 (r5d.16xlarge missing from index) | 4.79 | 3,496.70 | 41,960.4 | monthly 3,496.70 |

The 3yr All Upfront arithmetic:

```
730 * 2.208 = 1,611.84 per month
1,611.84 * 12 * 3 = 58,026.24
58,026.24 + 46,317 (z1d 3yr All Upfront host) = 104,343.24
```

The page shows hourly 0, monthly 0, first 12 months 104,343.24, total upfront
104,343.24, total monthly 0.00.

The 5-server arithmetic:

```
host 2.395 + 5 * 0.092 = 2.855
730 * 2.855 = 2,084.15
2,084.15 * 12 = 25,009.80 (live row text: 25,009.8)
```

The two-host arithmetic:

```
10,852.91 + 1,815.51 = 12,668.42
```

The host price table used above (full table in the probe JSON):

| Family | Host vCPU | Cores | On-Demand $/h | 1yr No Upfront $/h | 3yr No Upfront $/h | 1yr All Upfront $ | 3yr All Upfront $ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| c5d | 72 | 36 | 3.802 | 2.395 | 1.596 | 19,582 | 36,514 |
| c5n | 72 | 36 | 4.277 | 2.694 | 1.553 | 22,029 | 35,520 |
| z1d | 48 | 24 | 4.910 | 3.094 | 2.025 | 25,293 | 46,317 |
| m5d | 96 | 48 | 5.966 | 3.759 | 2.577 | 30,732 | 58,956 |
| m5n | 96 | 48 | 6.283 | 3.958 | 2.423 | 32,364 | 55,412 |
| r5d | 96 | 48 | 7.603 | 4.790 | 3.285 | 39,163 | 75,129 |
| m6id | 128 | 64 | 8.353 | 5.262 | 3.608 | 43,025 | 82,538 |
| m6a | 192 | 96 | 9.124 | 6.035 | 4.139 | 49,346 | 94,663 |
| r6id | 128 | 64 | 10.644 | 6.690 | 4.600 | 54,695 | 105,216 |
| c6i | 128 | 64 | 5.984 | 3.958 | 2.635 | 32,364 | 60,260 |
| c6a | 192 | 96 | 8.078 | 5.344 | 3.557 | 43,691 | 81,351 |
| r6a | 192 | 96 | 11.975 | 7.921 | 5.432 | 64,766 | 124,245 |

## 8. What is proved, what is not, and the missing input

| Claim | Evidence | Status |
| --- | --- | --- |
| Host capacity is the family's `dedicatedhost-calc` vCPU | 36 x 2/4 (72/72), 37 x 2/4 (74/96), 5 x 48/384 (48/48 and 192/192) | proved |
| `UnallocatedVirtualCores = host vCPU - sum(matched instance vCPU)` | all 31 single rows and every multi-server row | proved |
| Within the chosen family, the matched size is the smallest size with vCPU >= request and memory >= request | 4/16 -> c5d.2xlarge, 4/64 -> c5d.9xlarge, 4/256 -> z1d.12xlarge, 64/256 -> m5d.16xlarge, 128/512 -> m6id.32xlarge | proved |
| The family choice is not the cheapest host from the public price list | c5 2.121 < c5d 2.395, m5 3.193 < m5d 3.759, c5/m5 never chosen | proved negative |
| The family choice and multi-host packing objective | mixed-size inputs switch c5d -> c5n, m5d -> m5n, z1d -> m5n; 2 x 128/512 -> m6id + m6a | not reduced to a formula |
| SQL Standard = sum of matched instance vCPU | 2, 8, 10, 72, 128 cases | proved |
| SQL Enterprise = host cores and supersedes Standard | 3 Enterprise -> 36; z1d Enterprise -> 24; mixed -> Enterprise only | proved |
| Windows Standard = host cores * ceil(servers / 2) | 1, 2, 3, 5, 36, 37 server cases | proved |
| Windows Datacenter = host cores and supersedes Standard | 3 Datacenter -> 36; 4 Datacenter on r6id -> 64; mixed -> Datacenter only | proved |
| Cost row = host rate + sum(instance licence rates) | c5d, z1d, m6a, 5 x 2/4, BYOL, 3yr All Upfront | proved |
| Live silently omits the instance fee when the matched type is missing from the index | m5d.16xlarge and r5d.16xlarge | proved live behaviour, live defect |
| SQL Server Web is rejected by the input | UI Declined and HTTP 400 | proved |

The missing input is the job's **candidate catalogue and its ordering or
objective**. The response does not contain the candidate list, a score, or the
reason a family was chosen. The bundle contains only the client, the request
preprocessing and the service model. The server is a Lambda behind API Gateway;
its source and catalogue are not in the bundle. Without that catalogue the
engine cannot reproduce the family choice for arbitrary inputs, and I did not
guess it. What is not missing is the endpoint and the payloads: they are
recorded above and in the probe JSON, and both production hosts answered
unsigned POSTs.

Two smaller gaps:

- The licence grouping across multiple hosts with mixed editions was observed
  per host (the higher edition supersedes the lower on that host), but I did not
  exhaustively test every edition pair on every host family. The per-host rule
  is consistent with all cases.
- The instance licence index is incomplete. `m5d.16xlarge` and
  `r5d.16xlarge` are absent, so live adds 0 for them. Other absences may exist;
  a parity implementation must not invent rates for missing types.

## 9. Smallest implementation for a later worker

Do not reimplement the server-side packing. Call the job, then price its rows.
This is the smallest faithful path and it removes the blocker.

1. **Build the request** exactly as bundle 748190:
   - one `licenseInformation` entry per distinct OS edition (unless Linux) and
     per distinct SQL edition (unless `--`), with
     `CustomerLicenseTerm: {LicenseEntitlement: "MICROSOFT_SOFTWARE_ASSURANCE",
     LicenseEffectiveDate: "2019/05/20"}` (the live default);
   - one `inputServers` entry per machine after expanding Quantity, with
     `ServerId: "server-N"`, `NumCpus: VCPU`, `MemoryInGB: Memory (GB)`,
     `ApplicableLicenses: [osLicenceId, sqlLicenceId]` (whichever apply),
     `Hypervisor: "ESXi"`;
   - `machineSpecs` keyed by `server-N` exactly as `Sa` expects.
2. **Run the five operations**: create, batch (chunks of 999), start, describe
   (poll 5s), list (follow `NextToken`). Use a random UUID `sessionID` and
   `PreferredRegion` = the region code with any suffix after the third part
   removed (e.g. `us-east-2`). Try the primary endpoint, then the failover.
3. **Map the response** exactly as `Sa` at 740000: `recommendationResult`,
   `hostToServersMapping`, `hostToLicensesMapping`, `machineSpecs`. This is
   pure transcription and can be unit-tested against the raw responses in
   `receipts/w18-dedicated-hosts-probe.json`.
4. **Price the rows** as `Ua` at 764473:
   - host rate: `dedicatedhost-calc` `Reserved`/`OnDemand` for the selected
     model, term and payment, keyed by `{family}/{vCPU}/{physicalCores}`;
   - instance rate: `ec2-winsql-calc`
     `OnDemand/Host/Windows/NA/No License required/Yes/index.json`, keyed by the
     matched `InstanceType`; add it only in the Windows license-included branch
     (`Ma`), and use 0 when the type is absent from the index (live behaviour);
   - sum the instance rates for every server on the host;
   - `monthly = 730 * hourly`, `first12 = 730 * hourly * 12 + upfront`, and the
     payment split in section 7.
5. **Write `dhRecommendationWorkflow`, `dhCostTableAllItems` and
   `dhPricingMap`**, then let the existing `dedicatedHostsMath`, `sqlSummary`
   and `windowsSummary` run unchanged. Those three already implement the
   arithmetic in this report (`src/engine/template.ts`).
6. **Fail closed only when the job cannot be reached**, not when the layout is
   unusual. If the job is reachable, every case above is priceable.

If the engine must stay offline and the job may not be called, the alternative
is to embed the observed mapping and the family catalogue. That is not
recommended: the family/packing rule is the part this probe could not prove, so
an offline table would be a guess outside the observed cases.

## 10. UI defects observed (fix or reproduce deliberately)

- **Trailing-newline crash.** A CSV ending in `\n` crashes the page with
  `TypeError: Cannot read properties of undefined (reading 'toUpperCase')`.
  The parser keeps the empty final row. Write CSV without a trailing newline.
  Screenshot `w18-dh-03-first-upload.png`.
- **Floating-point capacity text.** c5d 2/4 shows
  `2.780000000000001% (2 of 72 used)` in the review table. The value is
  `100 - 97.22` without display rounding. Screenshot `w18-dh-06`.
- **Wrong capacity denominator.** 4 vCPU / 16 GB matches `c5d.2xlarge`
  (8 vCPU) on a 72 vCPU host, with 64 unallocated. The review table shows
  `11.11% (4 of 68 used)`: it uses the requested 4 vCPU plus the 64 unallocated,
  not the matched 8 or the host 72. This is internally inconsistent. Screenshot
  `w18-dh-14-four16-review-capacity-bug.png`.
- **Missing instance rates.** `m5d.16xlarge` and `r5d.16xlarge` are absent from
  the `ec2-winsql-calc` Host/Windows index, so the cost table adds 0 for the
  Windows licence and under-prices the row. m5d 64/256 shows 3.76 / 2,744.07;
  r5d 64/512 shows 4.79 / 3,496.70. Screenshot `w18-dh-16`.
- **Formatting drops a trailing zero.** The 5 x 2/4 first-12-months row shows
  `25,009.8`; the r5d row shows `3,496.7` while the total shows `3,496.70`.
- **Empty-state grammar.** "Dedicated Hosts generate automatically when your
  machine specification are uploaded." Copy it verbatim if byte-identical
  rendering is required.

## 11. Reproduction

- Browser session: `AGENT_BROWSER_SESSION=aws-cal-w18-dh-probe`.
- Open `https://calculator.aws/#/addService/windowsWorkloads`, click the
  "Amazon EC2 Dedicated Hosts" radio, upload a CSV with the six headers and no
  trailing newline.
- A one-row CSV that produces the c5d 2/4 case:

```
Machine Specification,OS Edition,SQL Edition,VCPU,Memory (GB),Quantity
srv-a,Windows Server Standard 2019,SQL Server Standard 2019,2,4,1
```

- The raw request/response pairs for c5d 1 x 2/4, c5d 1 x 4/16, z1d 1 x 4/256,
  c5d 5 x 2/4, c5d + m6a, SQL Enterprise and Windows Datacenter are in
  `receipts/w18-dedicated-hosts-probe.json` under `rawCases`.
- The full single-machine matrix, host price table, grouping cases, licence
  examples, summary rows, cost rows and defect list are in the same JSON.
- `npm run typecheck`, `npm run lint` and `npm test` were run on this branch
  with no code changes: typecheck and lint are clean, and the suite is 271/271.
