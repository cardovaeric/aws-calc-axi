import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { decodeLiveText } from "./live-text.ts";

export interface ServiceRow {
  name: string | null;
  upfront: string | null;
  monthly: string | null;
  description: string | null;
  region: string | null;
  configSummary: string | null;
  status: string | null;
}

export interface RenderedGroup {
  name: string;
  root: boolean;
  parent: boolean;
}

export interface RenderedEstimate {
  url: string;
  title: string | null;
  monthly: string | null;
  upfront: string | null;
  annual: string | null;
  monthlyValue: number | null;
  upfrontValue: number | null;
  annualValue: number | null;
  estimateDate: string | null;
  banner: string | null;
  readOnlyNotice: boolean;
  /**
   * The estimate's own total from the running app state (the redux `totalCost`),
   * read from the React tree after `Update estimate`. It is evidence that a
   * banner number and the rows it should sum disagree. Null when the walk finds
   * no estimate object (for example on the read-only page).
   */
  stateTotalMonthly?: number | null;
  /**
   * The estimate id the running app says it has loaded, read from its own state
   * (`rootGroup.metaData.estimateId`), not from the address bar. The address bar
   * proves only what was typed: the calculator rewrites it to `#/estimate` after
   * a load, and a fragment-only change can leave the previous estimate on screen.
   * Null when the walk found no id, which is not proof of anything.
   */
  loadedEstimateId?: string | null;
  services: ServiceRow[];
  groups: RenderedGroup[];
  supportRow: ServiceRow | null;
  capturedAt: string;
}

export interface VerifyOptions {
  session?: string;
  timeoutMs?: number;
  /** Text that must appear before extraction (usually the estimate name). */
  waitText?: string;
  /**
   * Click "Update estimate" first, which makes the live editor recompute every
   * service cost from `calculationComponents`. This is the live UI oracle.
   */
  recompute?: boolean;
  /**
   * The estimate the caller asked for. When set, a read only counts if the
   * app's own loaded state reports this id; anything else is a hard failure.
   */
  expectedEstimateId?: string | undefined;
}

export class BrowserError extends Error {
  readonly command: string;
  readonly stderr: string;

  constructor(command: string, stderr: string) {
    super(`agent-browser failed: ${command}: ${stderr.trim().slice(0, 800)}`);
    this.name = "BrowserError";
    this.command = command;
    this.stderr = stderr;
  }
}

const DEFAULT_SESSION = "aws-cal-axi-e2e";

function sessionName(options: VerifyOptions): string {
  return options.session ?? process.env["AGENT_BROWSER_SESSION"] ?? DEFAULT_SESSION;
}

function runBrowser(
  args: string[],
  options: VerifyOptions,
  input?: string
): { stdout: string; stderr: string; status: number } {
  const result = spawnSync("agent-browser", ["--session", sessionName(options), ...args], {
    encoding: "utf8",
    input,
    timeout: options.timeoutMs ?? 120_000,
    env: { ...process.env, AGENT_BROWSER_SESSION: sessionName(options) },
  });
  if (result.error) throw new BrowserError(`agent-browser ${args.join(" ")}`, String(result.error));
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    status: result.status ?? 1,
  };
}

function extractionScript(includeStateTotal: boolean): string {
  return String.raw`
(() => {
  const INCLUDE_STATE_TOTAL = ${includeStateTotal ? "true" : "false"};
  const text = (el) => (el ? (el.textContent || "").trim() : null);
  const money = (el) => {
    if (!el) return null;
    const match = /(-?[0-9][0-9,]*\.[0-9]{2})/.exec(el.textContent || "");
    if (!match) return null;
    const value = Number(match[1].replace(/,/g, ""));
    return Number.isFinite(value) ? value : null;
  };
  const bannerEl = (() => {
    const candidates = Array.from(document.querySelectorAll("div,p,span")).filter((el) =>
      /was last updated on/.test(el.textContent || "")
    );
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
    return candidates[0];
  })();
  const bodyText = document.body ? document.body.innerText : "";
  const updatedMatch = /last updated on ([A-Za-z]+ [0-9]{1,2}, [0-9]{4})/.exec(bodyText);
  const table = document.querySelector("table[aria-label='Estimate Services Table']") || document.querySelector("table");
  const columns = {};
  if (table) {
    Array.from(table.querySelectorAll("thead th")).forEach((th, index) => {
      const focus = th.getAttribute("data-focus-id") || "";
      if (focus.startsWith("header-")) {
        const key = focus.slice("header-".length);
        if (!key.startsWith("Symbol(")) columns[key] = index;
      }
    });
  }
  const cellAt = (cells, key, fallbackIndex) => {
    const index = key in columns ? columns[key] : fallbackIndex;
    const value = cells[index];
    return value === undefined ? null : value;
  };
  const services = Array.from(document.querySelectorAll("table tbody tr")).map((row) => {
    const cells = Array.from(row.querySelectorAll("td")).map((cell) => (cell.textContent || "").trim());
    return {
      name: cellAt(cells, "serviceName", 1),
      upfront: cellAt(cells, "upfrontCost", 2),
      monthly: cellAt(cells, "monthlyCost", 3),
      description: cellAt(cells, "description", 4),
      region: cellAt(cells, "region", 5),
      configSummary: cellAt(cells, "configSummary", 6),
      status: cellAt(cells, "status", -1),
    };
  });
  const groups = Array.from(document.querySelectorAll("[data-root-group],[data-parent-group]")).map((el) => ({
    name: (el.textContent || "").trim(),
    root: el.hasAttribute("data-root-group"),
    parent: el.hasAttribute("data-parent-group"),
  }));
  const supportRow = services.find((row) => /Support/i.test(row.name || "")) || null;
  const appState = (() => {
    try {
      const container = Array.from(document.querySelectorAll("*")).find((el) =>
        Object.keys(el).some((key) => key.startsWith("__reactContainer$"))
      );
      if (!container) return { estimateId: null, totalCostMonthly: null };
      const rootKey = Object.keys(container).find((key) => key.startsWith("__reactContainer$"));
      const seen = new Set();
      const visited = new Set();
      const stack = [container[rootKey]];
      const ESTIMATE_ID = /^[0-9a-f]{40}$/;
      let count = 0;
      let estimateId = null;
      let totalCostMonthly = null;
      const scan = (value, depth) => {
        if (!value || typeof value !== "object" || depth > 5 || visited.has(value)) return;
        visited.add(value);
        const meta = value.metaData;
        if (!estimateId && meta && typeof meta.estimateId === "string" && ESTIMATE_ID.test(meta.estimateId)) {
          estimateId = meta.estimateId;
        }
        if (
          INCLUDE_STATE_TOTAL &&
          totalCostMonthly === null &&
          value.totalCost &&
          typeof value.totalCost === "object" &&
          value.services &&
          typeof value.totalCost.monthly === "number"
        ) {
          totalCostMonthly = value.totalCost.monthly;
        }
        for (const key of Object.keys(value)) {
          if (key === "return" || key === "child" || key === "sibling" || key === "stateNode") continue;
          scan(value[key], depth + 1);
        }
      };
      while (stack.length > 0 && count < 5000) {
        const node = stack.pop();
        if (!node || seen.has(node)) continue;
        seen.add(node);
        count += 1;
        scan(node.memoizedProps, 0);
        scan(node.memoizedState, 0);
        if (node.child) stack.push(node.child);
        if (node.sibling) stack.push(node.sibling);
      }
      return { estimateId, totalCostMonthly };
    } catch (error) {
      return { estimateId: null, totalCostMonthly: null };
    }
  })();
  return JSON.stringify({
    title: text(document.querySelector("#current-group-label h1")) || text(document.querySelector("h1")),
    monthly: text(document.querySelector("[data-monthly-cost]")),
    upfront: text(document.querySelector("[data-upfront-cost]")),
    annual: text(document.querySelector("[data-annual-cost]")),
    monthlyValue: money(document.querySelector("[data-monthly-cost]")),
    upfrontValue: money(document.querySelector("[data-upfront-cost]")),
    annualValue: money(document.querySelector("[data-annual-cost]")),
    estimateDate: text(document.querySelector("#estimate-date")),
    banner: updatedMatch ? updatedMatch[0] : text(bannerEl),
    readOnlyNotice: /This is a read only document/.test(bodyText),
    stateTotalMonthly: appState.totalCostMonthly,
    loadedEstimateId: appState.estimateId,
    services,
    groups,
    supportRow,
    capturedAt: new Date().toISOString(),
  });
})()
`;
}

function readSnapshot(url: string, options: VerifyOptions): RenderedEstimate {
  const evaluated = runBrowser(
    ["eval", "--json", "--stdin"],
    options,
    extractionScript(options.recompute === true)
  );
  if (evaluated.status !== 0) {
    throw new BrowserError(`eval on ${url}`, evaluated.stderr || evaluated.stdout);
  }
  const envelope = JSON.parse(evaluated.stdout) as {
    success?: boolean;
    data?: { result?: string };
    error?: string | null;
  };
  if (!envelope.success || !envelope.data?.result) {
    throw new BrowserError(`eval on ${url}`, envelope.error ?? evaluated.stdout);
  }
  const parsed = JSON.parse(envelope.data.result) as Omit<RenderedEstimate, "url">;
  return { url, ...parsed };
}

function sleepSync(ms: number): void {
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

function stableTotals(url: string, options: VerifyOptions): RenderedEstimate {
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  let previous: string | undefined;
  let snapshot = readSnapshot(url, options);
  while (Date.now() < deadline) {
    const key = `${snapshot.monthlyValue}|${snapshot.upfrontValue}|${snapshot.annualValue}|${snapshot.services.length}`;
    if (snapshot.monthly !== null && key === previous) return snapshot;
    previous = key;
    sleepSync(400);
    snapshot = readSnapshot(url, options);
  }
  return snapshot;
}

/**
 * The URL to open for an estimate, with no cache-busting query.
 *
 * The calculator drops the estimate id from its own address once the estimate
 * loads, so the address after a read is `#/estimate`. Re-opening
 * `#/estimate?id=<key>` is therefore already a fragment change the router acts
 * on, and the document is reloaded without help.
 *
 * A `?axi=<ts>` query before the fragment must not come back: the calculator
 * moves it into the fragment (`#/estimate?id=<key>&axi=<ts>`), and that move is
 * itself a navigation. It destroyed the CDP context an in-flight `wait`
 * evaluates in ("Inspected target navigated or closed"), and the rewritten
 * fragment lost the estimate id outright on the routes that saw it. A
 * fragment-only cache buster is not an alternative either: the router treats
 * the extra fragment parameter as an unknown route and lands on a blank
 * `#/estimate?axi=<ts>`. Both were measured against live links, so this
 * function exists only to keep that reasoning in one place.
 */
export function navigationUrl(url: string): string {
  return url;
}

/**
 * A failed read whose page navigated underneath the wait. The estimate is
 * usually fine; the observation was lost, so the read is worth repeating.
 */
const LOST_NAVIGATION = /navigated or closed|Execution context was destroyed|Target closed/i;

function isLostNavigation(error: unknown): boolean {
  return error instanceof BrowserError && LOST_NAVIGATION.test(error.message);
}

/**
 * The page on screen is not the estimate that was asked for.
 *
 * This is the failure a receipt must never survive: a fragment-only change
 * leaves the previous estimate rendered, so the numbers are real and belong to
 * another estimate. `actual === null` means the app's state never named an
 * estimate, which proves nothing either; that case is worth another open, a
 * wrong id is not.
 */
export class IdentityError extends Error {
  readonly url: string;
  readonly expected: string;
  readonly actual: string | null;

  constructor(url: string, expected: string, actual: string | null) {
    super(
      actual === null
        ? `the page at ${url} never showed which estimate it loaded; expected ${expected}`
        : `the page at ${url} holds estimate ${actual}, not ${expected}`
    );
    this.name = "IdentityError";
    this.url = url;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Prove the page that was read is the page that was asked for.
 *
 * Read from the app's own state, not from the address bar: the calculator
 * rewrites its address to `#/estimate` after a load, so the URL cannot tell one
 * estimate from another.
 */
function assertIdentity(
  rendered: RenderedEstimate,
  url: string,
  options: VerifyOptions
): void {
  const expected = options.expectedEstimateId;
  if (!expected) return;
  const actual = rendered.loadedEstimateId ?? null;
  if (actual === expected) return;
  throw new IdentityError(url, expected, actual);
}

/**
 * Open a published estimate and wait for its rows to appear.
 *
 * A navigation that lands while `wait` is evaluating rejects the whole read even
 * though the page settled correctly a moment later, so a lost observation is
 * retried (bounded, and only that error class). The retry never relaxes what the
 * read is allowed to report.
 *
 * Every attempt blanks the tab first. The calculator addresses an estimate in
 * the fragment, so opening one estimate over another is a same-document hash
 * change: the previous estimate's rows stay on screen long enough for
 * `[data-monthly-cost]` to match the old document, and a read with no
 * `waitText` then reported the previous estimate's cost (measured: a re-read of
 * the 11.80 lambda link answered 0.40, the SQS figure still on screen). Blanking
 * makes each read a document load, so what comes back can only be the estimate
 * that was asked for.
 */
/** How long a read waits for a loaded payload before it gives up on the page. */
const SETTLE_TIMEOUT_MS = 15_000;

/**
 * Wait until the estimate payload itself and a total are on the page, bounded.
 *
 * Visibility is not evidence. A page can show the new estimate's name while the
 * app still holds the previous payload, and a partial load can show a name with
 * no payload at all (measured: no `metaData.estimateId` and no `totalCost` four
 * seconds in). Neither is a page to read, so the read waits for the payload's
 * own identity and a monthly total before it returns anything.
 */
function settleSnapshot(url: string, options: VerifyOptions): RenderedEstimate {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  const needsIdentity = Boolean(options.expectedEstimateId);
  const complete = (snapshot: RenderedEstimate): boolean =>
    snapshot.monthlyValue !== null && (!needsIdentity || Boolean(snapshot.loadedEstimateId));
  let snapshot = readSnapshot(url, options);
  while (!complete(snapshot) && Date.now() < deadline) {
    sleepSync(400);
    snapshot = readSnapshot(url, options);
  }
  return snapshot;
}

function openAndSettle(url: string, options: VerifyOptions): RenderedEstimate {
  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      runBrowser(["open", "about:blank"], options);
      const open = runBrowser(["open", navigationUrl(url)], options);
      if (open.status !== 0) throw new BrowserError(`open ${url}`, open.stderr || open.stdout);

      if (options.waitText) {
        const named = runBrowser(["wait", "--text", options.waitText], options);
        if (named.status !== 0) {
          throw new BrowserError(
            `wait for "${options.waitText}" on ${url}`,
            named.stderr || "the page never showed the expected estimate name"
          );
        }
      }
      const wait = runBrowser(["wait", "[data-monthly-cost]"], options);
      if (wait.status !== 0) {
        throw new BrowserError(`wait [data-monthly-cost] ${url}`, wait.stderr || wait.stdout);
      }
      const rendered = settleSnapshot(url, options);
      assertIdentity(rendered, url, options);
      return rendered;
    } catch (error) {
      const retryable =
        isLostNavigation(error) || (error instanceof IdentityError && error.actual === null);
      if (attempt === attempts || !retryable) throw error;
      sleepSync(500);
    }
  }
  throw new BrowserError(`open ${url}`, "the page never settled");
}

/** Open a public estimate URL, wait for it to render, and read the visible DOM. */
export function readRenderedEstimate(url: string, options: VerifyOptions = {}): RenderedEstimate {
  const settled = openAndSettle(url, options);

  if (options.recompute) {
    const clicked = runBrowser(
      ["find", "role", "button", "click", "--name", "Update estimate button"],
      options
    );
    if (clicked.status === 0) {
      runBrowser(["wait", "--fn", "location.hash === '#/estimate'"], options);
      const recomputed = stableTotals(url, options);
      assertIdentity(recomputed, url, options);
      return recomputed;
    }
  }

  return settled;
}

export interface RenderedExpectation {
  monthly?: number;
  upfront?: number;
  annual?: number;
  services?: Array<{
    name: string;
    monthly?: number;
    upfront?: number;
    region?: string;
    configSummary?: string;
  }>;
  support?: { nameContains?: string; monthly?: number };
  groups?: string[];
  /** Group rows live in the service table on the landing page. */
  groupRows?: Array<{ name: string; monthly?: number; upfront?: number }>;
  title?: string;
}

export interface Mismatch {
  field: string;
  expected: string;
  actual: string;
}

function moneyText(value: number): string {
  return value.toFixed(2);
}

function compareMoney(field: string, expected: number, actual: number | null): Mismatch[] {
  if (actual === null) return [{ field, expected: moneyText(expected), actual: "missing" }];
  if (Math.abs(actual - expected) > 0.005) {
    return [{ field, expected: moneyText(expected), actual: moneyText(actual) }];
  }
  return [];
}

/** Diff a rendered estimate against expectations. An empty list means PASS. */
export function diffRendered(
  rendered: RenderedEstimate,
  expectation: RenderedExpectation
): Mismatch[] {
  const mismatches: Mismatch[] = [];

  if (expectation.title !== undefined) {
    if ((rendered.title ?? "").trim() !== expectation.title.trim()) {
      mismatches.push({ field: "title", expected: expectation.title, actual: rendered.title ?? "missing" });
    }
  }
  if (expectation.monthly !== undefined) {
    mismatches.push(...compareMoney("monthly", expectation.monthly, rendered.monthlyValue));
  }
  if (expectation.upfront !== undefined) {
    mismatches.push(...compareMoney("upfront", expectation.upfront, rendered.upfrontValue));
  }
  if (expectation.annual !== undefined) {
    mismatches.push(...compareMoney("annual", expectation.annual, rendered.annualValue));
  }

  const remaining = [...rendered.services];
  const normalize = (value: string): string => value.replace(/\s+/g, " ").trim();
  // Live's save path stores `configSummary` through an HTML sanitizer, so a raw
  // label `Gigabytes Inserted & Indexed` is served as `... &amp; ...` and the
  // read-only page prints that text verbatim. The definition and the editor
  // recompute both carry the raw label, which is the reference, so decode the
  // live side only. Expectations are never decoded: an expected label that
  // spells an entity still fails against live's raw text, and any other label
  // difference survives, so this cannot hide one. See analysis/FINDINGS.md
  // section 27.
  const liveSummary = (value: string | null | undefined): string =>
    normalize(decodeLiveText(value ?? ""));
  for (const expected of expectation.services ?? []) {
    // Duplicate display names are normal (three EBS rows all render as
    // "Amazon Elastic Block Store (EBS)"). Match the config summary when the
    // expectation carries one, then fall back to the first unused row.
    let index = -1;
    if (expected.configSummary !== undefined) {
      const wanted = normalize(expected.configSummary);
      index = remaining.findIndex(
        (candidate) =>
          normalize(candidate.name ?? "") === normalize(expected.name) &&
          liveSummary(candidate.configSummary) === wanted
      );
    }
    if (index < 0) {
      index = remaining.findIndex(
        (candidate) => normalize(candidate.name ?? "") === normalize(expected.name)
      );
    }
    if (index < 0) {
      mismatches.push({ field: `service:${expected.name}`, expected: "present", actual: "missing" });
      continue;
    }
    const row = remaining.splice(index, 1)[0]!;
    if (expected.monthly !== undefined) {
      mismatches.push(
        ...compareMoney(`service:${expected.name}:monthly`, expected.monthly, moneyValue(row.monthly))
      );
    }
    if (expected.upfront !== undefined) {
      mismatches.push(
        ...compareMoney(`service:${expected.name}:upfront`, expected.upfront, moneyValue(row.upfront))
      );
    }
    if (expected.region !== undefined && (row.region ?? "").trim() !== expected.region) {
      mismatches.push({
        field: `service:${expected.name}:region`,
        expected: expected.region,
        actual: row.region ?? "missing",
      });
    }
    if (expected.configSummary !== undefined) {
      const actual = liveSummary(row.configSummary);
      const wanted = expected.configSummary.replace(/\s+/g, " ").trim();
      if (actual !== wanted) {
        mismatches.push({ field: `service:${expected.name}:configSummary`, expected: wanted, actual });
      }
    }
  }

  if (expectation.support) {
    const row = rendered.supportRow;
    if (!row) {
      mismatches.push({ field: "support", expected: "present", actual: "missing" });
    } else {
      if (
        expectation.support.nameContains &&
        !(row.name ?? "").toLowerCase().includes(expectation.support.nameContains.toLowerCase())
      ) {
        mismatches.push({
          field: "support:name",
          expected: expectation.support.nameContains,
          actual: row.name ?? "missing",
        });
      }
      if (expectation.support.monthly !== undefined) {
        mismatches.push(
          ...compareMoney("support:monthly", expectation.support.monthly, moneyValue(row.monthly))
        );
      }
    }
  }

  for (const expected of expectation.groupRows ?? []) {
    const row = rendered.services.find((candidate) => (candidate.name ?? "").trim() === expected.name);
    if (!row) {
      mismatches.push({ field: `groupRow:${expected.name}`, expected: "present", actual: "missing" });
      continue;
    }
    if (expected.monthly !== undefined) {
      mismatches.push(
        ...compareMoney(`groupRow:${expected.name}:monthly`, expected.monthly, moneyValue(row.monthly))
      );
    }
    if (expected.upfront !== undefined) {
      mismatches.push(
        ...compareMoney(`groupRow:${expected.name}:upfront`, expected.upfront, moneyValue(row.upfront))
      );
    }
  }

  if (expectation.groups) {
    const names = rendered.groups.map((group) => group.name);
    for (const expected of expectation.groups) {
      if (!names.some((name) => name.includes(expected))) {
        mismatches.push({ field: `group:${expected}`, expected: "present", actual: names.join(" | ") });
      }
    }
  }

  return mismatches;
}

/**
 * The one-cent banner difference an editor recompute can honestly show, and the
 * evidence that explains it.
 *
 * The editor recompute aggregates the same numbers twice, at different rounding
 * points, so the two answers differ by a cent when a subtotal carries a sub-cent
 * part:
 *
 * - its banner adds one rounded number per price subtotal. The accumulator
 *   helper at `analysis/bundle.js` 873411-873600 rounds every Monthly subtotal
 *   with `Number(new Decimal(value).toFixed(2))` and adds that; the total is
 *   seeded at 9256023, accumulated at 9256088/9256110, and handed to the banner
 *   at 9268471, formatted once with `Intl.NumberFormat` (module 1, export `b`,
 *   6589-6640);
 * - its service rows, its own estimate total and this engine sum a service's
 *   subtotals at full precision and round once per service (`Ze` at 215825,
 *   `i.totalCost.monthly+=` at 217761).
 *
 * `prep-d-02` is the measured case: the subtotals sum to 923.117176, and
 * `awsIoTAnalytics` alone is 23.002412 + 0.634764, so the banner adds
 * 23.00 + 0.63 = 23.63 while the row and the estimate total round 23.637176
 * once to 23.64. Banner 923.11, rows and estimate total 923.12. The banner's own
 * React prop carries 923.1100000000001 - a sum of cent values, not the raw
 * 923.117176 - which is how the two paths can be told apart, and why a
 * truncation at display time is not what happens.
 *
 * So a banner one cent below the rows is not a tolerance: it is the rounding
 * point moving, and it can only happen when a subtotal has a sub-cent part,
 * because with exact-cent subtotals both aggregations are identical. That is
 * measurable, so this rule requires it to be measured rather than assumed: every
 * row must match to the cent, the app's own estimate total must equal the
 * expectation to the cent, and the page's annual must be the figure its own
 * banner derives (banner x 12 + upfront). Two cents, a row difference, a
 * differing estimate total, or a banner that its own annual does not follow all
 * stay failures.
 */
export interface BannerAllowance {
  field: "monthly";
  /** The total this engine computed and the page's estimate total agrees with. */
  expectedMonthly: number;
  /** The banner the editor recompute rendered, one cent away. */
  bannerMonthly: number;
  /** The app's own `totalCost.monthly`, read from its state. */
  stateTotalMonthly: number;
  /** The annual the page derived from its own banner. */
  bannerAnnual: number;
  expectedAnnual: number;
  reason: string;
}

/**
 * Diff the editor recompute, allowing the banner rounding point to differ by one
 * cent when the page proves that is what happened.
 */
export function diffOracleRecompute(
  rendered: RenderedEstimate,
  expectation: RenderedExpectation
): { mismatches: Mismatch[]; allowance?: BannerAllowance } {
  const allowance = bannerAllowance(rendered, expectation);
  if (!allowance) return { mismatches: diffRendered(rendered, expectation) };
  return { mismatches: diffRendered(rendered, withoutTotals(expectation)), allowance };
}

/** The expectation with the totals removed, so only rows and groups are diffed. */
function withoutTotals(expectation: RenderedExpectation): RenderedExpectation {
  const { monthly: _monthly, upfront: _upfront, annual: _annual, ...rows } = expectation;
  return rows;
}

function bannerAllowance(
  rendered: RenderedEstimate,
  expectation: RenderedExpectation
): BannerAllowance | undefined {
  const expectedMonthly = expectation.monthly;
  const expectedAnnual = expectation.annual;
  if (expectedMonthly === undefined || expectedAnnual === undefined) return undefined;
  if (rendered.monthlyValue === null || rendered.upfrontValue === null) return undefined;
  if (rendered.annualValue === null) return undefined;
  // Exactly one cent, in either direction. Two cents is a different estimate or
  // a different rule, not a rounding point.
  const monthlyDelta = Math.abs(rendered.monthlyValue - expectedMonthly);
  if (monthlyDelta <= 0.005 || monthlyDelta > 0.011) return undefined;
  // Support is added to the banner after the estimate total, so with a support
  // plan the two numbers are different quantities and a cent rule cannot apply.
  if (expectation.support) return undefined;
  // The upfront total must match exactly: only the monthly banner is derived by
  // the second aggregation described above.
  if (Math.abs(rendered.upfrontValue - (expectation.upfront ?? 0)) > 0.005) return undefined;
  // Every row must already agree, or the row is the finding.
  if (diffRendered(rendered, withoutTotals(expectation)).length > 0) return undefined;
  // The app's own estimate total must agree with the expectation: that is what
  // makes the banner the outlier rather than the answer.
  const stateTotal = rendered.stateTotalMonthly;
  if (stateTotal === undefined || stateTotal === null) return undefined;
  if (Math.abs(stateTotal - expectedMonthly) > 0.005) return undefined;
  // The page derives its annual from its own banner, so the annual must follow
  // the banner it printed, not the total this engine expected.
  const bannerAnnual =
    Math.round((rendered.monthlyValue * 12 + rendered.upfrontValue) * 100) / 100;
  if (Math.abs(bannerAnnual - rendered.annualValue) > 0.005) return undefined;
  return {
    field: "monthly",
    expectedMonthly,
    bannerMonthly: rendered.monthlyValue,
    stateTotalMonthly: stateTotal,
    bannerAnnual,
    expectedAnnual,
    reason:
      "the editor banner adds each price subtotal rounded to cents, the rows and the estimate total round each service once; one cent, all rows and the estimate total agree",
  };
}

function moneyValue(text: string | null): number | null {
  if (!text) return null;
  const match = /(-?[0-9][0-9,]*\.[0-9]{2})/.exec(text);
  const digits = match?.[1];
  if (!digits) return null;
  const value = Number(digits.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/**
 * Open an estimate page and save a screenshot of the rendered result.
 *
 * `agent-browser` resolves the output path against its daemon's working
 * directory, not the caller's, so a relative path fails (or lands somewhere
 * else) whenever the shared session was started from another checkout. The
 * path is resolved here, before it crosses that boundary.
 */
export function captureScreenshot(
  url: string,
  path: string,
  options: VerifyOptions = {}
): string {
  const target = resolve(path);
  openAndSettle(url, options);
  const shot = runBrowser(["screenshot", target], options);
  if (shot.status !== 0) throw new BrowserError(`screenshot ${url}`, shot.stderr || shot.stdout);
  return target;
}

/** Close the named browser session. Safe to call when nothing is running. */
export function closeBrowser(options: VerifyOptions = {}): void {
  runBrowser(["close"], options);
}
