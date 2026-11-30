import test from "node:test";
import assert from "node:assert/strict";
import {
  pricedConfiguration,
  pricedConfigurationHash,
  type Estimate,
  type EstimateGroup,
  type EstimateService,
} from "../src/contract.ts";
import { assertSameConfiguration } from "../src/commands/publish.ts";
import { navigationUrl } from "../src/verify.ts";

function service(
  code: string,
  monthly: number,
  overrides: Partial<EstimateService> = {}
): EstimateService {
  return {
    calculationComponents: { numberOfAPIRequests: { value: 1, unit: "perMonth" } },
    serviceCode: code,
    region: "us-east-2",
    estimateFor: `${code}_template`,
    version: "0.0.1",
    description: null,
    serviceCost: { monthly, upfront: 0 },
    serviceName: code,
    regionName: "US East (Ohio)",
    configSummary: "one request",
    ...overrides,
  };
}

function estimate(overrides: Partial<Estimate> = {}): Estimate {
  return {
    name: "axi-e2e fixture",
    services: { "key-a": service("amazonS3Standard", 2.3) },
    groups: {},
    groupSubtotal: { monthly: 2.3 },
    totalCost: { monthly: 2.3, upfront: 0 },
    support: {},
    metaData: {
      locale: "en_US",
      currency: "USD",
      createdOn: "2026-11-30T07:36:52.194Z",
      source: "calculator-platform",
    },
    ...overrides,
  };
}

function hash(value: unknown): string {
  return JSON.stringify(pricedConfiguration(value as Estimate));
}

test("the priced shape ignores the parts a save rewrites", () => {
  const local = estimate();
  const stored: Estimate = {
    ...estimate(),
    // The save assigns its own keys and adds its own identity.
    services: { "server-side-uuid": service("amazonS3Standard", 2.3) },
    metaData: {
      locale: "en_US",
      currency: "USD",
      createdOn: "2026-11-30T07:43:00.183Z",
      source: "calculator-platform",
      estimateId: "e85e514c985665a8c7ebd3eaa17342a6869a134a",
    },
  };
  assert.equal(hash(local), hash(stored));
});

test("the priced shape is independent of record and key order", () => {
  const reversed: Estimate = {
    ...estimate(),
    services: {
      "key-b": service("amazonS3Standard", 5),
      "key-a": service("ab", 1),
    },
  };
  const sorted: Estimate = {
    ...estimate(),
    services: {
      "key-z": service("ab", 1),
      "key-y": service("amazonS3Standard", 5),
    },
  };
  assert.equal(hash(estimate()), hash(estimate()));
  assert.equal(hash(reversed), hash(sorted));
});

test("the priced shape does not depend on the order live stores components in", () => {
  // The save writes `calculationComponents` as an object; its key order is not
  // part of the configuration, and a comparison that depended on it would refuse
  // a link for a reason that cannot change a bill.
  const local: Estimate = {
    ...estimate(),
    services: {
      "key-a": service("amazonS3Standard", 2.3, {
        calculationComponents: {
          aFirst: { value: 1 },
          zSecond: { value: "x", unit: "gb|month" },
        },
      }),
    },
  };
  const stored: Estimate = {
    ...estimate(),
    services: {
      "key-a": service("amazonS3Standard", 2.3, {
        calculationComponents: {
          zSecond: { value: "x", unit: "gb|month" },
          aFirst: { value: 1 },
        },
      }),
    },
  };
  assert.equal(hash(local), hash(stored));
});

test("the priced shape is the same when only the display text changes", () => {
  // The defect this closes: 24 ledger rows stopped being re-readable because a
  // fixture was renamed, and 4 more because a service label said "&" where live
  // stores "&amp;" or carried a stray space. Text cannot move a bill.
  const baseline = hash(estimate());
  assert.equal(hash(estimate({ name: "axi-e2e other fixture" })), baseline);
  assert.equal(
    hash(
      estimate({
        services: {
          "key-a": service("amazonS3Standard", 2.3, {
            serviceName: "Amazon Simple Storage Service",
            regionName: "US East (Ohio) ",
            configSummary: "one request, relabelled",
            description: "a note",
          }),
        },
      })
    ),
    baseline
  );
});

test("a different price makes the priced shape differ", () => {
  const baseline = hash(estimate());
  const otherCost = hash(
    estimate({
      services: { "key-a": service("amazonS3Standard", 2.31) },
      totalCost: { monthly: 2.31, upfront: 0 },
      groupSubtotal: { monthly: 2.31 },
    })
  );
  assert.notEqual(baseline, otherCost);
});

test("a different quantity makes the priced shape differ", () => {
  const baseline = hash(estimate());
  const otherQuantity = hash(
    estimate({
      services: {
        "key-a": service("amazonS3Standard", 2.3, {
          calculationComponents: { numberOfAPIRequests: { value: 2, unit: "perMonth" } },
        }),
      },
    })
  );
  assert.notEqual(baseline, otherQuantity);
  // A quantity change that happens to price the same still differs: the
  // configuration is what the link holds, not only its total.
  const freeTierDouble = hash(
    estimate({
      services: {
        "key-a": service("amazonS3Standard", 0, {
          calculationComponents: { numberOfAPIRequests: { value: 2, unit: "perMonth" } },
        }),
      },
    })
  );
  const freeTierSingle = hash(
    estimate({
      services: {
        "key-a": service("amazonS3Standard", 0, {
          calculationComponents: { numberOfAPIRequests: { value: 1, unit: "perMonth" } },
        }),
      },
    })
  );
  assert.notEqual(freeTierDouble, freeTierSingle);
});

test("a different region, template or currency makes the priced shape differ", () => {
  const baseline = hash(estimate());
  for (const overrides of [
    { services: { "key-a": service("amazonS3Standard", 2.3, { region: "us-east-1" }) } },
    {
      services: {
        "key-a": service("amazonS3Standard", 2.3, { estimateFor: "another_template" }),
      },
    },
    { metaData: { locale: "en_US", currency: "EUR" } },
  ] satisfies Array<Partial<Estimate>>) {
    assert.notEqual(hash(estimate(overrides)), baseline);
  }
});

test("groups are compared by content, not by their save-assigned key or name", () => {
  const group = (key: string, name: string): EstimateGroup => ({
    name,
    services: { [key]: service("amazonS3Standard", 2.3) },
    groups: {},
    groupSubtotal: { monthly: 2.3 },
    totalCost: { monthly: 2.3, upfront: 0 },
  });
  const local = estimate({ groups: { "local-key": group("service-a", "Group A") } });
  const stored = estimate({ groups: { "server-key": group("service-b", "Data") } });
  assert.equal(hash(local), hash(stored));
  const otherContent = estimate({
    groups: { "server-key": { ...group("service-b", "Data"), groupSubtotal: { monthly: 2.4 } } },
  });
  assert.notEqual(hash(local), hash(otherContent));
});

test("the reuse guard refuses a changed price, a changed quantity, and neither a rename nor a relabel", () => {
  const url = "https://calculator.aws/#/estimate?id=e85e514c985665a8c7ebd3eaa17342a6869a134a";
  const local = estimate();
  const stored = (overrides: Partial<Estimate>): Estimate => ({
    ...estimate(),
    services: { "live-key": service("amazonS3Standard", 2.3) },
    ...overrides,
  });

  // The link holds exactly this configuration: reuse is allowed.
  assert.doesNotThrow(() => assertSameConfiguration("key", local, stored({})));

  // A rename or a relabel is not a different configuration.
  assert.doesNotThrow(() =>
    assertSameConfiguration(
      "key",
      local,
      stored({
        name: "renamed after minting",
        services: {
          "live-key": service("amazonS3Standard", 2.3, {
            serviceName: "Amazon S3",
            configSummary: "100 GB per month",
          }),
        },
      })
    )
  );

  // A changed price is.
  assert.throws(
    () =>
      assertSameConfiguration(
        "key",
        local,
        stored({ services: { "live-key": service("amazonS3Standard", 4.6) } })
      ),
    /refusing link key: its priced configuration is \w+ but this spec builds \w+/
  );

  // A changed quantity is, even at the same price.
  assert.throws(
    () =>
      assertSameConfiguration(
        "key",
        local,
        stored({
          services: {
            "live-key": service("amazonS3Standard", 2.3, {
              calculationComponents: { numberOfAPIRequests: { value: 7, unit: "perMonth" } },
            }),
          },
        })
      ),
    /refusing link key/
  );
  assert.match(url, /#\/estimate\?id=/);
});

test("the receipt hash is the priced configuration, not the saved payload", () => {
  const local = estimate();
  const renamed = estimate({ name: "renamed" });
  assert.equal(pricedConfigurationHash(local), pricedConfigurationHash(renamed));
  assert.match(pricedConfigurationHash(local), /^[0-9a-f]{16}$/);
});

test("an estimate URL is opened as given, with no query in front of the fragment", () => {
  const url = "https://calculator.aws/#/estimate?id=e85e514c985665a8c7ebd3eaa17342a6869a134a";
  assert.equal(navigationUrl(url), url);
  // A cache-busting query before the fragment is renormalized into the fragment
  // by the calculator, which is a navigation that kills the in-flight read and
  // drops the estimate id. The tool must never reintroduce one.
  assert.doesNotMatch(navigationUrl(url), /\?axi=/);
});
