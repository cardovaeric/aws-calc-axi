# W13 media selector children report

Both P1 media parents were already served and priced; the only gap was evidence.
This wave adds the missing child receipts and ledger rows. No engine or data
file changed.

## Which children were unproved, and why

| Parent | Served children | Proved before | Unproved before | Why it was unproved |
| --- | --- | --- | --- | --- |
| `awsElementalMediaLive` | 4: `mediaLiveInput1`, `mediaLiveOutput1`, `mediaLiveAudioAddOns`, `mediaLiveAnywhereChannel` | `mediaLiveInput1`, `mediaLiveOutput1` (`receipts/w11-medialive-output.json`) | `mediaLiveAudioAddOns`, `mediaLiveAnywhereChannel` | no receipt was ever published for either child; `examples/w10-step1-medialive-mediaconvert.yaml` declared both, but that batch ran out of publish budget |
| `elementalMediaConvert` | 2: `outputConfiguration1`, `outputConfiguration2` | `outputConfiguration1` (`receipts/w11-mediaconvert-tiers.json`) | `outputConfiguration2` | no receipt was published for the second output configuration; the W10 fixture declared it with no usage input, so it priced 0.00 |

The live selector definitions list exactly these children
(`awsElementalMediaLive` templates: `mediaLiveInput1`, `mediaLiveOutput1`,
`mediaLiveAudioAddOns`, `mediaLiveAnywhereChannel`; `elementalMediaConvert`
templates: `outputConfiguration1`, `outputConfiguration2`), and every child has
a live definition and manifest entry. There are no phantom children on either
parent, unlike Amazon WorkSpaces.

## Receipts published

Two new receipts, three children proved. Both verdicts are `pass` with empty
`mismatches` and empty `oracle.mismatches`.

| Child | Receipt | Native | Live rendered | Oracle recompute | Difference |
| --- | --- | --- | --- | --- | --- |
| `mediaLiveAudioAddOns` | `receipts/w13-medialive-addons-anywhere.json` | 219.00 | 219.00 USD | 219.00 USD | none |
| `mediaLiveAnywhereChannel` | `receipts/w13-medialive-addons-anywhere.json` | 97.53 | 97.53 USD | 97.53 USD | none |
| `outputConfiguration2` | `receipts/w13-mediaconvert-output2.json` | 30.00 | 30.00 USD | 30.00 USD | none |

Estimate totals, all matched to the cent:

- MediaLive pair: 316.53 monthly, 0.00 upfront, 3,798.36 over 12 months.
  `https://calculator.aws/#/estimate?id=39888108c2b39d4bb1d43341200b8cd2998bcd81`
  (render pass; oracle is a second published probe,
  `#/estimate?id=4bdbc5fee298852792181d886c565700eb7b0245`, recomputed by the
  share page). Screenshot: `receipts/screenshots/w13-medialive-addons-anywhere-use2.png`.
- MediaConvert output configuration 2: 30.00 monthly, 0.00 upfront, 360.00 over
  12 months.
  `https://calculator.aws/#/estimate?id=82f3b18e70fa2dadb388906678cdfb8eb1c8d158`
  (render pass; editor recompute behind Update estimate, no extra link).
  Screenshot: `receipts/screenshots/w13-mediaconvert-output2-use2.png`.

Fixtures: `examples/w13-medialive-addons-and-anywhere.yaml` (Advanced Audio
add-on, 1 channel at the 730 On Demand hours default; Anywhere channel, 2
channels per hour at 730 hours on the default Up to AVC-SD channel type) and
`examples/w13-mediaconvert-output2.yaml` (AVC, Basic tier, 1,000 minutes per
month).

Ledger rows added: `w13-medialive-addons-anywhere-use2` (31653 cents, oracle
`probe`) and `w13-mediaconvert-output2-use2` (3000 cents, oracle `editor`).

## Publishes used

3 of the 4 available: 2 for the MediaLive receipt (the published link plus the
probe link behind `--oracle`) and 1 for the MediaConvert receipt
(`--oracle-editor` adds no link). The daily counter reads 24 of 25.

## What remains unproved

Nothing on either parent. The regenerated matrix reads
`awsElementalMediaLive` 4 of 4 (`Done - ledger receipt`) and
`elementalMediaConvert` 2 of 2 (`Done - ledger receipt`), with all four and both
child rows moved from `Phase 1 - receipts` to `Done - ledger receipt`.

## Engine defects exposed

None. Both children priced correctly on the first attempt and the live pages
agreed with the native maths and config summaries to the cent. The one trap is a
fixture requirement, not an engine defect: `outputConfiguration2` has no default
for its hidden `outputUsageBasic`/`outputUsagePro` inputs, so a spec that omits
the usage input prices 0.00, exactly as the live form does with its usage rows
left empty.
