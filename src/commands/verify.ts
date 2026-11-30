import { AxiError } from "axi-sdk-js";
import type { ParsedArgs } from "../cli/args.ts";
import { stringFlag } from "../cli/args.ts";
import { buildFromSpec } from "./cost.ts";
import { readSpec, requirePositional } from "./shared.ts";
import { diffRendered, readRenderedEstimate, type Mismatch, type RenderedEstimate } from "../verify.ts";
import { expectationFrom, publishOutput, receiptForExistingLink } from "./publish.ts";
import { retrieveEstimate } from "../publish.ts";
import { savedKeyFromUrl } from "../endpoints.ts";

export const verifyFlags = {
  "--expect": { type: "string" as const, description: "estimate file to compare against" },
  "--receipt": {
    type: "string" as const,
    description:
      "write a full receipt for this already-published link (needs --expect and --oracle-editor)",
  },
  "--oracle-editor": {
    type: "boolean" as const,
    description: "recompute the link in the live editor and diff it, as publish does",
  },
  "--screenshot": { type: "string" as const, description: "save a PNG of the rendered page" },
  "--name": {
    type: "string" as const,
    description: "the estimate name --expect's spec was published under, when it differs",
  },
  "--session": { type: "string" as const, description: "agent-browser session name" },
  "--refresh": { type: "boolean" as const, description: "ignore the cached data plane" },
  "--offline": { type: "boolean" as const, description: "never touch the network" },
};

export const verifyHelp = `aws-calc-axi verify - re-read a public estimate page and assert it

Usage:
  aws-calc-axi verify <url> [--expect estimate.yaml]

Flags:
  --expect <path>  compute the estimate natively and diff it against the page
  --receipt <path> write a receipt for this link instead of only a report; the
                   link must hold the payload --expect builds, and the receipt
                   is only a pass when the render and the oracle both agree
  --oracle-editor  click Update estimate and diff the live recomputation
  --screenshot <path> save a PNG of the rendered page
  --session <name> agent-browser session (default aws-calc-axi-e2e)
  --refresh        ignore the cached data plane
  --offline        never touch the network

Examples:
  aws-calc-axi verify "https://calculator.aws/#/estimate?id=<key>"
  aws-calc-axi verify "https://calculator.aws/#/estimate?id=<key>" --expect estimate.yaml
  aws-calc-axi verify "<url>" --expect estimate.yaml --oracle-editor --receipt receipts/x.json
`;

export interface VerifyReport {
  rendered: RenderedEstimate;
  stored: {
    name: string;
    savedKey: string;
    totalCost: { monthly: number; upfront: number };
    services: Array<{ serviceCode: string; monthly: number; upfront: number }>;
  } | null;
  mismatches: Mismatch[];
  verdict: "pass" | "fail";
}

export async function verifyUrl(
  url: string,
  options: { expectPath?: string | undefined; session?: string | undefined; flags: ParsedArgs["flags"] }
): Promise<VerifyReport> {
  const savedKey = savedKeyFromUrl(url);
  const rendered = readRenderedEstimate(url, {
    ...(options.session ? { session: options.session } : {}),
    expectedEstimateId: savedKey,
  });

  let stored: VerifyReport["stored"] = null;
  if (savedKey) {
    const estimate = await retrieveEstimate(savedKey);
    stored = {
      name: estimate.name,
      savedKey,
      totalCost: estimate.totalCost,
      services: Object.values(estimate.services).flatMap((service) => [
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
      ]),
    };
  }

  let mismatches: Mismatch[] = [];
  if (options.expectPath) {
    const spec = await readSpec(options.expectPath);
    const result = await buildFromSpec(spec, options.flags);
    // The save can rewrite the estimate name (it lowercases it), so the title to
    // expect is the one the link holds, exactly as `publish` does it. Comparing
    // against the local spelling failed every estimate whose name has capitals.
    const expectation = expectationFrom(result, {
      ...spec,
      ...(stored?.name ? { name: stored.name } : {}),
    });
    mismatches = diffRendered(rendered, expectation);
  }

  return {
    rendered,
    stored,
    mismatches,
    verdict: mismatches.length === 0 ? "pass" : "fail",
  };
}

export async function verifyCommand(args: ParsedArgs): Promise<Record<string, unknown>> {
  if (args.help) return { help: verifyHelp };
  const url = requirePositional(args, "verify", "a public estimate URL");
  const receiptPath = stringFlag(args.flags, "receipt");
  if (receiptPath) return receiptForLink(url, args, receiptPath);
  const report = await verifyUrl(url, {
    expectPath: stringFlag(args.flags, "expect"),
    session: stringFlag(args.flags, "session"),
    flags: args.flags,
  });
  if (report.verdict !== "pass") process.exitCode = 1;
  return {
    page: {
      url: report.rendered.url,
      title: report.rendered.title,
      monthly: report.rendered.monthly,
      upfront: report.rendered.upfront,
      annual: report.rendered.annual,
      services: report.rendered.services.length,
      groups: report.rendered.groups.length,
      support: report.rendered.supportRow?.name ?? "none",
      banner: report.rendered.banner,
    },
    stored: report.stored,
    ...(report.mismatches.length > 0 ? { mismatches: report.mismatches } : {}),
    verdict: report.verdict,
  };
}

/**
 * `verify --receipt`: turn a link that is already published into the receipt a
 * fresh post would have written, without posting anything.
 *
 * The two refusals are the point. Without `--expect` there is no native figure,
 * so nothing to prove. Without `--oracle-editor` the receipt could pass on the
 * render alone, which is not the ledger's rule. And the link itself must hold
 * the payload the spec builds; `receiptForExistingLink` refuses otherwise.
 */
async function receiptForLink(
  url: string,
  args: ParsedArgs,
  receiptPath: string
): Promise<Record<string, unknown>> {
  const expectPath = stringFlag(args.flags, "expect");
  if (!expectPath) {
    throw new AxiError(
      "verify --receipt needs --expect <estimate.yaml>",
      "VALIDATION_ERROR",
      ["A receipt records the native figure a spec builds, so the spec must be named"]
    );
  }
  if (args.flags["oracle-editor"] !== true) {
    throw new AxiError(
      "verify --receipt needs --oracle-editor",
      "VALIDATION_ERROR",
      [
        "A receipt is only a pass when the render and the live recomputation agree",
        "Add --oracle-editor to click Update estimate and diff that recomputation",
      ]
    );
  }
  const { receipt } = await receiptForExistingLink({
    url,
    specPath: expectPath,
    name: stringFlag(args.flags, "name"),
    receiptPath,
    screenshotPath: stringFlag(args.flags, "screenshot"),
    session: stringFlag(args.flags, "session"),
    oracleEditor: true,
    flags: args.flags,
  });
  if (receipt.verdict !== "pass" || receipt.oracle?.verdict === "fail") process.exitCode = 1;
  return publishOutput(receipt);
}
