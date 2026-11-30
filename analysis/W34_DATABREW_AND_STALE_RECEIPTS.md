# W34: the DataBrew line that moved, and the receipts that can no longer be re-read

Branch `cardovaeric/w34-databrew` from `main` at `603939a` (379/379 green).

The audit that opened this work replayed the ledger and found
`publish2-w23-awsGlue-children-use2` frozen at 537.80 while the engine now builds
514.21, the whole difference on `awsGlueDataBrewInteractiveSessions`
(25.00 -> 1.41). A ledger row that says `pass` at a figure the engine no longer
produces claims proof of something we do not believe, so the fixture was
replayed against live before anything was re-minted.

## 1. What live produces

Fresh publication of the unchanged fixture (no reuse: the payload changed, so a
reuse read would be refused):

- link: https://calculator.aws/#/estimate?id=87dd3633999318b48fc62e13d81fae67e4f33270
- read-only page: monthly 514.21 USD, upfront 0.00 USD, 12 months 6,170.52 USD
- editor recompute (`Update estimate`): 514.21, nine rows, zero mismatches, and
  **the DataBrew row itself recomputes at 1.41 USD**
- receipt `receipts/w23-awsGlue-children.json` (`verdict: pass`,
  `oracle.verdict: pass`), screenshot `receipts/screenshots/w23-awsGlue-children.png`

Live says 514.21 and 1.41 on that row. The engine did not regress; the receipt
was stale. Note which read is evidence: the read-only page echoes the stored
payload's `serviceCost` (that is why the 28 stale links in section 4 still
display their old totals), so the editor recompute is what backs the row.

## 2. What moved it

Not any of the three pricing rules: it is the saved-duration-unit fix
`5622e5d` (merge `2f0bdbd`). Measured by building the same fixture at each
commit:

| commit | what it is | saved `durationForDataBrewJob` | DataBrew row |
| --- | --- | --- | ---: |
| `43024b8` | before the uniform zero fallback | `{value: 10, unit: "hr"}` | 25.00 |
| `9ac1381` | uniform zero-fallback rule | `{value: 10, unit: "hr"}` | 25.00 |
| `978d1d3` | region-less bucket fallback | `{value: 10, unit: "hr"}` | 25.00 |
| `e4e620e` | column-valued price rule | `{value: 10, unit: "hr"}` | 25.00 |
| `2f0bdbd` | saved duration unit, row naming | `{value: 10, unit: "min"}` | 1.41 |

The definition `awsGlueDataBrewInteractiveSessions` (bundle
`data/awsGlueDataBrewInteractiveSessions/en_US.json`) prices the row as

```
1 session x $1.00  +  nodes x duration(hr) x $0.48
```

`durationForDataBrewJob` is a `durationInput` whose options are
`min | sec | hr` and which declares **no** `defaultDuration`. The fixture leaves
it at the default 10, so the unit is whatever the engine decides:

- old: `override.unit ?? defaultDuration ?? outputDurationUnit` fell through to
  `outputDurationUnit: "hr"`, so a default 10-minute job was priced as 10 hours:
  `1 x 1.00 + 5 x 10 x 0.48 = 25.00`.
- new: live's `_getDefaultOption` (bundle `490612`, documented in
  `analysis/W28_UNIT_LOSS_REPORT.md`) matches `defaultDuration` against option
  *values* and otherwise takes `options[0]`, which is `min`. `5622e5d` writes
  that option, so live's `calculateDuration` (ROUND_UP, 2dp) turns 10 min into
  0.17 hr: `1 x 1.00 + 5 x 0.17 x 0.48 = 1.408 -> 1.41`.

Which side was right: the new one. The old figure rested on a unit the engine
invented (`outputDurationUnit`) where live rehydrates the first dropdown option,
and live's own editor recompute of the new payload returns 1.41 on that row and
514.21 on the estimate. Nothing about live's price data changed: both meters
still resolve in us-east-2 at 1.00 per session and 0.48 per node-hour.

The same defect also shows in the row's summary text, which is what a reader can
check without the bundle: the old receipt's other Glue children say
"Duration ... (0 hours per month)" where live renders minutes.

## 3. What was re-minted

- `receipts/w23-awsGlue-children.json` + `receipts/screenshots/w23-awsGlue-children.png`:
  fresh link `87dd36339993`, `origin: published`, pass on both render and editor
  recompute.
- `src/ledger.ts`: `expectedMonthlyCents` 53780 -> 51421, and the note now
  records the cause, the 1.41 line, and the superseded receipt.
- `receipts/superseded/w23-awsGlue-children-superseded-databrew-unit-hours-for-minutes.json`
  (+ `.png`): the old receipt, 537.80 with 25.00 on that row. The suffix says
  why it is superseded: the DataBrew duration was saved in hours where live
  rehydrates minutes.

`COVERAGE.md` is not regenerated on this branch (per the task); the row's native
figure there still reads 537.80 until the tracker pass that merges this.

## 4. The rows whose payload no longer builds but whose total is unchanged

Method, and it is the same test `publish --reuse` applies: fetch the payload each
receipt's link actually holds (`https://d3knqfixx3sbls.cloudfront.net/<savedKey>`),
undo live's HTML encoding, hash `canonicalPayload`, and compare with
`canonicalPayload` of a fresh build of the current fixture. A mismatch means the
link cannot be re-read as evidence without posting a new one.

At `603939a` + this branch: 126 ledger rows have a receipt and all declare
`pass`. 98 re-read to the payload the engine builds today. 28 do not, and after
the Glue re-mint **every one of them keeps its total**, so no other row hid a
figure. (Before the re-mint it was 29, with Glue the one that moved - the audit's
30/29/1 counts one more stale-but-equal row; the difference is one row only and
does not touch any figure.)

What actually differs in those 28 payloads - none of it is priced:

- **24 differ only in the estimate `name`.** The fixtures were renamed after
  their receipts were minted (`axi-e2e prep-b-04` -> `axi-e2e Prep B 04`). The
  name is part of the canonical payload, so reuse refuses, even though every
  component, cost and summary is identical.
- **4 differ only in a `serviceName` label.** `p0-ec2-advanced-use2` and
  `prep-a-02-use2-use1` write a `serviceName` with a trailing/leading space that
  live stores trimmed; `w23-amazonQuickSight-children-use1-use2` and
  `prep-b-01-slice-b-use1-use2` write `Amazon QuickSight Alerts & Anomaly
  Detection` where live stores `&amp;` - the live-text undo covers
  `configSummary` but not `serviceName`.

| row | what differs |
| --- | --- |
| s3-standard-100gb-use2 | name |
| lambda-free-tier-10m-use2 | name |
| fsx-lustre-use2 | name |
| keyspaces-percent-input-use2 | name |
| publish2-fallback-cognito-lite-use2 | name |
| publish2-w23-sns-children-use2 | name |
| fallback-firewall-manager-full-use2 | name |
| fallback-transcribe-batch-minutes-use2 | name |
| prep-b-04-use2-use1 | name |
| prep-c-03-backup-size-two-use2 | name |
| prep-c-12-professional-services-use2 | name |
| prep-c-18-bedrock-qwen-use2 | name |
| prep-c-23-workflow3-use2 | name |
| w23-amazonBedrockAgentCore-children-use2 | name |
| w23-awsBackup-children-1-use2 | name |
| w23-awsBackup-children-2-use2 | name |
| fallback-firewall-manager-full-us-east-1 | name |
| publish2-prep-a-05-use2 | name |
| publish2-prep-b-06-use2 | name |
| publish2-prep-c-08-rekognition-use2 | name |
| publish2-prep-c-14-bedrock-providers-use2 | name |
| publish2-prep-c-20-bedrock-openai-use2 | name |
| publish2-prep-c-26-location-routes-use2 | name |
| publish2-w23-awsSystemsManager-children-use2 | name |
| p0-ec2-advanced-use2 | serviceName trailing space |
| prep-a-02-use2-use1 | serviceName leading space |
| w23-amazonQuickSight-children-use1-use2 | serviceName `&` vs `&amp;` |
| prep-b-01-slice-b-use1-use2 | serviceName `&` vs `&amp;` |

### Recommendation

Do not re-mint these 28. A new link would reproduce the same figures and prove
nothing new, and the fixture names and labels that made them stale are exactly
the payload the next rename would invalidate again. Three changes instead, in
this order:

1. **Narrow the reuse hash to the priced configuration.** `name` and
   `serviceName` are labels, not configuration: the reuse check exists so a
   receipt can only be evidence about one configuration, and a rename should not
   be able to break that. Dropping the estimate `name` from the canonical
   payload returns 24 of these 28 rows to re-verifiable with zero publishes, and
   a re-read still diffs the rendered labels against the link, so nothing about
   presentation goes unchecked. Trimming `serviceName` and extending the
   live-text undo to it does the same for the other 4 (that part is an engine
   text fix, not a hash question).
2. **Add the reader-facing `re-verifiable` column to the tracker.** `pass` alone
   cannot say whether a row can be checked again, and a pass that silently
   cannot is the defect this audit is about. One column with `yes`, `stale`
   (link payload differs from today's build), `no-payload-hash` (minted before
   the canonical hash), and `link-gone`, computed by the same live-payload
   comparison used here, and reused by `npm run ledger` so the tracker and the
   ledger cannot disagree. This should be live-derived, not receipt-derived:
   17 receipts predate the canonical hash and their recorded `payloadHash` can
   never be compared with a current build.
3. **Keep the superseded pattern for anything that moves a figure.** Only a row
   whose number moves (as Glue did) earns a new link; everything else stays a
   stale-but-equal receipt with the reason written down.
