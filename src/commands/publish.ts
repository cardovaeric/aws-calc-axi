import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ParsedArgs } from "../cli/args.ts";
import { stringFlag } from "../cli/args.ts";
import { buildFromSpec, costSummary } from "./cost.ts";
import { readSpec, requirePositional, twelveMonth } from "./shared.ts";
import { publishEstimate, publishProbe, retrieveEstimate } from "../publish.ts";
import {
  captureScreenshot,
  diffRendered,
  readRenderedEstimate,
  type Mismatch,
  type RenderedEstimate,
  type RenderedExpectation,
} from "../verify.ts";
import type { BuildResult } from "../estimate/builder.ts";
import type { EstimateSpec } from "../estimate/spec.ts";
import { pricedConfigurationHash, PRICED_CONFIGURATION_VERSION } from "../contract.ts";
import type { Estimate } from "../contract.ts";
import { withLiveEncodingUndone } from "../live-text.ts";
import { savedKeyFromUrl } from "../endpoints.ts";

export const publishFlags = {
  "--name": { type: "string" as const, description: "override the estimate name" },
  "--oracle": {
    type: "boolean" as const,
    description: "publish a recompute probe and diff the live UI recomputation",
  },
  "--oracle-editor": {
    type: "boolean" as const,
    description:
      "recompute the published estimate in the live editor and diff it (for components the read-only probe drops, such as dataTransferV2)",
  },
  "--reuse": {
    type: "string" as const,
    description:
      "re-read an estimate link that already exists and write its receipt, instead of posting a new one",
  },
  "--force-publish": {
    type: "boolean" as const,
    description: "ignore an existing receipt and create new links",
  },
  "--receipt": { type: "string" as const, description: "write a JSON receipt to this path" },
  "--screenshot": { type: "string" as const, description: "save a PNG of the rendered page" },
  "--session": { type: "string" as const, description: "agent-browser session name" },
  "--refresh": { type: "boolean" as const, description: "ignore the cached data plane" },
  "--offline": { type: "boolean" as const, description: "never touch the network" },
};

export const publishHelp = `aws-calc-axi publish - build, publish, open, and render-verify

Usage:
  aws-calc-axi publish <estimate.yaml> [--name "..."] [--receipt receipts/x.json]

Flags:
  --name <text>    override the estimate name (use an axi-e2e prefix for tests)
  --oracle         publish a recompute probe and diff the live UI recomputation
  --oracle-editor  open the published link, click Update estimate, and diff the
                   live editor recomputation (dataTransferV2 parity)
  --reuse <url>    re-read this published link and write its receipt; refused
                   when the link holds a different configuration
  --force-publish  create new links even when a matching receipt exists
  --receipt <path> write a JSON receipt with the rendered DOM snapshot
  --screenshot <path> save a PNG of the rendered page
  --session <name> agent-browser session (default aws-calc-axi-e2e)
  --refresh        ignore the cached data plane
  --offline        never touch the network

A publish is only complete after the public URL is opened and the rendered DOM
matches the computed estimate. The saved key alone is not a receipt.

Examples:
  aws-calc-axi publish estimate.yaml --receipt receipts/s3.json
  aws-calc-axi publish estimate.yaml --name "axi-e2e S3 Standard"
  aws-calc-axi publish estimate.yaml --reuse "https://calculator.aws/#/estimate?id=<key>" --receipt receipts/x.json
`;

/**
 * The banner and the rows it is supposed to sum, from one rendered snapshot.
 *
 * A live editor banner can be stale: the session that produced
 * `receipts/w12-workload-graphs.json` showed 8.51 while its own four service
 * rows and its redux `totalCost` both said 8.53. Recording all three numbers in
 * the receipt keeps that finding reproducible instead of describing it only in
 * prose.
 */
export interface OracleBannerEvidence {
  bannerMonthly: number | null;
  serviceRowsMonthly: number | null;
  /** The running app's own estimate total (redux `totalCost.monthly`). */
  stateTotalMonthly: number | null;
  /** True only when the banner equals the sum of its own service rows. */
  bannerMatchesServiceRows: boolean;
  /**
   * The banner the per-subtotal rounding rule predicts, recorded only when it
   * differs from the service-row sum (see `editorBannerRounding`).
   */
  expectedMonthly?: number | null;
  /** True when the banner equals that predicted figure to the cent. */
  bannerExplainedByRounding?: boolean;
}

export interface PublicationReceipt {
  estimate: string;
  specHash: string;
  /**
   * Hash of the priced configuration that was published (see
   * `pricedConfiguration`). Link reuse needs both hashes: a spec-only hash
   * cannot tell that the engine's wire format changed (for example a
   * component's saved value), so it would silently re-verify a stale link.
   */
  payloadHash?: string;
  /**
   * Which projection `payloadHash` covers. Absent means version 1, the whole
   * saved payload including display text, which no current build can match:
   * a reader that compares hashes must check this first.
   */
  payloadVersion?: number;
  url: string;
  savedKey: string;
  /**
   * Where this link came from. `published` is a fresh POST; `reused-receipt` is
   * the link already recorded at this receipt path, either because both hashes
   * still match or because the link's own payload still holds this priced
   * configuration; `existing-link` is a link named with `--reuse` or re-read by
   * `verify --receipt`. Absent on receipts written before this field existed;
   * the honest default for those is "we posted it".
   */
  origin?: "published" | "reused-receipt" | "existing-link";
  publishedAt: string;
  expires: string;
  native: Record<string, unknown>;
  oracle?: {
    /**
     * `probe` is a second link whose page recomputes from
     * `calculationComponents`; `editor-recompute` opens the published link and
     * uses the calculator editor, which is the only live recomputation path
     * that rehydrates dataTransferV2 rows.
     */
    kind: "probe" | "editor-recompute";
    url: string;
    savedKey: string;
    recomputed: RenderedEstimate;
    mismatches: Mismatch[];
    verdict: "pass" | "fail";
    banner?: OracleBannerEvidence;
  };
  stored: {
    services: Array<{ serviceCode: string; monthly: number; upfront: number }>;
    totalCost: Estimate["totalCost"];
  };
  rendered: RenderedEstimate;
  expectation: RenderedExpectation;
  mismatches: Mismatch[];
  /**
   * Pass only when the rendered page matched AND, when an oracle was taken, the
   * live recompute agreed. This is the rule `src/ledger.ts` applies; a
   * render-only pass with a failing oracle would be a quiet untruth.
   */
  verdict: "pass" | "fail";
  /** Named failing checks when `verdict` is `fail` (render, oracle, banner). */
  verdictReason?: string;
}

export function expectationFrom(
  result: BuildResult,
  spec: EstimateSpec,
  includeConfigSummary = true,
  options: { bannerMonthly?: number | undefined } = {}
): RenderedExpectation {
  const monthly =
    options.bannerMonthly ??
    Math.round((result.serviceTotal.monthly + (result.support?.cost.monthly ?? 0)) * 100) / 100;
  const upfront = result.serviceTotal.upfront;
  return {
    title: spec.name,
    monthly,
    upfront,
    annual: twelveMonth(monthly, upfront),
    services: result.services
      .filter((entry) => entry.path.startsWith("services["))
      .map((entry) => ({
      name: entry.evaluated.serviceName,
      monthly: entry.evaluated.serviceCost.monthly ?? 0,
      ...(entry.evaluated.serviceCost.upfront === undefined
        ? {}
        : { upfront: entry.evaluated.serviceCost.upfront }),
      region: entry.evaluated.regionName,
      ...(includeConfigSummary && entry.evaluated.configSummary
        ? { configSummary: entry.evaluated.configSummary }
        : {}),
    })),
    ...(result.support
      ? { support: { nameContains: result.support.title, monthly: result.support.cost.monthly } }
      : {}),
    groups: collectGroupNames(spec),
    groupRows: result.groups
      .filter((group) => group.path.split(".").length === 1)
      .map((group) => ({ name: group.name, monthly: group.monthly, upfront: group.upfront })),
  };
}

function collectGroupNames(spec: EstimateSpec): string[] {
  const names: string[] = [];
  const walk = (groups: EstimateSpec["groups"]): void => {
    for (const group of groups) {
      names.push(group.name);
      walk(group.groups);
    }
  };
  walk(spec.groups);
  return names;
}

function storedComparison(stored: Estimate): PublicationReceipt["stored"] {
  const services = Object.values(stored.services).flatMap((service) => [
    {
      serviceCode: service.serviceCode,
      monthly: service.serviceCost.monthly ?? 0,
      upfront: service.serviceCost.upfront ?? 0,
    },
    ...(service.subServices ?? []).map((child) => ({
      serviceCode: child.serviceCode,
      monthly: child.serviceCost.monthly ?? 0,
      upfront: child.serviceCost.upfront ?? 0,
    })),
  ]);
  return { services, totalCost: stored.totalCost };
}

export interface PublishOptions {
  specPath: string;
  name?: string | undefined;
  receiptPath?: string | undefined;
  screenshotPath?: string | undefined;
  session?: string | undefined;
  oracle?: boolean | undefined;
  oracleEditor?: boolean | undefined;
  forcePublish?: boolean | undefined;
  /** An already-published link to re-read instead of posting a new one. */
  reuseUrl?: string | undefined;
  flags: ParsedArgs["flags"];
}

function specHashOf(spec: EstimateSpec): string {
  const canonical = JSON.stringify(spec, Object.keys(spec).sort());
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

async function previousReceipt(path: string): Promise<PublicationReceipt | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as PublicationReceipt;
  } catch {
    return undefined;
  }
}

/** Parse the first `x.yy` amount in a rendered cell. */
function moneyOfText(text: string | null): number | null {
  if (!text) return null;
  const match = /(-?[0-9][0-9,]*\.[0-9]{2})/.exec(text);
  if (!match) return null;
  const value = Number(match[1]!.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** Banner vs its own service rows vs the app state's estimate total. */
export function oracleBannerEvidence(
  rendered: RenderedEstimate,
  expectedBannerMonthly: number | null = null
): OracleBannerEvidence {
  const values = rendered.services
    .map((row) => moneyOfText(row.monthly))
    .filter((value): value is number => value !== null);
  const serviceRowsMonthly = values.length
    ? Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100
    : null;
  const bannerMonthly = rendered.monthlyValue ?? null;
  const base: OracleBannerEvidence = {
    bannerMonthly,
    serviceRowsMonthly,
    stateTotalMonthly: rendered.stateTotalMonthly ?? null,
    bannerMatchesServiceRows:
      bannerMonthly !== null &&
      serviceRowsMonthly !== null &&
      Math.abs(bannerMonthly - serviceRowsMonthly) < 0.005,
  };
  if (expectedBannerMonthly === null || expectedBannerMonthly === undefined) return base;
  return {
    ...base,
    expectedMonthly: expectedBannerMonthly,
    bannerExplainedByRounding:
      bannerMonthly !== null && Math.abs(bannerMonthly - expectedBannerMonthly) < 0.005,
  };
}

/**
 * The banner live's editor recomputes, and the residue that separates it from
 * the total our native build reports.
 *
 * live's banner helper (`analysis/bundle.js` offset 873512) adds one rounded
 * number per priceDisplay subtotal:
 *
 *   const a = (e) => Number(new Decimal(e).toFixed(2));  // per subtotal
 *   subtotals.forEach((st) => { if (st.costType === "Monthly") monthly += a(st.value) })
 *
 * A service row adds its subtotals at full precision and rounds once, so the
 * two figures part company exactly when a subtotal carries a sub-cent part.
 * `prep-d-02` is the case that exposed it: AWS IoT Analytics is 23.002412 +
 * 0.634764, so the banner uses 23.00 + 0.63 = 23.63 while the row shows 23.64,
 * and the editor banner is 923.11 where the stored total is 923.12.
 *
 * This is not a tolerance. The expected banner is computed exactly and the
 * comparison stays `|actual - expected| < 0.005`; what it replaces is expecting
 * the editor banner to equal our native total, which it does not whenever the
 * residue is non-zero. Three guards keep it honest. The per-service sum must
 * agree with the raw sum, or the model does not hold and the old exact rule
 * applies unchanged. The residue is bounded at five cents: each sub-cent
 * subtotal can move it by at most half a cent, so a larger gap is a maths
 * difference rather than live's rounding (measured cases are one cent here and
 * two cents across the two Comprehend custom-label children). And no support
 * plan may be attached, because the live banner includes support and this
 * prediction does not.
 */
export interface EditorBannerRounding {
  /** Sum of the Monthly subtotals, each rounded to cents: what live adds. */
  monthly: number;
  annual: number;
  /** Sum of the raw subtotals: what the stored total rounds to. */
  rawMonthly: number;
  /** Rounded residue in cents; negative means the banner lands below the rows. */
  residueCents: number;
}

const MAX_ROUNDING_RESIDUE_CENTS = 5;

export function editorBannerRounding(result: BuildResult): EditorBannerRounding | null {
  if (result.support) return null;
  const services = result.services.filter((entry) => entry.path.startsWith("services["));
  if (services.length === 0) return null;
  const round2 = (value: number): number => Math.round(value * 100) / 100;
  let rawMonthly = 0;
  let perSubtotal = 0;
  let perService = 0;
  for (const entry of services) {
    const monthly = entry.evaluated.subtotals
      .filter((subtotal) => subtotal.costType === "Monthly")
      .map((subtotal) => subtotal.value);
    const serviceRaw = monthly.reduce((sum, value) => sum + value, 0);
    rawMonthly += serviceRaw;
    perSubtotal += monthly.reduce((sum, value) => sum + round2(value), 0);
    perService += round2(serviceRaw);
  }
  const totalMonthly = round2(rawMonthly);
  // A row that is not its own rounded subtotal sum means the model does not
  // hold for this estimate, so no prediction is offered.
  if (Math.abs(perService - totalMonthly) > 0.005) return null;
  const monthly = round2(perSubtotal);
  const residueCents = Math.round((monthly - totalMonthly) * 100);
  if (Math.abs(residueCents) > MAX_ROUNDING_RESIDUE_CENTS) return null;
  const upfront = result.serviceTotal.upfront;
  return { monthly, annual: twelveMonth(monthly, upfront), rawMonthly, residueCents };
}

/**
 * Apply the ledger's pass rule to a receipt: render pass AND oracle pass.
 *
 * The fields are recomputed from the recorded evidence, so this is also how an
 * older receipt adopts the shape. `verdict` is not a new value (such as
 * "stale-banner") because every consumer already branches on the ledger's
 * binary pass/fail; the named reason lives in `verdictReason`.
 */
export function finalizePublicationReceipt(
  draft: Omit<PublicationReceipt, "verdict"> & { verdict?: "pass" | "fail" }
): PublicationReceipt {
  const { verdictReason: _previousReason, ...rest } = draft;
  const oracle = rest.oracle
    ? {
        ...rest.oracle,
        banner: oracleBannerEvidence(
          rest.oracle.recomputed,
          rest.oracle.banner?.expectedMonthly ?? null
        ),
        verdict: rest.oracle.mismatches.length === 0 ? ("pass" as const) : ("fail" as const),
      }
    : undefined;
  const reasons: string[] = [];
  if (rest.mismatches.length > 0) {
    reasons.push(`render: ${rest.mismatches.map((entry) => entry.field).join(", ")}`);
  }
  if (oracle && oracle.verdict === "fail") {
    reasons.push(`oracle: ${oracle.mismatches.map((entry) => entry.field).join(", ")}`);
  }
  if (oracle?.banner && !oracle.banner.bannerMatchesServiceRows && oracle.banner.bannerExplainedByRounding !== true) {
    reasons.push(
      `oracle banner: ${oracle.banner.bannerMonthly} vs service rows ` +
        `${oracle.banner.serviceRowsMonthly}` +
        (oracle.banner.stateTotalMonthly === null
          ? ""
          : ` (state total ${oracle.banner.stateTotalMonthly})`)
    );
  }
  return {
    ...rest,
    ...(oracle ? { oracle } : {}),
    verdict: reasons.length === 0 ? "pass" : "fail",
    ...(reasons.length > 0 ? { verdictReason: reasons.join("; ") } : {}),
  };
}

export interface PublicationEvidence {
  url: string;
  savedKey: string;
  publishedAt: string;
  origin: NonNullable<PublicationReceipt["origin"]>;
  /** A second link whose read-only page recomputes the payload itself. */
  probe?: { url: string; savedKey: string } | undefined;
}

/**
 * Read the link, diff it against the native build, take the oracle when asked,
 * and finalize the receipt.
 *
 * One function serves a fresh post, a reused link, and a link re-read by
 * `verify --receipt`, so all three produce the same evidence for the same pass
 * rule. The rule itself lives in `finalizePublicationReceipt`.
 */
async function assembleReceipt(options: {
  spec: EstimateSpec;
  result: BuildResult;
  specHash: string;
  evidence: PublicationEvidence;
  oracle: "none" | "probe" | "editor";
  session?: string | undefined;
}): Promise<PublicationReceipt> {
  const { spec, result, evidence } = options;
  const stored = await retrieveEstimate(evidence.savedKey);
  const publishedName = stored.name || spec.name;
  const rendered = readRenderedEstimate(evidence.url, {
    ...(options.session ? { session: options.session } : {}),
    waitText: publishedName,
    expectedEstimateId: evidence.savedKey,
  });
  const expectation = expectationFrom(result, { ...spec, name: publishedName });
  const mismatches = diffRendered(rendered, expectation);

  let oracle: PublicationReceipt["oracle"];
  if (options.oracle === "editor") {
    // The read-only recompute path silently drops dataTransferV2 (the probe
    // renders 0), while the editor rehydrates the saved rows. Clicking
    // Update estimate is therefore the live oracle for these components.
    const recomputed = readRenderedEstimate(evidence.url, {
      ...(options.session ? { session: options.session } : {}),
      waitText: publishedName,
      recompute: true,
      expectedEstimateId: evidence.savedKey,
    });
    // The editor rebuilds the summary before the UI string table settles, so
    // the same row can render "0 TB per month" or "0 tb_month". Costs are the
    // deterministic signal; summary shape is covered by unit tests and the
    // stored native render.
    // The banner adds one rounded subtotal at a time (see
    // `editorBannerRounding`), so when that residue is non-zero the expected
    // banner is that exact figure rather than our native total.
    const rounding = editorBannerRounding(result);
    const predictedBanner =
      rounding && rounding.residueCents !== 0 ? rounding.monthly : undefined;
    const oracleMismatches = diffRendered(
      recomputed,
      expectationFrom(
        result,
        { ...spec, name: publishedName },
        false,
        predictedBanner === undefined ? {} : { bannerMonthly: predictedBanner }
      )
    );
    oracle = {
      kind: "editor-recompute",
      url: evidence.url,
      savedKey: evidence.savedKey,
      recomputed,
      mismatches: oracleMismatches,
      verdict: oracleMismatches.length === 0 ? "pass" : "fail",
      ...(predictedBanner === undefined
        ? {}
        : { banner: oracleBannerEvidence(recomputed, predictedBanner) }),
    };
  } else if (options.oracle === "probe") {
    const probe = evidence.probe;
    if (!probe) throw new Error("the probe oracle needs a probe link");
    const recomputed = readRenderedEstimate(probe.url, {
      ...(options.session ? { session: options.session } : {}),
      waitText: spec.name,
      expectedEstimateId: probe.savedKey,
    });
    const oracleMismatches = diffRendered(recomputed, expectationFrom(result, spec));
    oracle = {
      kind: "probe",
      url: probe.url,
      savedKey: probe.savedKey,
      recomputed,
      mismatches: oracleMismatches,
      verdict: oracleMismatches.length === 0 ? "pass" : "fail",
    };
  }

  const createdOn = stored.metaData.createdOn ?? evidence.publishedAt;
  const draft: Omit<PublicationReceipt, "verdict"> = {
    estimate: spec.name,
    specHash: options.specHash,
    payloadHash: pricedConfigurationHash(result.estimate),
    payloadVersion: PRICED_CONFIGURATION_VERSION,
    url: evidence.url,
    savedKey: evidence.savedKey,
    origin: evidence.origin,
    publishedAt: evidence.publishedAt,
    expires: expiryOf(createdOn),
    native: {
      ...costSummary(result),
      services: result.services.map((entry) => ({
        code: entry.evaluated.serviceCode,
        template: entry.evaluated.estimateFor,
        region: entry.evaluated.region,
        monthly: entry.evaluated.serviceCost.monthly ?? 0,
        upfront: entry.evaluated.serviceCost.upfront ?? 0,
        summary: entry.evaluated.configSummary,
      })),
    },
    stored: storedComparison(stored),
    rendered,
    ...(oracle ? { oracle } : {}),
    expectation,
    mismatches,
  };
  return finalizePublicationReceipt(draft);
}

/**
 * Refuse a link whose stored payload does not hold the priced configuration this
 * spec builds.
 *
 * A receipt is evidence about one configuration. Without this check a link from
 * any estimate could be re-read, diffed against an unrelated spec, and written
 * up as coverage it never had.
 *
 * The comparison is `pricedConfiguration`: the components, the money they
 * produce, and the currency. It is not the display text, so a renamed fixture or
 * a relabelled service can still be re-read - and the re-read still diffs every
 * rendered label, so nothing about presentation goes unchecked.
 *
 * The stored copy is hashed with live's HTML encoding undone (`&` arrives as
 * `&amp;`, see analysis/FINDINGS.md section 27). The local payload is hashed
 * exactly as built.
 */
export function assertSameConfiguration(
  savedKey: string,
  local: Estimate,
  stored: Estimate
): void {
  const remoteHash = pricedConfigurationHash(withLiveEncodingUndone(stored));
  const localHash = pricedConfigurationHash(local);
  if (remoteHash !== localHash) {
    throw new Error(
      `refusing link ${savedKey}: its priced configuration is ${remoteHash} but this spec builds ${localHash}. ` +
        `Reuse only covers one configuration; publish a new link instead`
    );
  }
}

/**
 * Whether the link still holds this configuration, without throwing.
 *
 * Used only to decide whether a publish can reuse the link its receipt already
 * records. A network failure means "cannot confirm", and the caller posts a new
 * link rather than inventing evidence.
 */
async function linkHoldsConfiguration(url: string, local: Estimate): Promise<boolean> {
  try {
    await evidenceForExistingLink(url, local);
    return true;
  } catch {
    return false;
  }
}

async function writeReceiptArtifacts(
  receipt: PublicationReceipt,
  options: {
    receiptPath?: string | undefined;
    screenshotPath?: string | undefined;
    session?: string | undefined;
  }
): Promise<void> {
  if (options.receiptPath) {
    await mkdir(dirname(options.receiptPath), { recursive: true });
    await writeFile(options.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  }
  if (options.screenshotPath) {
    await mkdir(dirname(options.screenshotPath), { recursive: true });
    // Awaited: a failed capture used to float as an unhandled rejection, so a
    // publish could report `pass` with no screenshot on disk.
    await captureScreenshot(receipt.url, options.screenshotPath, {
      ...(options.session ? { session: options.session } : {}),
      expectedEstimateId: receipt.savedKey,
    });
  }
}

export async function runPublish(options: PublishOptions): Promise<{
  receipt: PublicationReceipt;
  result: BuildResult;
}> {
  const spec = await readSpec(options.specPath, {
    ...(options.name ? { name: options.name } : {}),
  });
  const result = await buildFromSpec(spec, options.flags);
  const specHash = specHashOf(spec);
  const payloadHash = pricedConfigurationHash(result.estimate);
  if (options.oracle && options.oracleEditor) {
    throw new Error("use either --oracle or --oracle-editor, not both");
  }

  const previous =
    options.receiptPath && !options.forcePublish
      ? await previousReceipt(options.receiptPath)
      : undefined;
  // Two ways to reuse the link a receipt already records, and both are about the
  // priced configuration rather than the fixture text:
  //
  // - both hashes still match: nothing to check, no read needed;
  // - they do not (a rename moves `specHash`, and a receipt minted before
  //   `payloadVersion` 2 cannot be compared at all): ask the link itself. The
  //   same `assertSameConfiguration` that guards `--reuse` decides, so a fixture
  //   rename re-reads its own link instead of spending a new one, and a changed
  //   component or price still posts.
  const hashesMatch =
    previous !== undefined &&
    previous.specHash === specHash &&
    previous.payloadVersion === PRICED_CONFIGURATION_VERSION &&
    previous.payloadHash === payloadHash;
  const receiptReuse = !options.reuseUrl && previous?.url
    ? hashesMatch
      ? previous
      : (await linkHoldsConfiguration(previous.url, result.estimate))
        ? previous
        : undefined
    : undefined;

  const publication: PublicationEvidence = options.reuseUrl
    ? await evidenceForExistingLink(options.reuseUrl, result.estimate)
    : receiptReuse
      ? {
          url: receiptReuse.url,
          savedKey: receiptReuse.savedKey,
          publishedAt: receiptReuse.publishedAt,
          origin: "reused-receipt",
        }
      : { ...(await publishEstimate(result.estimate)), origin: "published" };

  if (options.oracle) {
    // Receipts written before the `kind` discriminant are probe oracles.
    const previousOracle = receiptReuse?.oracle;
    const reuseProbe =
      previousOracle &&
      (previousOracle.kind ?? "probe") === "probe" &&
      previousOracle.url &&
      previousOracle.savedKey
        ? previousOracle
        : undefined;
    const probe = reuseProbe
      ? { url: reuseProbe.url, savedKey: reuseProbe.savedKey }
      : await publishProbe(result.estimate);
    publication.probe = { url: probe.url, savedKey: probe.savedKey };
  }

  const receipt = await assembleReceipt({
    spec,
    result,
    specHash,
    evidence: publication,
    oracle: options.oracleEditor ? "editor" : options.oracle ? "probe" : "none",
    ...(options.session ? { session: options.session } : {}),
  });

  await writeReceiptArtifacts(receipt, {
    receiptPath: options.receiptPath,
    screenshotPath: options.screenshotPath,
    session: options.session,
  });

  return { receipt, result };
}

/**
 * Evidence for a link that is already published.
 *
 * `publish --reuse <url>` and `verify --receipt` both land here. The link must
 * hold exactly the payload the local spec builds; nothing is posted and nothing
 * is written when it does not.
 */
export async function evidenceForExistingLink(
  url: string,
  local: Estimate
): Promise<PublicationEvidence> {
  const savedKey = savedKeyFromUrl(url);
  if (!savedKey) {
    throw new Error(
      `expected a calculator.aws estimate link such as https://calculator.aws/#/estimate?id=<key>, got ${url}`
    );
  }
  const stored = await retrieveEstimate(savedKey);
  assertSameConfiguration(savedKey, local, stored);
  return {
    url,
    savedKey,
    publishedAt: stored.metaData.createdOn ?? new Date().toISOString(),
    origin: "existing-link",
  };
}

export interface ExistingLinkOptions {
  url: string;
  specPath: string;
  name?: string | undefined;
  receiptPath?: string | undefined;
  screenshotPath?: string | undefined;
  session?: string | undefined;
  oracleEditor: boolean;
  flags: ParsedArgs["flags"];
}

/**
 * Write the receipt a fresh post would have written, from a link that already
 * exists. Reuse that costs no new public link: the render must still match, and
 * the editor oracle must still agree, or the receipt is not a pass.
 */
export async function receiptForExistingLink(options: ExistingLinkOptions): Promise<{
  receipt: PublicationReceipt;
  result: BuildResult;
}> {
  const spec = await readSpec(options.specPath, {
    ...(options.name ? { name: options.name } : {}),
  });
  const result = await buildFromSpec(spec, options.flags);
  const evidence = await evidenceForExistingLink(options.url, result.estimate);
  const receipt = await assembleReceipt({
    spec,
    result,
    specHash: specHashOf(spec),
    evidence,
    oracle: options.oracleEditor ? "editor" : "none",
    ...(options.session ? { session: options.session } : {}),
  });
  await writeReceiptArtifacts(receipt, {
    receiptPath: options.receiptPath,
    screenshotPath: options.screenshotPath,
    session: options.session,
  });
  return { receipt, result };
}

export function expiryOf(createdOn: string): string {
  const date = new Date(createdOn);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

export function publishOutput(receipt: PublicationReceipt): Record<string, unknown> {
  return {
    publication: {
      url: receipt.url,
      savedKey: receipt.savedKey,
      estimate: receipt.estimate,
      ...(receipt.origin ? { origin: receipt.origin } : {}),
      monthly: receipt.rendered.monthlyValue,
      upfront: receipt.rendered.upfrontValue,
      annual: receipt.rendered.annualValue,
      expires: receipt.expires,
      // `render` is the DOM comparison; `verdict` is the ledger rule and also
      // requires the oracle to pass.
      render: receipt.mismatches.length === 0 ? "pass" : "fail",
      verdict: receipt.verdict,
      verified: receipt.verdict === "pass",
      ...(receipt.verdictReason ? { verdictReason: receipt.verdictReason } : {}),
      ...(receipt.oracle
        ? { oracle: receipt.oracle.verdict, oracleUrl: receipt.oracle.url }
        : {}),
      ...(receipt.oracle?.banner && !receipt.oracle.banner.bannerMatchesServiceRows
        ? { oracleBanner: receipt.oracle.banner }
        : {}),
      ...(receipt.rendered.banner ? { banner: receipt.rendered.banner } : {}),
    },
    ...(receipt.mismatches.length > 0 ? { mismatches: receipt.mismatches } : {}),
    ...(receipt.oracle && receipt.oracle.mismatches.length > 0
      ? { oracleMismatches: receipt.oracle.mismatches }
      : {}),
    help:
      receipt.verdict === "pass"
        ? [
            `Open ${receipt.url} to review the published page`,
            `Run \`aws-calc-axi verify ${receipt.url}\` to re-read the rendered DOM`,
          ]
        : [
            receipt.verdictReason
              ? `Not a pass: ${receipt.verdictReason}`
              : "Not a pass: the render or the oracle disagreed",
            "Keep the receipt as the finding; re-publish on a new day rather than working around it",
          ],
  };
}

export async function publishCommand(args: ParsedArgs): Promise<Record<string, unknown>> {
  if (args.help) return { help: publishHelp };
  const specPath = requirePositional(args, "publish", "an estimate file");
  const receiptPath = stringFlag(args.flags, "receipt");
  const { receipt } = await runPublish({
    specPath,
    name: stringFlag(args.flags, "name"),
    receiptPath,
    screenshotPath: stringFlag(args.flags, "screenshot"),
    session: stringFlag(args.flags, "session"),
    oracle: args.flags["oracle"] === true,
    oracleEditor: args.flags["oracle-editor"] === true,
    forcePublish: args.flags["force-publish"] === true,
    reuseUrl: stringFlag(args.flags, "reuse"),
    flags: args.flags,
  });
  if (receipt.verdict !== "pass" || receipt.oracle?.verdict === "fail") process.exitCode = 1;
  return publishOutput(receipt);
}

