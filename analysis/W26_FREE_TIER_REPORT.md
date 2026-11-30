# W26 - the free tier that was never subtracted (MGN)

## The defect

`examples/prep-a-02.yaml` priced AWS Application Migration Service at upfront 16.80 and total12m
512,613.72. The live editor's recompute of the same configuration is upfront 0.00 and total12m
512,596.92 - the difference is exactly that 16.80.

The read-only estimate page echoes our saved payload, so the wrong number renders as if it were
correct. Only the editor's recompute exposes it, which is why the receipt for this fixture is
evidence of a real failure rather than a rendering gap.

## The live mechanism, from `analysis/bundle.js`

The bundle was re-fetched from
`https://calculator.aws/42c3e45d-da28-4f7f-9043-598b787291c1/static/js/bundle.js`
(9,867,148 bytes, sha256 `adbd5f41de571332731f4900784216ad1e26b0473d17449e21e271d61f0ada9c`,
matching the capture the earlier findings cite). Offsets are byte offsets into that file.

| Offset | Code | Rule |
| --- | --- | --- |
| 2010049 | `{displayState: !0}` | every component starts visible |
| 2011128 | `getInputComponentsTobeDeleted` | collects the component (or every component of a card) when `displayIf` goes false |
| 2011241 | `e(Object(s.c)(r))` | dispatches the delete, so a hidden input leaves `calculationComponents` |
| 2017750 | `!1!==e.calculationComponents[...][n.variableId].displayState` | basicMaths collects an operand only when the component exists, has a value and `displayState !== false` |
| 817607 | `function s(e,t){const r=Number(e),n=Number(t);...}` | ordering comparisons coerce; a missing or non-numeric side becomes 0 |
| 2440794 | subtraction function | `minValue` destructure |
| 2440852 | `if(a.some(...))return{value:0,calculationString:""}` | subtraction: a required operand absent from `stateVariables` yields 0 |
| 1127130 | multiplication function (module 224) | required operands must be present **and non-zero** |

MGN's live definition (`.../data/awsApplicationMigrationSvc/en_US.json`) declares:

```
serviceUsage   = numberOfServers x numberOfHours                              (no displayIf)
freeHours      = numberOfServers x 2,160    displayIf numberOfHours > 2,160
remainingHours = serviceUsage - freeHours   displayIf serviceUsage > freeHours
upFrontCost    = remainingHours x normalPrice          decimalPlaces 2
totalPriceDisplay = priceDisplay, costType Upfront, subTotalRefer upFrontCost
```

The 2,160 is the free migration period per server (90 days continuously; the card's `helpText` says
so). At 20 servers x 20 hours: `serviceUsage` = 400, `freeHours` would be 20 x 2,160 = 43,200, but
20 is not greater than 2,160, so `freeHours` is hidden and never enters `stateVariables`. The gate
on `remainingHours` still evaluates true because the absent `freeHours` coerces to 0 (817607), so
the subtraction is attempted; its required operand is missing, so it returns 0 (2440852). The
multiplication then fails its required-non-zero check and is 0 too, which is the 0.00 subtotal.

## The engine divergence and the fix

`setHidden` in `src/engine/template.ts` deleted hidden inputs but wrote **0** for hidden maths and
variables, with a comment claiming live zeroes them. The zero satisfied the subtraction's required
operand, so `remainingHours = 400 - 0` and `upFrontCost = 400 x 0.042 = 16.80`.

The fix deletes every component hidden by `displayIf`, so a hidden component can never satisfy a
required maths operand. This is component behaviour, not a service special case.

## Is the pattern shared?

The free tiers proven early are constant subtractions evaluated unconditionally, so the zeroing
never applied to them: Lambda (`..._generated_5 = requests - 1,000,000`, a separate
`lambdaWithFreeTier` template), EBS gp3 (`gp3IOPSFree = gp3Iops - 3,000`), RDS gp3
(`billableGp3IOPS`, `billableProvisionedThroughput`), and the S3 storage tiers.

MGN is a per-server allowance, so it cannot be a constant: the definition turns it into a maths
component `servers x 2,160` gated on the per-server hours. A scan of all 442 cached definitions
finds exactly one definition with that shape - a gated multiplication whose constant is also the
threshold in its own `displayIf`, feeding a required subtraction.

Nearest neighbours, none of which billed inside a free tier:

| Service | Allowance | Why it was safe |
| --- | --- | --- |
| AWS Wickr | `free_guest_users = users x 2` | the allowance and the subtraction share the `add_ons == 1` gate, so the allowance is never hidden while the subtraction runs. 10 users + 100 guests prices at 210.00 monthly (80 billable guests x 2.00 + 10 x 5.00) both before and after the fix; 50.00 both ways with guests disabled. |
| FSx for Windows | `totDefaultProvisionedIOPS = storageCapacity x 3` | a default baseline, not a free tier; its other operand is an input gated on the same `ProvisionedSSDIOPS == UserProvisionedIOPS` mode. |

Why MGN missed the rule: the engine already deleted hidden inputs (with a test), but the "absent,
not zero" rule was not applied to hidden maths. Constant-subtraction free tiers never need a
`displayIf`, so nothing had exercised that path.

## Before and after

`tests/free-tier.test.ts` evaluates the live template
(`tests/fixtures/mgn-free-tier.definition.json`) against the real rate
(`.../meteredUnitMaps/applicationmigrationsvc/USD/current/applicationmigrationsvc.json`,
`Normal Server Migration` = 0.042 in US East (Ohio)).

| Configuration | Old engine | Now | Live editor |
| --- | --- | --- | --- |
| 20 servers x 20 hours | 16.80 | 0.00 | 0.00 |
| 20 servers x 2,160 hours | 1,814.40 | 0.00 | 0.00 |
| 20 servers x 2,161 hours | 0.84 | 0.84 | 0.84 |

The first two tests fail on the pre-fix code with `actual: 16.8 / expected: 0` and
`actual: 1814.4 / expected: 0`. A fourth test in `tests/engine-edge.test.ts` proves the general
rule with a synthetic shape and fails on the old code with `actual: 10 / expected: 0`.

End to end, `examples/prep-a-02.yaml` now costs upfront 0 and total12m 512,596.92, matching the
editor. A sweep of all 132 example estimates changed only that fixture.

## Checks

- `npm run typecheck`, `npm run lint`: clean.
- `npm test`: 326/326 (322 existing + 4 new).
- `npm run coverage -- --evaluate --offline`: 441 rows, `blocked:subtype=1`, `clean=440`; the
  regenerated matrix and table are byte-identical to the committed ones.

## Found but not changed

- `analysis/PREPARED_A.json` still records the old MGN totals for `prep-a-02` (upfront 16.8,
  total12m 512,613.72). It is a captured baseline, not consumed by code; re-baseline it with the
  publish worker's re-verification.
- A hidden maths component no longer keeps a value, so a later `displayIf` `==` on it is false.
  That matches live (817607 returns false when either side is `undefined`) and is an improvement,
  not a behaviour left behind.
- `amazonPolly`'s offline failure message is nondeterministic (a `Promise.all` race between its four
  children, each missing a price in the cache). Pre-existing and unrelated to this change.
- `src/verify.ts` (owned by another worker) still compares the rendered public page with our
  payload, so it cannot catch this class of defect. A publish receipt is not a recompute.
