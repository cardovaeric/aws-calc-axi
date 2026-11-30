# W11 EC2 precompute fix

Branch `cardovaeric/w11-ec2-precompute-fix`, based on `cdff8ae`, commit `5062e28`.
Not pushed and not merged. `scripts/coverage.ts` and `src/ledger.ts` were not touched.

## Root cause

`src/engine/template.ts` `precomputeInputs` built its own `evaluateInput` context but
did not include `ec2`, `regionCode`, or `get`. The later input path does include all
three. Before the MediaLive ordering change, the precompute pass did not exist, so a
visible `ec2InstanceSearch` was evaluated after the card's `ec2PriceFetcher` had put
its index in the runtime. The precompute pass now reaches that input first and
`requireEc2` throws because `ec2` was missing from its context.

## Why this matches live

The live input-section hydrator `De` walks every component of a visible card
(`analysis/bundle.js` offset 2981338). Its `e = component.hasOwnProperty("displayIf")`
flag does not skip evaluation; it only changes whether an error is collected
(`catch(E){e||(m.add(p),y.push(E.message))}`, offset 2985000). The EC2 instance index
comes from the card's visible `ec2PriceFetcher`, not from the instance search, so
live already has the index for a search that sits in a false branch. Threading the
prefetched `ec2` into the precompute context therefore matches live rather than
adding a fetch.

Our precompute still checks `displayIf` before evaluating an input, so a hidden
`ec2InstanceSearch` is skipped and does not demand EC2 data it will not use. A new
test covers both halves: hidden search with no `ec2` context is harmless, visible
search with no prefetch still fails closed.

## Change

`src/engine/template.ts` now passes `regionCode`, `...(context.ec2 ? { ec2 } : {})`,
and `get: (id) => runtime.values.get(id)` into the precompute `evaluateInput` call,
matching the later evaluation path.

`tests/ec2.test.ts` adds "a hidden ec2InstanceSearch does not require prefetched EC2
data", which also asserts a visible search without a prefetch still throws.

## Verification

- `npm run typecheck`: pass.
- `npm test`: 223 pass, 0 fail (was 221/222 on merged main).
- `npm run lint`: pass.
- `npm run coverage -- --evaluate --offline`: static classes unchanged (`clean` 438,
  `blocked:subtype` 3). Runtime for `ec2Enhancement` and `eC2Next` moved from
  `unsupported` to `ok` in both regions because the precompute pass now has the EC2
  index. `analysis/coverage-matrix.csv` and `analysis/COVERAGE_TABLE.md` are left
  uncommitted for the tracker owner.
- Existing live links re-read with `verify`: all four pass.

| Receipt | Live and native |
| --- | --- |
| `receipts/w11-sqlserver-pricing.json` | 1,474.64 monthly: 724.71 defaults, 715.51 off, 34.42 Express |
| `receipts/w11-medialive-output.json` | 989.88 monthly: 87.60 input, 258.42 SD, 643.86 HD |
| `receipts/w11-mediaconvert-tiers.json` | 78.00 monthly: 30.00 Basic, 48.00 Professional |
| `receipts/w11-workspaces-pools.json` | 4,065.08 monthly across the four WorkSpaces children |

No receipt number moved.
