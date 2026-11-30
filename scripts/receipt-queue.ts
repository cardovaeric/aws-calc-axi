/**
 * Prioritised receipt queue.
 *
 * The tracker (`analysis/COVERAGE_TABLE.md`) says what the engine covers; this
 * queue says what to prove next. It lists every clean row with no evidence at
 * all, ordered so a receipts worker can work straight down it, and it lists the
 * rows whose only evidence is a stored simulation separately, because those
 * need a per-service editor recompute instead of a new stored render. Rows whose
 * `next_action` says "no live page" are left out: the calculator no longer lets
 * anyone configure them, so a fixture cannot prove them and the research probe
 * is the ceiling (`analysis/FINDINGS.md` section 25).
 *
 * `npm run coverage` writes `analysis/RECEIPT_QUEUE.md` in the same pass that
 * builds the matrix, so the queue cannot drift from the tracker. Running this
 * script on its own rebuilds the queue from the committed
 * `analysis/coverage-matrix.csv`, which needs no network and no definitions
 * cache.
 *
 * Usage:
 *   node --experimental-strip-types scripts/receipt-queue.ts
 *
 * Ordering rule (the reason the file is useful): priority first, then services
 * before selectors (a selector can only be proven through its children), then
 * fewest components first (a receipt is one row of evidence whatever its size,
 * so take the cheapest first), then the service code so the order is total and
 * the file regenerates byte for byte.
 *
 * No timestamp is written: regenerating with nothing changed leaves no diff.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** The tracker columns the queue needs. Extra columns are ignored. */
export interface QueueRow {
  priority: string;
  plan_phase: string;
  service_code: string;
  service_name: string;
  kind: string;
  components_total: string | number;
  components_supported?: string | number;
  surface_pct?: string;
  static_class: string;
  ledger_receipt: string;
  /**
   * Whether the current build still produces what the ledger receipt proved
   * (`yes`, `stale`, `unchecked`). Absent on a matrix built before the column
   * existed, which is not the same as `yes`.
   */
  reverify?: string;
  conformance_receipt: string;
  simulation_receipt: string;
  selector_proved?: string;
  selector_own_ledger?: string;
  next_action: string;
}

export interface QueueOptions {
  /** The matrix the queue was built from, for the header. */
  source?: string;
}

const PRIORITY_ORDER = ["P0", "P1", "P2", "P3"];
const KIND_ORDER = ["service", "selector"];

function rank(order: readonly string[], value: string): number {
  const index = order.indexOf(value);
  return index < 0 ? order.length : index;
}

function components(row: QueueRow): number {
  const value = Number(row.components_total);
  return Number.isFinite(value) ? value : 0;
}

/** A clean row is one whose static class says the engine covers its surface. */
export function isClean(row: QueueRow): boolean {
  return row.static_class === "clean";
}

/**
 * A row the calculator will not let anyone configure.
 *
 * `coverage.ts` writes "no live page" into `next_action` for a row whose
 * `#/addService/<code>` route is gone: a stale `isActive=false` catalog entry
 * (a duplicate live replaced, a definition still named "Test", an empty price
 * file), or a service whose `calculatorNotification` redirects to another form.
 * No fixture can turn one into a configured service, so the research probe is
 * their ceiling and they are not receipts work
 * (`analysis/FINDINGS.md` section 25).
 */
export function noLivePage(row: QueueRow): boolean {
  // Case-insensitive on purpose: two wordings exist ("Keep the native fixture; no live page
  // (isActive=false: ...)" for a stale entry and "No live page; research probe is the ceiling: ..."
  // for the ec2Down rows), and the marker must not depend on which one a row uses.
  return row.next_action.toLowerCase().includes("no live page");
}

/** A row is proved when it holds any evidence: ledger, conformance, or simulation. */
export function isProved(row: QueueRow): boolean {
  return (
    row.ledger_receipt === "yes" ||
    row.conformance_receipt === "yes" ||
    row.simulation_receipt === "yes"
  );
}

/** Clean rows with no proof at all: the queue, minus the rows with no live page. */
export function unprovedRows(rows: readonly QueueRow[]): QueueRow[] {
  return rows.filter((row) => isClean(row) && !isProved(row) && !noLivePage(row));
}

/**
 * Proved rows that can no longer be re-read.
 *
 * A `pass` whose payload the engine no longer builds is still proved - the page
 * was opened and matched at the time - but nothing can check it again, and a
 * work list that stayed silent about it would keep sending readers to evidence
 * that cannot be re-opened. The fix is a re-read of the recorded link, not a new
 * link: a fresh post would prove the same figures again and spend a link to do
 * it.
 */
export function staleProofRows(rows: readonly QueueRow[]): QueueRow[] {
  return rows.filter((row) => row.ledger_receipt === "yes" && row.reverify === "stale");
}

/** Clean rows whose only proof is a stored simulation. */
export function simulationOnlyRows(rows: readonly QueueRow[]): QueueRow[] {
  return rows.filter(
    (row) =>
      isClean(row) &&
      row.simulation_receipt === "yes" &&
      row.ledger_receipt === "no" &&
      row.conformance_receipt === "no"
  );
}

/** Priority, then services before selectors, then fewest components, then code. */
export function orderQueue(rows: readonly QueueRow[]): QueueRow[] {
  return [...rows].sort(
    (a, b) =>
      rank(PRIORITY_ORDER, a.priority) - rank(PRIORITY_ORDER, b.priority) ||
      rank(KIND_ORDER, a.kind) - rank(KIND_ORDER, b.kind) ||
      components(a) - components(b) ||
      a.service_code.localeCompare(b.service_code)
  );
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim() || "-";
}

function countBy(rows: readonly QueueRow[], key: (row: QueueRow) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
  return counts;
}

function priorityTable(rows: readonly QueueRow[]): string {
  const counts = countBy(rows, (row) => row.priority);
  const lines = ["| Priority | Queued |", "| --- | ---: |"];
  for (const priority of [...PRIORITY_ORDER, ...counts.keys()].filter(
    (value, index, all) => all.indexOf(value) === index
  )) {
    lines.push(`| ${priority} | ${counts.get(priority) ?? 0} |`);
  }
  lines.push(`| all | ${rows.length} |`);
  return lines.join("\n");
}

export function renderReceiptQueue(
  rows: readonly QueueRow[],
  options: QueueOptions = {}
): string {
  const source = options.source ?? "analysis/coverage-matrix.csv";
  const queue = orderQueue(unprovedRows(rows));
  const simulations = orderQueue(simulationOnlyRows(rows));
  const stale = orderQueue(staleProofRows(rows));
  const lines: string[] = [];

  lines.push("# Receipt queue");
  lines.push("");
  lines.push("Clean tracker rows with no proof, in the order to work down them.");
  lines.push("");
  lines.push(`Generated from \`${source}\` by \`scripts/receipt-queue.ts\`.`);
  lines.push(
    "`npm run coverage` rewrites it in the same pass that builds the matrix;"
  );
  lines.push("`npm run receipt-queue` rebuilds it from the committed matrix alone.");
  lines.push(
    "There is no timestamp on purpose: regenerating when nothing changed leaves no diff."
  );
  lines.push("");
  lines.push("## What is queued");
  lines.push("");
  lines.push(
    `- **${queue.length}** clean rows have no proof at all. They are the queue below.`
  );
  lines.push(
    `- **${simulations.length}** clean rows have a stored simulation as their only proof.`
  );
  lines.push(
    "  They are listed separately under \"Phase 1 - promote simulation\": the fix is a"
  );
  lines.push(
    "  per-service editor recompute, not another stored render of the same batch."
  );
  lines.push(
    "- Rows whose `next_action` says **no live page** are not queued: the calculator's"
  );
  lines.push(
    "  `#/addService` route no longer renders them (a stale `isActive=false` catalog"
  );
  lines.push(
    "  entry, or a service that redirects to another form), so the research probe is"
  );
  lines.push("  their ceiling. See `analysis/FINDINGS.md` section 25.");
  if (stale.length > 0) {
    lines.push(
      `- **${stale.length}** proved rows can no longer be re-read (\`reverify=stale\`).`
    );
    lines.push(
      "  They are listed under \"Stale proofs\": the receipt is still evidence that the"
    );
    lines.push(
      "  page matched when it was minted, but the build no longer produces that payload,"
    );
    lines.push(
      "  so re-read the recorded link. Do not post a new one: it would prove the same"
    );
    lines.push("  figures again and spend a link doing it.");
  }
  lines.push(
    "- Everything else is either not statically clean (an engine or tracker task, not"
  );
  lines.push("  a receipts task) or already proven by a ledger receipt.");
  lines.push("");
  lines.push(priorityTable(queue));
  lines.push("");
  lines.push("## Ordering");
  lines.push("");
  lines.push("1. **Priority** - `P0` before `P1` before `P2` before `P3`.");
  lines.push(
    "2. **Services before selectors** - a selector can only be proven through its"
  );
  lines.push("   children, so proving the child first is the only order that works.");
  lines.push(
    "3. **Fewest components first** - a receipt is one row of ledger evidence whatever"
  );
  lines.push("   its size, so the cheapest rows land first.");
  lines.push(
    "4. **Service code** - makes the order total, so the file regenerates byte for byte."
  );
  lines.push("");
  lines.push("## Queue");
  lines.push("");
  lines.push(
    "| # | Priority | Service | Kind | Components | Selector proved | Next action |"
  );
  lines.push("| ---: | --- | --- | --- | ---: | --- | --- |");
  for (const [index, row] of queue.entries()) {
    lines.push(
      `| ${index + 1} | ${cell(row.priority)} | ${cell(row.service_code)} | ${cell(row.kind)} | ${components(row)} | ${cell(row.selector_proved ?? "")} | ${cell(row.next_action)} |`
    );
  }
  lines.push("");
  lines.push("## Phase 1 - promote simulation");
  lines.push("");
  lines.push(
    `${simulations.length} clean rows are proven only by \`receipts/sim-top-services.json\`:`
  );
  lines.push(
    "one batch estimate, not a rendered and recomputed row per service. Each needs its"
  );
  lines.push(
    "own fixture and an editor recompute (`--oracle-editor`) before it can hold a ledger"
  );
  lines.push("receipt. Ordering is the same rule, so the batch is worked top down.");
  lines.push("");
  lines.push("| # | Priority | Service | Kind | Components | Next action |");
  lines.push("| ---: | --- | --- | --- | ---: | --- |");
  for (const [index, row] of simulations.entries()) {
    lines.push(
      `| ${index + 1} | ${cell(row.priority)} | ${cell(row.service_code)} | ${cell(row.kind)} | ${components(row)} | ${cell(row.next_action)} |`
    );
  }
  lines.push("");
  if (stale.length > 0) {
    lines.push("## Stale proofs - re-read, do not re-mint");
    lines.push("");
    lines.push(
      `${stale.length} rows hold a passing ledger receipt whose payload the current build`
    );
    lines.push(
      "no longer produces. Each is a `reverify=stale` row in the tracker: the page was"
    );
    lines.push(
      "opened and matched when it was minted, and that is still true, but nothing can"
    );
    lines.push(
      "check it again until the recorded link is re-read. `verify <url> --expect"
    );
    lines.push(
      "<spec> --receipt <path>` spends no new link and rewrites the receipt with the"
    );
    lines.push(
      "priced hash the tracker compares. A fresh publish would prove the same figures"
    );
    lines.push("again, so it is not the work.");
    lines.push("");
    lines.push("| # | Priority | Service | Kind | Components | Next action |");
    lines.push("| ---: | --- | --- | --- | ---: | --- |");
    for (const [index, row] of stale.entries()) {
      lines.push(
        `| ${index + 1} | ${cell(row.priority)} | ${cell(row.service_code)} | ${cell(row.kind)} | ${components(row)} | ${cell(row.next_action)} |`
      );
    }
    lines.push("");
  }
  lines.push("## Rebuild");
  lines.push("");
  lines.push("```sh");
  lines.push("npm run coverage -- --evaluate --offline");
  lines.push("npm run receipt-queue");
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}

/** Minimal CSV reader: the matrix quotes fields that contain commas or pipes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  return rows;
}

/** Turn the matrix CSV into rows the queue understands. */
export function rowsFromCsv(text: string): QueueRow[] {
  const table = parseCsv(text).filter((line) => line.some((value) => value !== ""));
  const header = table[0] ?? [];
  return table.slice(1).map((line) => {
    const record: Record<string, string> = {};
    for (const [index, column] of header.entries()) record[column] = line[index] ?? "";
    return record as unknown as QueueRow;
  });
}

const MATRIX = "analysis/coverage-matrix.csv";
const QUEUE = "analysis/RECEIPT_QUEUE.md";

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const rows = rowsFromCsv(await readFile(MATRIX, "utf8"));
  await writeFile(QUEUE, renderReceiptQueue(rows, { source: MATRIX }), "utf8");
  const queue = unprovedRows(rows);
  const simulations = simulationOnlyRows(rows);
  const stale = staleProofRows(rows);
  process.stdout.write(
    `wrote ${QUEUE}: ${queue.length} clean rows without proof, ${simulations.length} simulation-only rows, ${stale.length} stale proofs to re-read\n`
  );
}
