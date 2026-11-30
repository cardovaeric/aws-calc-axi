# Decisions

Decisions made during implementation without the plan owner present. Each one is scoped, dated,
and reversible. Anything that changes a locked plan decision is called out explicitly.

## D-001: Run TypeScript source directly on Node 24 (2026-11-23)

The CLI executes `.ts` files through Node's built-in type stripping instead of a build step.
`tsc --noEmit` is the type gate. No `dist/`, no bundler, no source maps to maintain.

Trade-off: no `enum`, `namespace`, parameter properties, or `import =` (enforced by
`erasableSyntaxOnly`). We use `as const` objects instead. If a dependency ever requires
codegen-only syntax, add a build step rather than weakening the flag.

## D-002: CLI shell from `axi-sdk-js` (2026-11-23)

`runAxiCli` provides dispatch, TOON rendering, structured errors, exit code mapping, and the
`--version` fast-path contract. Flag parsing and validation are ours (`src/cli/args.ts`) because
each command owns its flag set and error text.

Consequence: the SDK's built-in `update` command is registered only when the tool does not
register its own. The plan defines `update --check|--apply` as data-plane refresh; until that
command lands, the SDK built-in appears. A follow-up registers our own `update` to shadow it.

## D-003: Fail closed on unknown component subtypes (2026-11-23)

The live engine sets unknown math to zero. We throw `UNSUPPORTED_COMPONENT` with the service,
template, card, and component id instead. This follows PLAN.md ("never publish a guessed zero")
and turns every new subtype into an explicit adapter task.

Display-only components (`bodyText`, `headerText`, `alert`, `condition`, `conversionDisplay`) are
skipped safely because they never feed cost.

## D-004: Unit conversion tables copied from the live bundle (2026-11-23)

`analysis/bundle.js` contains the exact size/time/frequency conversion tables used by the web app.
They are transcribed into `src/engine/units.ts` rather than re-derived, because the live tables
contain deliberate rounding (for example `hour -> month` is `1/730`). The extraction commands are
documented in `analysis/FINDINGS.md`. Time and frequency tables are indexed `[target][source]`;
the size table is `[source][target]`. Tests pin the orientation.

## D-005: Group subtotal and total cost shape (2026-11-23)

Captured payloads show:

- `services[].serviceCost` includes `upfront` only when the template declares an Upfront cost
  display (EC2 keeps `upfront: 0`; Lambda omits it).
- `groupSubtotal` is the sum of direct child services, and is `{}` when zero.
- `group.totalCost` and top-level `totalCost` always carry `monthly` and `upfront`.
- Support is not stored in `totalCost`; the share page recomputes it.

The builder mirrors this. Rendering is the gate, so any residual shape difference shows up as a
verifier mismatch rather than a silent pass.

## D-006: Link expiry is computed, not read from the page (2026-11-23)

The read-only share page has no expiry control (only Export). The share modal documents a
one-year lifetime. Receipts compute `expires = createdOn + 1 year` and record the rendered
read-only banner ("last updated on ..."). If the page later exposes an expiry element, the
verifier should read it instead.

## D-007: Daily publish budget in the client (2026-11-23)

`publish` refuses to create more than 25 links per UTC day (override with
`AWSCALC_MAX_PUBLISHES_PER_DAY`). Links are public and the save endpoint is unauthenticated, so a
hard client-side cap keeps accidental loops from publishing garbage. Counter lives in
`~/.cache/aws-calc-axi/publishes.json`.

## D-008: Browser session naming (2026-11-23)

The verifier uses `aws-cal-axi-e2e` by default, overridable with `--session` or
`AGENT_BROWSER_SESSION`. The session is closed at the end of an interactive session, not after
every publish, so repeated verifications reuse one browser.

Addendum 2026-11-24: the E2E matrix harness (`e2e/matrix.test.ts`) appends the worktree name
(`aws-cal-axi-e2e-<worktree>`) to its default. Several worktrees run at once, and sharing one
session lets a concurrent run navigate the browser away mid-read: 13 ledger rows failed with
timeouts or another estimate's title until the session was scoped per worktree. The CLI's
documented default is unchanged.

## D-009: Publish with the native `metaData.source` (2026-11-23)

The share page trusts stored service costs only when `metaData.source` is the calculator's own
value; for any other source it recomputes the estimate from `calculationComponents` on load. We
publish `source: "calculator-platform"` so a link renders exactly like a native estimate, which is
what PLAN.md describes as a normal public link. Math parity is proven separately with a recompute
probe: a second copy published with a different source, whose page is the live UI recomputation.
Both URLs are recorded in each receipt so the oracle can be re-read without publishing again.

## D-010: Link reuse from receipts (2026-11-23)

`publish --receipt <path>` hashes the parsed spec. When the receipt's hash matches and
`--force-publish` is absent, the existing public link and oracle probe are re-verified instead of
publishing new ones. This keeps the live-link budget for genuinely new fixtures.

## D-011: P2 link budget exception (2026-11-23)

The session cap is 25 public links. The P0/P1 receipts, the oracle probes, and early exploration
used 25. The mandatory P2 group + support render receipt needed one more link, created with
`AWSCALC_MAX_PUBLISHES_PER_DAY=26` for that single publish and nothing after it. The default cap
stays 25.

## D-012: Group rows are verified from the service table (2026-11-23)

On the landing page of a grouped estimate, the service table lists top-level group rows with
their subtotals, not the services inside them. The verifier expects `groupRows` (top-level groups)
instead of individual service rows when services live in groups, and still checks the group tree
and the recomputed support row.

## D-013: Definition defaults follow the live UI fallbacks (2026-11-23)

A dropdown with no `defaultDropDownItem` selects its first option, and a declared default that is
not in the option list also falls back to the first option. This mirrors the live dropdown state
initialization and unlocks services such as API Gateway where the meaningful default is "None"
(`[ZERO_COST]`). Explicit user overrides that name an unknown option still fail closed with the
valid ids.

## D-014: Validations use the unit the live UI validates (2026-11-23)

File size validations are expressed in the component's output unit (for example a memory cap of
10 GB while the input is in MB), so they run after conversion. Frequency and duration validations
run on the entered amount, before conversion. Defaults provided by the definition are not
rejected when they violate their own validations; user overrides are. This keeps the engine
aligned with the form while refusing bad user input.

## D-015: Native goldens while the link budget is spent (2026-11-23)

Four fixtures (X-Ray, CloudFormation, EventBridge, Athena) compute natively and are frozen in
`e2e/golden-natives.test.ts`, but they do not have a public render receipt yet because the daily
link budget was exhausted by the P0-P2 gates. They are not ledger rows: the ledger only counts
rows whose public page was rendered. The next session publishes them and adds the rows.

## D-016: `update` means the data plane, not the npm package (2026-11-23)

The CLI registers its own `update --check|--apply`, which shadows the SDK's built-in npm
self-update. `--check` fetches fresh manifest, region map, runtime config, and locations and
reports per-source drift without writing; `--apply` refreshes the cache. `--definitions` extends
the check to all 441 definitions. The plan treats the data plane as a dependency with drift
detection, so this is the intended meaning of `update`.

## D-017: Publish budget for this session (2026-11-23)

The day started at 26 links (D-011) against a 25/day cap. The mandated work for this session
needed: four fixture receipts with probe oracles (8 links), data transfer research probes (4),
one receipt for the data transfer fixture (1, editor oracle reuses the native link), one receipt
for the first column-form fixture with its probe (2), and republishing SNS and SQS because the
engine now writes the live contract's `tb_month` default for untouched data transfer rows
(4). The default cap stays 25; each publish above it used an explicit
`AWSCALC_MAX_PUBLISHES_PER_DAY` value (42-46) and the counter stopped at 46 for the day.
No further links were created after the receipts above.

## D-018: Data transfer pricing follows the live pipeline, including its quirks (2026-11-23)

`src/engine/data-transfer.ts` reproduces `processPrices` / `calculateTransferBlockPrice`:
per-destination tier groups, the region-wide most-common group, destination overrides, the
intra-region double charge, and the tier clamp used by the form. Two consequences are deliberate:

- Every meter that applies to one destination is summed. US East (N. Virginia) from Ohio costs
  `1024 * (0.01 + 0.015) = 25.60` per TB because the inter-region and multipath-resilience meters
  both apply; the live editor shows the same number, so parity wins over intuition.
- A row with an amount but no source/destination selection fails closed. The live form quietly
  bills 0 in that state; publishing a guessed zero contradicts PLAN.md.

The read-only share page does not rehydrate `dataTransferV2` (a foreign-source probe renders 0),
while the editor recomputes the saved rows correctly. `publish --oracle-editor` therefore opens
the published link, clicks "Update estimate", and diffs the editor page. Receipts record
`oracle.kind` as `probe` or `editor-recompute`; older receipts without `kind` are treated as
probes. The ledger accepts `editor` rows and the E2E matrix re-runs the same editor recompute.
The editor oracle compares costs, not summaries: the editor rebuilds the summary before the UI
string table settles, so `(0 TB per month)` and `(0 tb_month)` can both appear. Summary shape is
covered by unit tests and by the stored native render, where the text is ours.

## D-019: Untouched data transfer rows use the live `tb_month` default (2026-11-23)

Captured native payloads (`analysis/estimate.json`, `analysis/s3-payload.json`) show that an
untouched `dataTransferV2` row is saved as `value: ""`, `unit: "tb_month"`, with an empty
`fromRegion`/`toRegion`. The engine previously wrote `gb` from `preferredUnit` and summarized
"(0 gb)". It now writes the live shape and `"DT <type>: <region> (0 TB per month)"`. SNS and SQS
were republished because their stored payloads carried the old units; their costs did not change.

## D-020: columnFormIPM covers the simple PLC_2.0 subset first (2026-11-23)

`columnFormIPM` (71 definitions, 63 in us-east-2) is implemented for one row set per component,
`textInput` / `autoSuggest` / `dropDown` selectors, no dependent selectors, no aggregation
remaps, no derived tags, one price set, and the hourly or monthly model. The save format matches
the live converter (`{value: [{selectorId: {value}}]}`) and `calculationId` targets are exposed
to the maths section. `columnFormIPM` was added to the scanner's known set, so the inventory now
reports 106 fully supported services (57 evaluate with defaults; most column-form services still
need explicit selectors because the live form picks the first available option and this engine
fails closed instead).

Everything outside that subset fails closed with the component id and the unsupported feature:
tiered PLC_2.0 patterns, reserved/savings-plan models, utilization rows, dependent selectors,
`remap.constant`, `disableCalculation`, `subComponentsList`, `additionalPricingData`,
`exportTagsAsValue`, and repeatable rows. PLC_2.0 mappings are also excluded from the flat price
loader because they are selector trees, not metered unit maps.

## D-021: Broaden columnFormIPM and add throughput (2026-11-24)

Driven by the BINUS eDesk migration estimate, three generic gaps were closed:

- `throughput` inputs convert with the live binary table (kbps, mbps, gbps; output MBps) and
  validate the entered amount. This unlocked gp3/EBS and RDS storage inputs and moved 29 services
  into the implemented subtype set.
- `columnFormIPM` now supports `pricingUnitModel.riPricingTypes` selector patterns (including
  `$overridePriceKeyWith`), On-Demand rows with hidden dependent selectors, a utilization row
  billed at 100% (730 hours), `disableCalculation` components that expose rates without a
  subtotal, and `additionalPricingData` for Database Savings Plans (which still fails closed when
  that plan is selected). Empty selectors are omitted from saved rows and summaries like the
  live component tree.
- `concatenate` now supports `constant` operands and joins with no separator, matching the live
  engine. Joining with a space produced meter names that do not exist in the price files.

The scanner now reports 122 of 160 us-east-2 services in the implemented subtype set, 62
evaluating with defaults, 44 needing inputs, 0 unsupported subtype, 16 errors on bespoke
EC2/Windows/RDS definitions. Unit tests cover the new paths; the existing ledger rows still pass.

## D-022: BINUS eDesk migration estimate delivery (2026-11-24)

The user asked for one calculator link with two groups for
`BINUS_School_eDesk_Azure_to_AWS_Technical_Assessment_v1.docx`. The final link is
`https://calculator.aws/#/estimate?id=80c119fedeab83ca5fa8a7da79dad61d77c93374`, generated by
publishing the component payload, clicking "Update estimate", and sharing the recomputed
estimate. It shows Production (16 services, 1,429.13) and Non-production/DEV-UAT (14 services,
762.50), total 2,191.63/month.

Every service carries a real calculator component payload: native engine output where supported,
the live saved shape for EBS, ECR, ElastiCache, and a captured EC2 shape. The stored service
costs are the assessment's Section 7 line items, so the native-source page reproduces the
document to the cent. Clicking "Update estimate" would recompute supported rows at current
calculator rates (MSK, SES, CloudWatch metrics and data transfer differ slightly from the
assessment), which is expected data drift rather than a publish error.

This publish raised the day's link counter to 58 (D-017 covered the test receipts). It is a
single user-requested deliverable, not a ledger fixture; its payload, receipt, screenshots, and
build script live in the client project (`binus-edesk-q/`), and the evidence is in
`analysis/FINDINGS.md` section 12.

## D-023: FileSize wire units and descriptions in published estimates (2026-11-24)

The BINUS estimate exposed two payload conventions that the engine now enforces:

- A `fileSize` component's saved `unit` is always `<size>|<frequency>` (`gb|NA`, `gb|month`,
  `gb|hour`). A bare size override (`unit: "gb"`) used to be saved verbatim; the calculator then
  rendered "(100 undefined)" and ignored the input. The engine now keeps the component's default
  frequency when the override names only a size. This affected EBS, RDS, MSK, NAT, ALB, and
  CloudWatch storage inputs.
- Our short line text belongs in the service `description` field. The calculator recomputes
  `configSummary` from components on Update; putting custom text there is overwritten and hides
  the built-in summary. Published estimates should set `description` and leave `configSummary`
  empty.

The client link is generated through the calculator's own flow: publish the payload, click
"Update estimate", then "Share". The shared link stores the recomputed costs and the calculator's
summaries; the editor's "Cost updated" labels are not part of the read-only page. The final link
and the live-rate deltas are recorded in `analysis/FINDINGS.md` section 12 and D-022.

## D-024: Column forms hold one row; the tracker stops calling them repeatable (2026-11-24)

The coverage tracker used to add a `repeatable-rows` gap to every `columnFormIPM` definition and
to classify any definition with a column form as `partial`. That assumption was wrong, and the
task that asked for "repeatable rows" was built on it. Evidence, recorded in
`receipts/column-form-rows-probe.json` and `analysis/FINDINGS.md` section 13:

- The live component keeps one row. Its save format is an array, but both rehydration paths read
  `value[0]` (module 712 `ae`, used by the SaveAndShare path the editor's "Update estimate"
  button calls, and `ge` for reset/rehydrate), and the component UI has no add/remove row
  control.
- Two live probes prove it: a two-row DAX payload recomputes to row 0 (`558.45`, not the
  `930.75` sum), and a two-row CodeBuild payload recomputes to `9.00`; reversing the rows gives
  `1.50`. The behaviour is positional.
- A live-UI-created estimate with two CodeBuild configurations stores them as two services with
  one row each, not as two rows in one component.
- No definition declares the bundle's card-level `repeatable` (0 of 441), and the live data
  plane has no drift (`update --check --definitions`: 0 changed).

Decision: keep failing closed on more than one row, with a message that names the live
behaviour; drop `repeatable-rows` from the tracker; stop treating a column form as inherently
partial. The tracker now emits `regex-remap` for `remap.keyValue` keys that start with `/`,
because the live engine treats them as regular expressions and this engine does a plain lookup.

The honest coverage delta: 29 definitions moved from `partial:column-form` to `clean` (clean
353 to 382, partial 62 to 33, P1 35 to 24). Two of them (`amazonGameLiftStreams`,
`realTimeDocumentTranslation`) still fail closed at runtime on their default selector because the
default's price set is absent in the region; they need a fixture with an available selector, not
a repeatable-rows fix. Keyspaces, Timestream, FSx for Lustre, Redshift, ElastiCache and the other
column-form services with real gaps stay partial.

## D-025: Link budget for this session's column-form receipts (2026-11-24)

The P0 conformance run in the main worktree was publishing throughout this session, so the shared
counter moved from 76 to 90 while this work ran. This session published:

- one two-row DAX research probe (row 0 behaviour), one publish;
- one two-row CodeBuild research probe and its reversed-order variant, two publishes;
- one batch editor receipt for CodeBuild x2 + ElastiCache + MSK, one publish (a first attempt
  also included Keyspaces and failed the editor oracle by 0.06, see D-026; its link is not used
  by any receipt or ledger row);
- a live-UI-created estimate saved through the calculator's own Share flow (not this client's
  publisher, so it is outside the client cap).

Each publish above the default 25 used an explicit `AWSCALC_MAX_PUBLISHES_PER_DAY` value (80-95)
for that single publish. The default cap is unchanged, and the counter was left at the value the
main worktree's run reached.

## D-026: `percentInput` saves the entered percent, not the fraction (2026-11-24, done 2026-11-25)

The first batch receipt included Keyspaces and the editor oracle failed by exactly `0.06`:
native `25.69`, editor `25.63`. The editor's config summary showed `LOCAL_ONE reads (0.01)` where
the native summary shows `(1)`. The bundle's percent input (`Xe.handleInput`) keeps the raw
percent string in state, saves it with `Je.convertToSaveFormat` (`{value: e.value}`), and divides
by 100 only for the computed value. This engine saves the fraction, so a rehydrated `1` becomes
`0.01` and the reads line prices lower. Fix belongs in `src/engine/inputs.ts` (`percentInput`
saved value and summary), which another worker owns in this session; it was left untouched.
Until it lands, any published estimate with a percent input will disagree with the editor
recompute. The batch receipt therefore excludes Keyspaces, which keeps a native golden
(`examples/keyspaces-column-form.yaml`) and stays partial in the tracker.

Resolved on 2026-11-25 in the utilization worktree: `percentInput` now saves the entry
(`{value: <typed text>}`) while the engine value and the summary keep the fraction. Keyspaces was
republished and the editor recompute matches natively - `25.69 USD` with `LOCAL_ONE reads (1)` -
and the row is now `receipts/p1-keyspaces.json` with a ledger entry. The same work also landed
the P0 run's typed-amount fix that this one depends on: `allowDecimals` is checked on the amount
the user typed (`assertDecimals` in `requireNumeric`), not on a converted value, so 1000
operations per day is a valid integer entry that converts to 30416.67 per month. Evidence:
`analysis/FINDINGS.md` section 16.1.

## D-027: Dependent selectors, upfront totals, and the resolved prefetch (2026-11-24)

The live `columnFormIPM` selector state is rebuilt from data, not declared: an option set is the
aggregation row values for the selected primary value, or the regional price records for a
selector the mapping does not carry; a row that declares `dependent` is nested under that parent's
value; and a value the parent no longer offers is replaced by the row's `defaultValue` or the first
offered value (analysis/FINDINGS.md section 14). This engine now reproduces that, and the changes
are scoped as follows.

- **Resolution is native.** `src/engine/column-form.ts` builds the option tree, resolves rows in
  definition order (`resolveColumnFormSelectors`), and drops a selector that has no offered value.
  Saved rows therefore match what the live form holds: an On-Demand ElastiCache row has no
  `Term`/`Purchase option`, a Reserved row has both.
- **A user-supplied value that is not offered fails closed.** Live silently re-selects. Re-sending
  a value the spec asked for would publish a configuration the user did not ask for, so this
  engine raises `INVALID_SELECTION` and lists the offered values. Defaults from the definition
  still follow the live first-offered rule.
- **Prefetch resolves before it fetches, then settles.** The live form re-fetches on every
  selector change, so its steady state is a fixed point. Some resolved values are also index-path
  selectors (ElastiCache prices its path on `Cache Engine` and `TermType`), so
  `prepareColumnForms` iterates at most four times and then requires an exact aggregation match.
  `Best Match` components are refused because the live editor refuses them
  (`Best Match produced invalid options`).
- **`remap.keyValue` is bidirectional and both directions are now right.** Aggregation rows and
  price records are mapped forward (`key -> label`) so the option tree and the saved values speak
  the labels the form shows; price-set tokens and the index path map back (`label -> key`). The
  old code applied the forward direction to the tokens only, which broke services whose map is
  `{"Basic": "Basic - Text, HTML"}`.
- **`Reserved` uses its own model and emits an upfront total.** `monthly = hourly * 730 * count`
  and `upfront = upfrontPrice * count`, matching live `U`; the previous code hardcoded the
  `upfront_ipm` target to 0. The existing `Upfront` price displays in ElastiCache, OpenSearch, and
  Redshift now carry a real number, and the receipt shows it (0.00 monthly + 3,482.00 upfront for
  the All Upfront row versus 3,331.72 monthly for the No Upfront row).
- **Tracker rules corrected, nothing else in the tracker changed.** Two static rules in
  `scripts/coverage.ts` were stale against this engine: the blanket
  `dependent-selectors` gap (one rule per declaration) and `ri-payment-upfront`, which fired on
  every selector price pattern even though selector patterns and their upfront component are
  native. The first is removed, the second is narrowed to tiered PLC_2.0 ladders
  (`StartingRange`/`EndingRange`, `tiered-plc2-patterns`), and the legend text is updated. The
  tracker worker's own edits to that file are line-local and this is the whole diff.
- **Link budget.** One link for this batch, published with
  `AWSCALC_MAX_PUBLISHES_PER_DAY=92` for that single publish because the shared counter was at 91
  (the P0 conformance run in the main worktree had been publishing all session, see D-025). The
  editor oracle reuses the same link, so there is no probe link. The default cap is unchanged.

`regex-remap` is left in the tracker even though the evidence now says it is inert: the live
`keyValue` remap is a plain object lookup (`d = (e,t) => t.keyValue[e] || e`, offset 1227218), so
`"/1\\s?yr/"` keys never match a value. Removing that rule changes eight P0 rows and belongs to
whoever owns the tracker cleanup, not to this feature.

## D-028: Selector rows score their served children and name them (2026-11-24)

The tracker's selector rule was unverified and it was flagging six P1 services with a single
opaque line. Verification (`receipts/selector-children-probe.json`, `analysis/FINDINGS.md`
section 15) found the gaps are real, plus one scoring artifact.

- A selector is the live calculator's service menu: no parent form, no parent price, one child
  configured, and the parent's runtime columns are its `defaultTemplates` children. Its coverage
  is the union of the children it serves, with `classifyStatic`'s precedence, so a parent whose
  children are blocked by a missing input subtype reports `blocked:subtype` rather than
  `blocked:column-form` (that is Amazon Mainframe Modernization).
- A declared child that the manifest does not define has no live surface. Amazon WorkSpaces
  declares six children; `workSpacesThinClient` and `workSpacesSecureBrowser` are absent from the
  manifest, answer 403 on their definition URL, and are not offered by
  `https://calculator.aws/#/createCalculator/WorkSpaces`. They are now `selector_unserved`:
  recorded in their own column, not scored as non-clean, and not hidden. Scoring them made the
  parent look blocked by two phantom children.
- The parent row carries the cause: `selector_blockers` pairs each blocker with the children that
  carry it, the blocker columns hold the union, and `next_action` repeats the concrete child
  actions. The constant string `Resolve the non-clean children` is removed; the pure rule lives in
  `scripts/coverage-selector.ts` and is covered by `tests/coverage-selector.test.ts`.

Coverage delta from `main`: `blocked:subtype` 9 to 10, `blocked:column-form` 17 to 18, `clean`
382 to 380, `partial:column-form` 33 unchanged, P1 23 to 24, P2 132 to 131. Three rows changed:
Amazon Mainframe Modernization (reclassified), `realTimeDocumentTranslation` (below) and Amazon
Translate, which lists it as a child. No service is called clean because a child was excluded;
the two unserved children are listed on the Amazon WorkSpaces row.

The audit also found that `remap.keyValue` is applied in the wrong direction in
`src/engine/column-form.ts` (UI value to map value, while the live engine maps UI value to the map
key, which is the price token), and that `matchAggregation` in `src/data/column-form.ts` ignores
the remap. Those files belong to the column-form selector worker, so the engine is untouched; the
tracker records the blocker instead. `remap.keyValue-direction` fires when a pricing selector's
default value is itself a remap key, the case where this engine substitutes a form label for the
token and the live engine keeps the value. It moves `realTimeDocumentTranslation` from `clean` to
`blocked:column-form`, and Amazon Translate, which offers it as a child, from `clean`/P2 to
`blocked:column-form`/P1 naming that child. A clean label that errors is worse than a blocked one
because it is trusted.

The mirror state (the default is a remap value, so the live engine substitutes and this one does
not) is the same inversion from the other side. Six definitions are in it today and all six are
already blocked and `missing-price` at runtime, so the rule deliberately does not fire twice:
`amazonFSxForLustre`, `amazonManagedBlockchain`, `amazonAppStream`, `outputConfiguration1`,
`outputConfiguration2`, `workSpacesCore`. They are listed in the probe receipt so the fix starts
from all of them.

`amazonGameLiftStreams` is also statically clean and `missing-price` at runtime, from a different
and unproven cause (no remap; composite primary selector; the price-set label match for the
default `gen5n_ultra` finds nothing). It is recorded in `analysis/FINDINGS.md` section 14 and left
unchanged, because guessing a blocker would be worse than naming the open question.

Superseded in part by D-029: the `remap.keyValue-direction` rule, the `regex-remap` cleanup, and
the `amazonGameLiftStreams` open question are resolved there.

## D-029: The remap rule names the primary selector, not the direction (2026-11-24)

D-028's remap rule was written against the pre-merge engine and its premise did not survive the
merge: `bf27e34` fixed `remap.keyValue` to the live direction (forward on aggregation rows and
price records, reverse on meter tokens and the index path), so `remap.keyValue-direction` would
have flagged services that now work. It is retired, and the tracker carries the real residual
cause instead.

- **Kept, renamed and narrowed:** `remap.keyValue-primary` (`primaryRemapToken` in
  `scripts/coverage-column-form.ts`). It fires when the primary selector's declared default is a
  `remap.keyValue` key that maps to a different label. The form's options are the remapped labels,
  the live form replaces an unoffered default with the first offered value, and the engine keeps
  the primary value verbatim, so the default cannot match an aggregation row. One definition
  (`realTimeDocumentTranslation`) and its parent selector change class. Proof, including a
  successful run with the label: `analysis/FINDINGS.md` section 15.
- **Retired:** `regex-remap`, as D-027 asked the tracker owner to do. The live forward remap is a
  plain object lookup, so a regex-shaped key is an inert literal key on both sides, and the only
  regex use is the reversed key as a price-set token, which the engine also does. It never
  classified a row on its own (all 13 definitions carry `additional-pricing-data`), but it did put
  a fail-closed label on 8 P0 rows that do not fail closed.
- **Retired open question:** `amazonGameLiftStreams` prices. Its composite primary selector only
  needed the matched aggregation row to fill the index path, which the merge does. The engine's
  8,726.40 at 100 users x 2 hours/day is exactly 6,000 hours x the 1.4544 price record, so no
  blocker is guessed at.

The runtime pass also stopped calling `MissingPriceError` a generic `error` (it is not an
`EngineError`) and gave an uncached offline fetch its own `not-cached` bucket, so the `error`
column now means a real defect. The mapping lives in `scripts/coverage-runtime.ts` (`runtimeLabel`,
unit tested) instead of an inline ternary chain, and the tracker test tolerates a CSV generated
without `--evaluate` so `npm run coverage` followed by `npm test` stays green. Two defects are left alone because they are not tracker files and
are reported instead: the primary-selector resolution in `src/engine/column-form.ts`, and
`fileSize` defaults whose `defaultOption.frequency` is not in `dropDownFrequency`
(`amazonLookoutForEquipment`, `src/engine/inputs.ts`). No engine file is touched here.

## D-030: Native `utilization` inputs, and two live fallbacks they needed (2026-11-24)

`utilization` is implemented from the live bundle, not memory: the duration table
(`DEFAULT_UTILIZATION_OPTIONS`), `calculateUtilizationValue`, the
`{value, unit}` save format, and the 0..730 hour validation fallback. Details and
reproduction in `analysis/FINDINGS.md` section 16. Unknown duration ids fail
closed with the live option list.

Three decisions inside that work:

- The saved `value` is the typed text (a string), as the live form's
  `initialState.value` is. A numeric 0 is treated as empty by the live
  rehydrator (lodash `isEmpty(0)`), which drops the unit and the summary; a
  string `"0"` survives. Proven by republishing the AWS PCS receipt after the
  change: the editor recompute keeps `(0 % Utilization/Month)`.
- `pricingComboV2` now bills a composed meter that the region's price map lacks
  as 0, matching the live engine, because MediaConnect's default "None"
  reservation composes `DataProcessedReserved0Mbps1Yr`, which exists in no
  region. `singlePricePoint` and `tieredPricing` still fail closed on missing
  meters, and `pricingComboV2` still fails closed when the mapping has no price
  map for the region at all, so a data gap is not turned into a zero.
  **Corrected by D-036 (2026-11-30):** the premise here - that live charges a
  figure or refuses - is false. Live bills an absent meter at 0 in all three
  pricing subtypes, and six live-verified ledger rows proved it. The engine now
  matches live's fallbacks and reports every substitution instead of billing 0
  quietly; the fail-closed zeros that remain are the receipt-backed entries in
  `src/engine/live-zero-meters.ts`.
- `replace` now applies global regex substitutions and keeps the original string
  when nothing matches, like the live engine. The previous exact-match throw
  blocked MediaConnect's `sourceType` default "0".

Publish budget: the shared counter was at 82/25 when this work started (the P0
conformance run in the main worktree). The mandated receipts used four links,
two for AWS PCS and two for MediaConnect, each publish run with
`AWSCALC_MAX_PUBLISHES_PER_DAY=88` for that process only. The default cap stays
25.

Both remaining services were finished on 2026-11-25, and only one needed engine
work: Deadline Cloud's spaced price-set labels (`c5 large Linux ...`) resolved
through the dependent-selector work, and Direct Connect needed the live region
gate (`Array.isArray(availableLocation) && !includes()`, so a map with no
`regionAttributes.Location` is not region-scoped) plus the region-name injection
for `Location` and `From Location` on the index path. Live editor oracles:
Direct Connect `2463.75`, Deadline Cloud `409.08`
(`receipts/p2-direct-connect-utilization.json`,
`receipts/p2-deadline-cloud-utilization.json`). Evidence:
`analysis/FINDINGS.md` section 16.2.

## D-031: A price map may be region-free, and `displayIf` coerces like live (2026-11-25)

Two engine behaviours that are wider than `utilization` came out of finishing Direct Connect and
FSx for Lustre, both taken from the bundle rather than from the symptom.

- **Region gating follows `Array.isArray`.** The live `getData` gate rejects a location only when
  the price map declares one (`Array.isArray(availableLocation) &&
  !availableLocation.includes(location)`, offset 1471833). A PLC_2.0 map with no
  `regionAttributes.Location` is not region-scoped, so `loadColumnFormPricing` now fails closed
  only for a map that lists locations and omits this region. A missing attribute is not evidence
  of a data gap; it is the shape Direct Connect ships. Real data gaps still fail closed, and the
  index lookup still rejects an index that has no prices for the region.
- **The index path takes the region for `Location` and `From Location`.** Live merges
  `{...state, Location: regionName, "From Location": regionName}` right before it builds the path
  (offset 1466476). Those two selector ids are region-derived, not form values, even when a
  definition declares one as a primary selector (Direct Connect declares `From Location` and
  never asks for it).
- **`displayIf` ordering comparisons coerce to zero.** Live's comparison helper maps a
  non-numeric operand to 0 and only compares as strings when both sides are non-numeric
  (offset 817504). An operand whose component is declared later in the same maths section
  therefore compares as 0, not as hidden. Keeping the strict "undefined is false" rule silently
  zeroed every rounding branch of the FSx for Lustre storage table and billed `0.00` against the
  live editor's `174.32`; the FSx maths deliberately gates an early rounding on a later
  subtraction, so this is the live contract, not a malformed definition.

Verified by the live editor oracle on both services (`receipts/p2-direct-connect-utilization.json`
`2463.75`, `receipts/p2-fsx-lustre.json` `174.32`), the full test suite, and a tracker rerun whose
only class changes are the intended ones. Evidence: `analysis/FINDINGS.md` sections 16.2 and 16.3.

## D-032: Column-form `utilization` rows are native, and a missing single price point bills 0 (2026-11-25)

The `utilization-selector` blocker on Amazon EMR and Amazon WorkSpaces was real, but it had two
parts. Both are taken from the live bundle and confirmed in the live editor.

- **A column-form `utilization` row is a value object, not a selector string.** Its save format is
  `{unit, selectedId}`; live `q.a` (offset 1271617) turns it into the hours a month the `Hourly`
  and `Monthly` price models multiply by, and the models no longer use a hardcoded 730
  (`G`/`V`, offset 2875759). The typed unit is validated as a whole number in `1..max(duration)`
  (`L.validateChange`), and the four durations the row offers when it is not a selector come from
  `P`. When the row also carries a `selectorId` that the component tree holds, its `selectedId`
  is the value the price set matches: WorkSpaces' `Running Mode` is a `secondaryKey` and its
  `remap.keyValue` turns the aggregation's `AlwaysOn`/`AutoStop` into the row's
  `Monthly`/`Hourly`. The row is saved as `{selectorId: {value: {unit, selectedId}}}`, matching a
  native live save byte for byte on the value.
- **`singlePricePoint` bills 0 for a meter the loaded region does not carry.** Live reads
  `a[o] ? a[o] : 0` and returns `{value: 0}` when the meter is absent (offset 497900). WorkSpaces
  Personal/Core declare `additionalBundleUnitPrice2` on a meter no region carries, so the live
  form bills 0 while this engine threw `no price for metered unit`. The engine now returns 0 for
  an absent meter in a region whose map loaded, and still fails closed when the mapping never
  loaded that region - a data gap is not a live zero. This mirrors the `pricingComboV2` rule from
  D-030.
  **Corrected by D-036 (2026-11-30):** the blanket fallback turned every dangling meter into a
  silent zero, so D-036 narrows it to receipt-backed observations (`src/engine/live-zero-meters.ts`)
  and reports each firing as a substitution. Live's own zero for a tier is matched separately.

Scope note: live also seeds its value map with rows that declare a truthy `defaultValue` first, so
a natively saved WorkSpaces row and summary list the defaulted rows before `Number of
WorkSpaces`. The engine keeps definition order; matching live's key order is cost-neutral and
would invalidate the already-published ElastiCache/OpenSearch/Redshift receipts, so it was left
alone. Evidence and live numbers: `analysis/FINDINGS.md` section 17,
`receipts/p1-utilization-emr.json` (113.88) and `receipts/p1-utilization-workSpaces.json`
(2,297.58), both editor recompute with zero mismatches.
## D-033: `additionalPricingData` is the Database Savings Plans join, and it is native (2026-11-25)

The tracker called `additionalPricingData` a column-form v2 gap on 16 rows, including four P1
rows (DocumentDB, Neptune, Timestream, DMS). It is neither a broad blocker nor inert: every
definition that carries it carries one joined cargo item named `Database Savings Plans`, and the
live form offers that pricing model on instance types the joined artifact prices. Proved from the
bundle and a live editor run before any code changed (`analysis/FINDINGS.md` section 19).

- **Implemented:** live `getData` spreads `additionalPricingData` into the item list, the
  aggregation resolver merges every item's rows (per-item `keyName`/`keyValue`/`constant`) and
  returns the item the matched row came from, and the index path and `pricingUnitModel` follow that
  item. `src/data/column-form.ts` does the same and exposes the selected item as `pricedItem`;
  `src/engine/column-form.ts` reads the pricing unit model, remap, and price patterns from it and
  implements `z`/`B.b` (Savings Plans commitment, effective hourly rate, and the live ceiling of
  the monthly total to the cent). A joined-item fetch failure is dropped, exactly like live's
  quiet path, and the component's own artifact remains the fallback.
- **Tracker:** `additional-pricing-data` is retired from `scripts/coverage.ts`. The 16 rows are
  `clean` now; `partial:column-form` no longer exists. P1 drops from 10 to 6. The four P1 rows
  gained editor-oracle receipts with screenshots and are `Done - ledger receipt`.
- **What was *not* the blocker:** DocumentDB already evaluated with defaults (3,869.04 DSP aside,
  4,836.30 On-Demand), and Neptune, Timestream, and DMS were `needs-input` because their primary
  selector rows have no `defaultValue`; that is the documented fail-closed stance from D-020, not
  unfinished join machinery. The class was a missing pricing model, not a service that could not be
  priced. `remap.constant` on the *component* still fails closed; only the joined item's constants
  are applied, which is the live scope for this mechanism.
- **Not touched:** `src/engine/inputs.ts`, `src/engine/expression.ts`, `src/engine/template.ts`,
  and the selector/remap resolution logic. The prefetch caller only forwards the component's
  `additionalPricingData` to the data loader.

## D-034: `remap.constant` and the primary selector are native, and two rules retire (2026-11-25)

The last two remap surfaces were implemented from the bundle rather than from the symptom, and
both tracker rules that named them are retired because the fail-closed path behind each one is
gone. Evidence: `analysis/FINDINGS.md` section 19 and `receipts/remap-surfaces-probe.json`.

- **`remap.constant` is a live mechanism, not a declaration count.** The live aggregation fetch
  keeps only rows whose constant selector is absent or equal, the forward remap writes the
  constant into every row and price record, and the metered-unit filter drops a selector whose
  value equals a constant (offsets 1464986, 1227218, 1469061). The per-item remap helper that
  D-033 introduced for the joined Savings Plans artifact already filters and fills a constant, so
  the engine only had to seed the pinned selector value and drop it from the fragments. The rule
  that added `remap.constant` to `hard_blockers` for every declaration is deleted; all 19
  declarations across 9 definitions were the same mechanism.
- **The primary selector resolves through its own option tree.** Live builds `primaryKey.value`
  from every aggregation row and applies the same keep/replace rule as every other row
  (offset 1467544 and `getInitialValue` at 2880490). Keeping the primary value verbatim was the
  whole of `remap.keyValue-primary`, so the rule and the `scripts/coverage-column-form.ts` helper
  it lived in are deleted. An explicit primary value that the form does not offer fails closed with
  the offered labels, like every other selector.
- **A column-form text input with no declared default holds 1.** `componentType.textInput
  .defaultValue` is `"1"` (offset 2877758). This was a second, independent live fallback behind
  Mainframe Modernization: its instance count has no `defaultValue`, the engine read it as empty
  and billed zero while the live form shows 1. Dropdowns are unchanged - a dropdown with no
  default stays empty until the option tree resolves it.
- **A 404 index is a price gap, not a transport failure.** Simple AD has no aggregation rows for
  US East (Ohio), so the derived index path does not exist; `loadColumnFormPricing` now fails
  closed with `MISSING_PRICE` naming the path instead of surfacing an `HttpError`. Real transport
  failures still surface as transport failures.

Receipts (all editor-recompute `pass`, `mismatches []`): Directory Service `511.00`,
Mainframe Modernization `2,217.60`, Chime SDK `3,955.97`, Amazon Translate document translation
`15.00`. Coverage, measured on `main` at `85ba1d7`: blocked:column-form 13 -> 0 with clean
425 -> 438, so the whole class was the two remap rules. P1 goes 4 -> 0 (two rows become P2 because
their ledger is incomplete, two become P3 because every child has a receipt); P2 139 -> 141 and
P3 267 -> 269. P1 0 means no visible service is blocked or partial, not that every clean row is
proven.

## D-035: A receipt's top-level verdict follows the ledger rule (2026-11-30)

`PublicationReceipt.verdict` used to reflect only the rendered-DOM diff. That let
`receipts/w12-workload-graphs.json` say `verdict: "pass"` and `mismatches: []`
while its own `oracle.verdict` was `"fail"` on the banner totals, even though
`src/ledger.ts` already defines a pass as "the public page renders that value and
the recompute probe agrees". The receipt and the ledger disagreed about the same
evidence, which is the quiet untruth the tier exists to prevent.

- `finalizePublicationReceipt` (in `src/commands/publish.ts`) now sets the
  top-level verdict to `fail` unless the render matched and the oracle, when one
  was taken, passed. `verdictReason` names each failing check (`render: ...`,
  `oracle: ...`, `oracle banner: ...`). No third value such as `stale-banner`:
  the CLI exit code, `src/ledger.ts` and the coverage table all branch on the
  binary pass/fail, and a new value would fall through them silently.
- The oracle carries `banner {bannerMonthly, serviceRowsMonthly,
  stateTotalMonthly, bannerMatchesServiceRows}`. `src/verify.ts` reads the
  running app's `totalCost.monthly` from the React tree during the editor
  recompute, so a banner that disagrees with its own rows is evidence in the
  receipt instead of a sentence in a report.
- The w12 receipt therefore stays `fail` with the banner evidence recorded: the
  live editor banner was 8.51 while its four rows and its redux `totalCost` were
  8.53, reproducibly on 2026-11-30. No `src/ledger.ts` row was added, and no
  fresh link was published (the UTC-day cap was 25/25 until
  2026-12-01T00:00Z).

## D-036: `windowsWorkloads` is allowlisted to the shared-tenancy editor, and the dedicated-host job is a recorded limit (2026-11-30)

`windowsWorkloads` was the last P0 row that could not price: 17 of 48 components (35.4%). The
shared-tenancy half is now implemented and proved, so 19 of its 24 missing subtypes join the
`SUPPORTED_*` allowlists in `scripts/coverage.ts`. The row reads 43 of 48 (89.6%),
`blocked:subtype`, and `missing_subtypes` names exactly the five dedicated-host instances:
`dedicatedHostsReviewTable`, `dedicatedHostsCostTable`, `dedicatedHostsMath`, `sqlSummary`,
`windowsSummary`.

Why those five stay listed instead of being implemented: live only ever holds
`dhRecommendationWorkflow` after the server-side `WSPCDedicatedHost` recommendation job returns
(`Sa`, bundle 740000; API at 743119-744391). The job's bin-packing - which servers share a host,
the per-host licence count, the unallocated capacity - is not in the bundle, so the review table,
the host cost table, their totals and the two BYOL licence summaries cannot be produced
headlessly. The engine throws `UNSUPPORTED_COMPONENT` naming the job rather than inventing a host
layout, and `dedicatedHostsMath` has no reachable input. Its summation is a separate tested
helper (`sumDedicatedHostCosts`) so the arithmetic is not an untested claim; the component still
refuses to run without the job's table. Evidence: `analysis/FINDINGS.md` section 21.

Two savings plans are refused for a different reason: live asks the price pipeline for
`["OnDemand","Reserved"]` only (707166) and its per-instance savings-plan top-up path
(709200/709300) answers `404 NoSuchKey` for every Windows workload probed. The savings rate never
lands, the rate maths returns `null`, and live marks the strategy "not available". Pricing it
from a savings rate we fetch ourselves would print a number live refuses to print.

Consequences for future work:

- Do not "fix" the row by allowlisting the five. They are the honest measure of what the job
  blocks; if the job's contract is ever reverse-engineered, the same rule applies (implement,
  prove against live, then allowlist).
- Do not fetch savings-plan rates for this service and call the row clean. The refusal is
  evidence-backed, not an omission.
- The tracker guard is a test: `tests/windows-workloads.test.ts` asserts the row's numbers, its
  class and its exact `missing_subtypes` list, so a regeneration that silently changes the story
  fails the suite.
## D-037: Definitions use the live fallbacks for empty and unoffered defaults (2026-11-30)

Three defaults a preparation pass had to work around are now resolved the way live resolves them
(`analysis/bundle.js`, sha256 `adbd5f41...`; evidence and numbers in
`analysis/W19_DEFECTS_REPORT.md`).

- **`fileSize` looks its default up in the option list it builds first.** Live builds
  `<size>|<frequency>` pairs, or `<size>|NA` when the component has no `dropDownFrequency`
  (`y`, 2177350), then finds the default in that list and falls back to the first option
  (`_getDefaultOption`, 2177602). amazonLookoutForEquipment declares
  `{size: "gb", frequency: "month"}` with no frequency dropdown, so live selects `gb|NA`; the
  engine read the declared default straight into the selection and threw on the service's own
  definition. Overrides naming a frequency the component does not offer still fail closed.
- **An empty `defaultDropDownItem` is not a pick.** Live tests the field for truthiness
  (`_getDefaultOption`, 487319), so `""` falls through to `options[0]` exactly like a missing key.
  Reading it as a declared selection dropped awsSnowball's hidden `dimensionMeasures`, which broke
  the composed meter and billed the device line at 0.00 instead of the live 37,960. `noDefaultItem`
  still keeps a dropdown empty.
- **`conditionalCheckboxes` answers settle at live's fixed point.** Live recomputes each option's
  `visible` from the referer's current answer and forces a hidden option to `null` (`Vn`, 646167),
  saving `{checkedStates}` with those `null`s (`Wn` 647702, `Gn` 647020). The engine computed
  visibility from the pre-override answers, so unchecking SQL BYOL left `haveSoftwareAssurance`
  true and no tenancy option matched - a configuration live prices. The answers now resolve to the
  same fixed point, `WindowsLicenseState` carries the raw map, and a *checked* answer for an option
  the answers hide fails closed because live cannot hold it.
## D-038: Live bills an absent meter at 0, so match it and report the substitution (2026-11-30)

D-030 and D-032 recorded live's zero fallback and then let the engine bill 0 quietly, and a later
reading of them treated "live either charges a figure or refuses" as fact. It is not.
`analysis/W20_PRICE_DATA_GAPS.md` traced five unpriceable services and six live-verified ledger rows
showed the same thing from the receipt side: live renders a total while its own regional map lacks
the meter. Three lookups in the bundle do it:

- `singlePricePoint`: `n = a[o] ? a[o] : 0; if (!n) return {value: 0}` (offset 497900).
- `pricingComboV2`: reads the composed name out of the same map and falls back to 0.
- `tieredPricing`: `f.pricingData[e.meteredUnit] ? price : 0` (offset 2823503). It never checks
  whether a tier meter exists; the tier keeps its shape and contributes 0 to the tiered cost walk.

Decisions:

- **`tieredPricing` matches live exactly.** An absent tier meter prices 0 and the tier stays in the
  shape; nothing throws. This is what makes ACM (0.50), Cognito (7,205.00), Transcribe's tier costs,
  MediaTailor (328.50) and Firewall Manager's tier bands priceable at all. A mapping with no price
  map for the region still fails closed: live always has a map for the region it renders, so a
  missing bucket is our data gap, not live's zero.
- **Every substitution is reported, never hidden.** `src/engine/zero-substitutions.ts` records
  `{reason, serviceCode, componentId, region, meter, mapping, receipt?}` for each zero the engine
  bills through a fallback: `tier-fallback`, `exempt-live-zero`, `variant-mapping` (Bedrock's
  first-party vs Marketplace model line), and `hidden-operand` (a composed name that dropped an
  operand hidden on this tier, as MediaConvert Basic does). `cost --full` lists them, the summary
  counts them, and the coverage tracker labels the row `substituted:N` instead of `ok`.
- **`singlePricePoint` and `pricingComboV2` fail closed unless a receipt proves live's zero.**
  `src/engine/live-zero-meters.ts` is that list: exact meter strings with the receipt path that
  shows live rendering the same total, no inference from siblings, no patterns. An entry only
  applies after the lookup missed, so a price that appears later wins and the entry goes inert.
  Every firing is labelled `exempt-live-zero`, so a matched receipt still says it matched *with
  substitutions*.
- **Two services stay blocked, deliberately.** Amazon Transcribe's
  `clmRate_singlePricePoint` (`XC42fGFbdS2iKyuZuxRZ-FtqrCej3FW21HFWnKO5OoA`) and AWS Firewall
  Manager's `globalMonthlyShieldAdvanced` (`1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI`) are
  `singlePricePoint` meters live bills at 0, and W20 measured both live pages (0.60 and 19,556.85).
  Neither has a stored receipt, so both stay `missing-price` until a receipt is published or the
  meter/loader is fixed. They are the loud half of the same rule.
- The six live-verified rows keep their numbers untouched: MediaConnect 16,425.00, WorkSpaces
  2,297.58, WorkSpaces pools 4,065.08, Lightsail 143.81, the RDS family 756.29 and SQL Server pricing
  1,474.64 all rebuild to the frozen ledger value, each reporting its substitutions.

Evidence: `analysis/W20_PRICE_DATA_GAPS.md`, `analysis/FINDINGS.md` section 21, and
`tests/live-zero-meters.test.ts` / `tests/zero-substitutions.test.ts`.

## D-039: Read a component's declared price column before `price`, and never bill the placeholder (2026-11-30)

Snowball's job-fee rows carry `price: "1.0000000000"` as a placeholder and put 3,200/1,800 in a
`Job Fee` column. The two `singlePricePoint` components declare `"key": "Job Fee"`, and the engine
ignored it, so it billed 1.00 and was short by 3,199.00. This is the free-tier/zero-fallback class:
a plausible number that is wrong by orders of magnitude.

Live resolves a column key and reads it before `price`: the editor recompute is
`n[resolveKey(key, variableKeyId)] || n.price` (`analysis/bundle.js` offset 498506, helper at
498512), and the maths path is the same resolution followed by `map[meter][column] || 0` (offset
2991348, helper at 2991007). The key defaults to `price`, and `variableKeyId` substitutes the
selected value of another component.

Decisions:

- **The column rule lives in `src/data/pricing.ts`.** `priceFromRecord(record, column)` implements
  live's `column || price`, and `PriceResolver.price`/`requirePrice` take an optional column.
  `priceColumn` in `src/engine/pricing-engine.ts` resolves `key`/`variableKeyId` from the
  component with live's precedence: `"price"` when neither is declared, the literal/dynamic
  column when one is, and undefined when `variableKeyId` is declared but unresolved. A future
  definition that declares a column needs no code change.
- **`price` is a fallback in the editor path, but not in the composed path.** A present but empty
  column falls back to `price` for `singlePricePoint`; the string `"0"` is a real zero and does
  not. `pricingComboV2` follows live's `record[column] || 0`, so an absent or unresolved column is
  0. A mapping or region bucket that never loaded still fails closed; this change only affects
  present meters.
- **The shape is Snowball-only in the published data today, so the fix is proved there.** The
  scan of 439 published maps and 1,486,246 rows found 41 services with a literal 1.0000 price row
  but only Snowball pairs it with a monetary column. `rds`, `appstream`, `gamelift` and `es` carry
  instance-shape attributes. Across 441 definitions the only declared columns are Snowball's two
  `singlePricePoint` `key`s, twelve combo keys and four combo `variableKeyId`s; the composed
  variant is equally narrow.
- **The composed path uses the same helper.** `pricingComboV2` now resolves
  `refers[0].variableKeyId` as well as `refers[0].key`. A 3-year Snowball storage-with-EC2
  estimate bills the job fee at 38,325.00 (was 1.00), total 41,397.00. Five composed-path tests
  fail on `e4e620e` and pass on the fix.
- **A fixture that cannot distinguish the hypotheses proves nothing.** The prep-c-10 row's
  6,272.00 is exactly 3,072 data transfer + 3,200 job fee + 0 extra day fee for the saved 15
  days/1 device/1 over-100TB device, but those values equal the definition defaults, so it cannot
  prove rehydration. `examples/w27-snowball-rehydration.yaml` saves 20 days and 0 over-100TB
  devices; the three hypotheses are 4,323.00 (placeholder), 6,122.00 (fixed column with saved
  values) and 6,272.00 (defaults). Published on 2026-11-30
  (<https://calculator.aws/#/estimate?id=ae19e1d17ba0746acf4b165eb803a283dd301387>), the
  read-only render and `--oracle-editor` recompute both read 6,122.00, oracle pass. That proves
  the saved values reached live and the column was read; it is the same lesson as the silent-zero
  rule, one layer up.

Before/after: the 210TB child 3,073.00 -> 6,272.00 (live 6,272.00), the <=100TB case 3,073.00 ->
4,872.00, `prep-c-10` 50,749.00 -> 53,948.00 (live editor 53,948.00), the 3-year job fee 1.00 ->
38,325.00 (total 41,397.00). Evidence: `analysis/W27_COLUMN_PRICES.md`,
`analysis/FINDINGS.md` section 24, `receipts/w27-snowball-rehydration.json`, and
`tests/column-price.test.ts`.
## D-040: The two `ec2Down` rows stay unproved, and a receipt for them would be an echo (2026-11-30)

`amazonEc2DedicatedHosts` and `eC2Next` are the last two P0 rows without a ledger receipt. This
decision closes the question rather than the row: the calculator does not serve either code on a
page of its own, so the honest ceiling is a research probe, and the tracker now says that in a way
a reader can check.

What the live calculator does, measured on 2026-11-30 (`analysis/FINDINGS.md` section 27):

- `#/addService/amazonEc2DedicatedHosts` and `#/addService/eC2Next` are rewritten by a literal
  alias table in the bundle (offset 9334215, gated by `qv.f()` at 9334517) to
  `#/addService/ec2Enhancement` and then `#/createCalculator/ec2-enhancement`. An unknown code
  falls back to `#/addService` and an inactive non-aliased code fails with the error page, so the
  rewrite is specific to these EC2 aliases, not a generic "inactive" path.
- Saving the redirected form at its defaults produces the identical `Amazon EC2` row (1.53 USD)
  for both requests. Bulk import's `EC2 Dedicated Hosts` template is the only reachable
  dedicated-host surface and it also saves an `Amazon EC2` (`ec2Enhancement`) row.
- A saved estimate posted under either legacy code still renders and still matches this engine's
  native figure to the cent. But the editor marks the row `Read-only Info`, and a posted
  `serviceCost` of 1.00 stayed 1.00 after `Update estimate` instead of being recomputed to
  3,703.37. The editor is not an oracle for an inactive service; it echoes the payload.

Decision:

- **No ledger receipt for either row, and no ledger entry requesting one.** A `verdict: "pass"`
  publish is now obtainable (the row-name rule predicts the template-id label, and the editor
  oracle echoes), and it would prove nothing. Recording it would repeat the silent-zero mistake at
  the evidence layer.
- **The evidence is `receipts/probes/w29-amazon-ec2-dedicated-hosts.json` and
  `receipts/probes/w29-ec2-next.json`, kind `research-probe`.** Each records the redirect chain,
  the row the form produces, the posted figure, the editor echo experiment, and what the probe does
  not prove. `scripts/coverage.ts` reads `receipts/probes/` (recursively), prefers a probe in that
  directory when naming one, and the tracker's `next_action` names it.
- **The tracker wording replaces "keep the native fixture; a research probe is the only possible
  evidence" with "No live page; research probe is the ceiling"** plus the alias chain and the
  Read-only echo. That is a `scripts/coverage.ts` change; the regenerated matrix is left
  uncommitted as usual. `tests/receipts.test.ts` and `tests/ledger-receipts.test.ts` now walk
  `receipts/` recursively so the probes are parsed and still classified as non-evidence.

What would reopen it, checkable in a minute: `#/addService/<code>` landing anywhere other than
`#/createCalculator/ec2-enhancement`, or an editor row under the code no longer reading
`Read-only Info`. Either would mean the service is served again, and a normal render receipt plus
editor oracle would become possible. Bulk import switching to `amazonEc2DedicatedHosts` rows would
do the same. Until then the two rows stay unproved by design, and the tracker says why.

## D-041: A one-cent editor-banner difference is allowed only when the page proves it is the rounding point moving (2026-11-30)

`examples/prep-d-02.yaml` (ten low-component services, `923.12` native) failed every editor
oracle on one cent: the read-only page, the ten rows and the app's own estimate total all read
`923.12`, and the recomputed banner read `923.11` with an annual of `11,077.32`. The earlier
reading in D-035 treated the banner as authoritative for totals and assumed a truncation. Both
halves of that were incomplete, and the bundle and a live probe say what actually happens.

Measured on the receipted link (`35d0e596`, current payload, 2026-11-30) and again on the second
current-payload link (`f7090045`, published four minutes later, identical payload hash), reading
the banner's own React props: `monthlyCost: 923.1100000000001`, monthly text `923.11 USD`, annual
text `11,077.32 USD`, estimate total `923.12`, rows sum `923.12`. So the banner is not a truncated rendering of
`923.117176`; it is the app's own second aggregation, and it disagrees with the same page's own
total by one cent.

What the bundle does (`analysis/bundle.js`, offsets in characters):

- The editor page seeds the banner total at 9256023, accumulates the current group into it at
  9256088/9256110 through the helper at 873411-873600, adds support at 9256374, and hands
  `monthlyCost: te.monthly` straight to the banner (9268471).
- That helper is the first rounding point: `a = e => Number(new Decimal(e).toFixed(2))` (873411) is
  applied to **each Monthly subtotal** before it is added (`t.monthly += a(subtotal.value)`, around
  873590). The banner is therefore a sum of per-subtotal rounded values, not a raw sum.
- The banner renders that number through `Intl.NumberFormat` with
  `maximumFractionDigits:"2"` (module 1, export `b` at 6589-6640) and derives its annual from it at
  9188770 (`monthly x months + upfront`), which is why the annual follows the banner. On an
  already-cent value the formatter is a rounding of a rounding; there is no truncation anywhere.
- The stored total - the read-only page, the app's `totalCost`, and this engine - sums a service's
  subtotals at full precision and rounds once per service (`Ze`, `Number(sum.toFixed(2))` at
  215825), then sums the services (`i.totalCost.monthly+=` at 217761).

The measurement agrees with that reading and rules out the alternative. The subtotals of
`prep-d-02` sum to `923.117176`; per-subtotal rounding gives `923.11` (AWS IoT Analytics alone is
`23.002412 + 0.634764`, so the banner adds `23.00 + 0.63` and the row rounds `23.637176` to
`23.64`), while per-service rounding gives `923.12`. The banner's own React prop carries
`923.1100000000001` - the float noise of summing cent values - not `923.117176`, so the banner is
not the raw sum rounded once at display either.

The two aggregations can only disagree when some service cost carries a sub-cent part: with
exact-cent service costs, rounding once and rounding per row give the same cents. The difference
is therefore measurable, not a tolerance, and the rule requires the page to show the evidence:

- every per-service row must match to the cent;
- the app's own estimate total (`totalCost.monthly`, read from its state) must equal the native
  total to the cent - that is what makes the banner the outlier instead of the answer;
- the banner may then differ by exactly one cent, in either direction, and no more;
- the page's annual must be the figure its own banner derives (`banner x 12 + upfront`);
- the upfront total must match exactly, and an estimate with a support plan gets no allowance at
  all, because support is added to the banner after the estimate total and the two numbers are
  then different quantities.

Any of these failing keeps the plain total diff, so a two-cent difference, a row difference, a
banner with no estimate-total agreement, a missing estimate total, an annual that follows our
figure rather than its banner, and an upfront difference all still fail. The allowance is
recorded on the receipt as `oracle.allowance` with both figures and the reason, and it is applied
to the editor recompute only; the read-only render comparison is unchanged.

Evidence: `receipts/prep-d-02.json` now passes with `origin: existing-link`, `mismatches: []`,
`oracle.verdict: pass` and the allowance recorded, reproduced twice on the same link; the read-only
page still renders `923.12`/`11,077.44`. `tests/banner-allowance.test.ts` covers the pass and each
refusal, and every refusal case was mutation-checked by loosening the rule and watching that test
fail.

The predictive model this replaced, and why its rule was rejected (2026-11-30). Two workers solved
the same cent in the same hour. The other solution, `editorBannerRounding` with three tests in
`tests/publish-verdict.test.ts`, predicted the banner from our own per-service subtotals and
allowed a residue of up to five cents. Its rule was rejected when this one landed (main `2080c4f`);
the mechanism it described - per-subtotal rounding into the banner - was right, and it is credited
here because the bundle offsets above were first cited from that work. The rule went, and now the
dead code goes with it, for three reasons worth keeping:

- It predicted the banner from our own arithmetic instead of reading what the page printed, so it
  agreed with this bundle by construction. A banner produced by a different aggregation - or by a
  different estimate - would have been predicted just as confidently.
- It had no estimate-total anchor. This rule requires the page's own `totalCost.monthly` to equal
  the native figure, which is what makes the banner the outlier rather than the answer; without
  that, a bundle whose subtotals merely looked roundable could have passed any banner.
- It had no support-plan exclusion. Support is added to the banner after the estimate total, so
  with a plan attached the banner and the estimate total are different quantities and no cent
  rule applies. A five-cent residue cap is also five times looser than the one cent this rule
  accepts, and that cap was a budget where this rule has a measurement.

A future reader should not reintroduce a residue budget: the cent here is observed on the page
(banner versus the page's own total) and explained by where each path rounds, and both figures are
recorded on the receipt as `oracle.allowance`. `tests/removed-models.test.ts` scans the code for
`editorBannerRounding` and `MAX_ROUNDING_RESIDUE_CENTS` and fails if a merge brings either back,
because the landing that removed this model left its function and its cap behind and only a
later pass noticed.

## D-042: A reintroduction guard bans a name only when its return would be wrong, and a shape is guarded where the shape lives (2026-11-30)

Two candidates for the removed-name table in `tests/removed-models.test.ts` were considered
after that guard landed, and both were deliberately left out. The refusals matter more than the
additions, because a guard file that also bans things whose return is merely awkward stops being
read.

- **`expectedUpfrontCents` stays out.** It is live code: declared and documented in
  `src/ledger.ts` with the reason an upfront-only estimate (Snowball devices) would otherwise
  report nothing, and set on six rows. What happened on the day two workers reported it was two
  branches adding the same property, which the interface reports as a duplicate property and
  `tsc` catches before a merge can hide it. So the accident is already guarded by the compiler and
  the identifier's presence is correct. The test for an entry is whether a reappearance would be
  wrong, not whether it once caused a bad merge.
- **The duplicated ledger row is guarded in the ledger suite, not the table.** A duplicated or
  concatenated row is a shape, not a name: nothing greps for it, and the population that has to
  stay whole is the ledger itself. `tests/ledger-receipts.test.ts` therefore asserts that every
  row id is unique and that no two rows claim one `receiptPath`, and it names the colliding ids
  when it fails. The failure it prevents is the one the verdict gate cannot see: each row was
  individually well-formed and individually true, and the pair was not - two rows claiming
  `receipts/fallback-firewall-manager-full.json`, one of them asserting a template and a region
  (`template_0`, us-east-1) that the receipt never held beside the row that had them right
  (`template_firewallmanager`, us-east-2). Removing the wrong row left the tracker byte-identical,
  which is the measure of how redundant it was.

Two standards came out of this, and they apply to the next guard rather than to a one-off:

- **The population is what a checkout contains.** The removed-name guard reads `git ls-files`
  rather than walking the filesystem, because Orca nests every worker's worktree inside this one
  and a stale branch would otherwise fail a test about `main`. It also asserts a floor on the
  number of files it scanned, so a broken listing cannot pass as a clean tree.
- **A guard is only a guard once it has been seen to fail.** Every entry and every invariant above
  was mutation-checked by reintroducing the name or the shape and watching the matching test fail
  before restoring it. One of them, `MAX_ROUNDING_RESIDUE_CENTS`, was exactly the identifier that
  had already outlived its removal by a merge.

## D-043: `npm run ledger-audit` is the ledger's honesty gate, and its two halves answer different questions (2026-11-30)

A ledger row is a claim about one payload: this fixture, this template, this region, this figure.
Two things can quietly stop being true while every test stays green. The engine can move under a
receipt, so the link can no longer be re-read at the figure the row states - found by accident once,
in the Glue row, which said `pass` at 537.80 while the engine built 514.21. And the row's own figure
can drift from what the build produces while the link stays current, which no refusal announces at
all, because `--reuse` only compares the payload.

`npm run ledger-audit` audits every ledger row against a fresh build. Four buckets:

- `refused`: the receipt's recorded payload is no longer what the build produces, with the ledger's
  figure, the build's figure and the direction. A refusal where those agree is cosmetic; where they
  disagree the row is labelled FALSE PASS, because the refusal alone would have called it merely
  stale.
- `staleLedger`: must be empty. The payload is current, so `--reuse` accepts the link, and the
  ledger still states a figure the build no longer makes. Nothing else reports this state.
- `reverified` and `unreadable` (`--live` only): the link re-read and matched the build, or could not
  be read at all. An unreadable link is a fact about the site, never a defect in the ledger, and
  never fails the run.

"The offline half proves the ledger matches the build and says nothing about whether the links still
resolve." A green default run therefore means the ledger is honest and current, not that the receipts
are still good; only `--live` makes any claim about the links. The default run prints each skipped
bucket with the word `skipped` rather than as a zero, because a zero that means "not run" is the same
lie as a pass that means "not checked".

Run `npm run ledger-audit` after any engine or pricing change and before a release; a CI step wants
`npm run --silent ledger-audit -- --json`, because npm prints its own banner on stdout and would
corrupt the document. A non-empty `falsePass` array or a non-empty `staleLedger` bucket is a release
blocker. The command
prints the row count it audited, the commit it audited at, and whether the worktree was dirty,
because two runs at the same commit are comparable only when neither is.

Two distinctions the audit had to make, both because a row can be silent rather than wrong:

- The narrowed reuse guard compares the *priced* configuration, so a stored payload can match a spec
  whose estimate name has changed. A re-read that passes is not proof that the name is unchanged: the
  name is diffed at read time, or not at all.
- A ledger row that states a monthly figure and omits an upfront one is not claiming a zero, so the
  audit reports it as `ledgerIncomplete` rather than comparing it against a figure the ledger never
  wrote. Five rows were in that state on the first run and now declare the upfront their receipts
  record (`dependent-selectors-use2`, `w10-step1-dynamodb-children-use2`,
  `w10-step1-sagemaker-children-use2`, `p0-ec2-advanced-use2`, `w10-step2-rds-family-use2`).
  `ledgerIncomplete` is reported and does not fail the run.

The first full run also closed the tracker's last two `unmapped` rows: `receipts/rds-native2.json`
proved `amazonRdsForOracle` and `amazonRdsCustomForOracle` and no ledger entry declared it, so the
reverify column could not tie either to a fixture. `examples/rds-native2.yaml` was reconstructed from
that receipt's own config summaries - it reproduces 354.24 + 165.90 = 520.14 exactly - and
`rds-native2-use2` now declares both services in one row, because the ledger holds one row per
receipt. The column reads `yes` for both.
