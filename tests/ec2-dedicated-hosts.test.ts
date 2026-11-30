import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fixture, resolverFor, regionMaps } from "./helpers.ts";
import type { ServiceDefinition, Template } from "../src/data/definitions.ts";
import type { Ec2Prefetch } from "../src/engine/ec2-loader.ts";
import { prepareEc2Price } from "../src/engine/ec2-loader.ts";
import { evaluateTemplate } from "../src/engine/template.ts";

/**
 * The dedicated-host surface live actually serves is `ec2Enhancement` with
 * `tenancy=host` (`receipts/probes/w46-amazon-ec2-dedicated-hosts-live-writes.json`).
 * The engine used to refuse it outright; these tests pin the pricing that
 * replaces the refusal and the models that must keep refusing.
 *
 * The fixture carries the live definition card and the `dedicatedhost-calc`
 * PLC_2.0 records live serves for US East (Ohio), so the loader runs offline
 * against live's own data.
 */
interface RecordedPriceFile {
  url: string;
  body: unknown;
}

interface HostFixture {
  region: string;
  regionCode: string;
  definition: ServiceDefinition;
  priceFiles: RecordedPriceFile[];
  liveFigures: {
    onDemandC5TwoHosts: { monthly: number; upfront: number };
    computeSavingsA1: { monthly: number; upfront: number };
  };
}

const hostFixture = fixture<HostFixture>("ec2-dedicated-hosts.json");
const template = hostFixture.definition.templates![0] as Template;

/** Serve the recorded price files from a private cache, never the network. */
async function cacheRecordedPrices(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "axi-ec2-host-"));
  process.env["AWSCALC_CACHE_DIR"] = root;
  for (const file of hostFixture.priceFiles) {
    const hash = createHash("sha256").update(file.url).digest("hex");
    const path = join(root, "http", hash.slice(0, 2), `${hash}.json`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      JSON.stringify({
        url: file.url,
        fetchedAt: new Date().toISOString(),
        body: JSON.stringify(file.body),
      }),
      "utf8"
    );
  }
}

/** The overrides the live form saves for the recorded dedicated-host rows. */
function hostOverrides(options: {
  family: string;
  instances: number;
  strategy: Record<string, unknown>;
  storage?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    tenancy: "host",
    instanceType: options.family,
    workload: { value: { workloadType: "consistent", data: String(options.instances) } },
    pricingStrategy: { value: options.strategy },
    ...(options.storage ?? {}),
  };
}

async function prefetch(
  overrides: Record<string, unknown>
): Promise<Ec2Prefetch | undefined> {
  return prepareEc2Price({
    definition: hostFixture.definition,
    template,
    overrides,
    regionCode: hostFixture.regionCode,
    regionName: hostFixture.region,
    cache: { offline: true },
  });
}

test("ec2Enhancement prices dedicated-host tenancy from dedicatedhost-calc", async () => {
  await cacheRecordedPrices();
  const ec2 = await prefetch(
    hostOverrides({
      family: "c5",
      instances: 2,
      strategy: { selectedOption: "on-demand", term: "1 year", utilizationUnit: "Hours/Week" },
    })
  );
  assert.ok(ec2, "the host template has an ec2PriceFetcher");
  assert.equal(ec2.data.requested.tenancy, "Host");
  const host = ec2.data.instances.get("c5");
  assert.ok(host, "the c5 host family is priced");
  assert.equal(host.onDemandRate, 3.366);
  assert.equal(host.attributes["aws:ec2:physicalCores"], "36");
});

test("two c5 hosts on demand price the host half of live's 5,402.20 row", async () => {
  await cacheRecordedPrices();
  const ec2 = await prefetch(
    hostOverrides({
      family: "c5",
      instances: 2,
      strategy: { selectedOption: "on-demand", term: "1 year", utilizationUnit: "Hours/Week" },
    })
  );
  assert.ok(ec2);
  const evaluated = evaluateTemplate({
    definition: hostFixture.definition,
    template,
    regionCode: hostFixture.regionCode,
    regionName: hostFixture.region,
    prices: resolverFor({}),
    overrides: hostOverrides({
      family: "c5",
      instances: 2,
      strategy: { selectedOption: "on-demand", term: "1 year", utilizationUnit: "Hours/Week" },
    }),
    ...regionMaps(),
    columnForms: new Map(),
    ec2,
  });
  // Live: 5,402.20 = 2 x 3.366 x 730 host cost (4,914.36) plus 487.84 of the
  // EBS dedicated-host card, which this template does not carry.
  const hostMonthly = hostFixture.liveFigures.onDemandC5TwoHosts.monthly - 487.84;
  assert.equal(Math.round((evaluated.serviceCost.monthly ?? 0) * 100) / 100, hostMonthly);
  assert.equal(evaluated.values.get("advancedEstimate_generated_29"), 4914.36);
});

test("a reserved host prices the dedicatedhost-calc hourly and upfront records", async () => {
  await cacheRecordedPrices();
  const ec2 = await prefetch(
    hostOverrides({
      family: "a1",
      instances: 1,
      strategy: { selectedOption: "standard", term: "3 Year", upfrontPayment: "Partial" },
    })
  );
  assert.ok(ec2);
  const evaluated = evaluateTemplate({
    definition: hostFixture.definition,
    template,
    regionCode: hostFixture.regionCode,
    regionName: hostFixture.region,
    prices: resolverFor({}),
    overrides: hostOverrides({
      family: "a1",
      instances: 1,
      strategy: { selectedOption: "standard", term: "3 Year", upfrontPayment: "Partial" },
    }),
    ...regionMaps(),
    columnForms: new Map(),
    ec2,
  });
  // a1 3yr Partial Upfront: 0.09/hour and a 2,359 upfront record.
  assert.equal(Math.round((evaluated.serviceCost.monthly ?? 0) * 100) / 100, 65.7);
  assert.equal(Math.round((evaluated.serviceCost.upfront ?? 0) * 100) / 100, 2359);
});

test("a savings plan on a host family refuses with a named reason", async () => {
  await cacheRecordedPrices();
  await assert.rejects(
    prefetch(
      hostOverrides({
        family: "a1",
        instances: 1,
        strategy: {
          selectedOption: "compute-savings",
          term: "3 Year",
          upfrontPayment: "Partial",
          model: "computeSavings",
        },
      })
    ),
    /dedicatedhost-calc[\s\S]*savings plan/i
  );
});

test("a host family dedicatedhost-calc does not price refuses instead of pricing zero", async () => {
  await cacheRecordedPrices();
  await assert.rejects(
    prefetch(
      hostOverrides({
        family: "m9g",
        instances: 1,
        strategy: { selectedOption: "on-demand", term: "1 year", utilizationUnit: "Hours/Week" },
      })
    ),
    /dedicatedhost-calc has no host shape for family "m9g"/
  );
});

test("an unreachable price file refuses instead of pricing the host at zero", async () => {
  // A cache with no recorded host files and no network: the loader must throw.
  process.env["AWSCALC_CACHE_DIR"] = await mkdtemp(join(tmpdir(), "axi-ec2-host-empty-"));
  await assert.rejects(
    prefetch(
      hostOverrides({
        family: "c5",
        instances: 1,
        strategy: { selectedOption: "on-demand", term: "1 year", utilizationUnit: "Hours/Week" },
      })
    )
  );
});
