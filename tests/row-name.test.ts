import test from "node:test";
import assert from "node:assert/strict";
import { serviceRowName } from "../src/engine/service.ts";
import type { Catalog, CatalogEntry } from "../src/data/catalog.ts";
import type { ServiceDefinition } from "../src/data/definitions.ts";

function definition(serviceName: string): ServiceDefinition {
  return {
    version: "0",
    serviceName,
    serviceCode: "testService",
    templates: [{ id: "template_0" }],
  } as unknown as ServiceDefinition;
}

function catalog(isActive: string): Catalog {
  const entry: CatalogEntry = {
    name: "Amazon Chime",
    serviceCode: "testService",
    type: "AWSService",
    isActive,
  };
  return { awsServices: [entry] };
}

test("a service whose catalog entry is inactive is named by its template code", () => {
  // amazonChime and eC2Next are `isActive: "false"`. Live's definition loader
  // only registers active catalog entries (`sI`, analysis/bundle.js 9289000), so
  // those saved services are rehydrated from a stub with no serviceName and the
  // row falls back to `estimateFor`, the template id (`Ae`, bundle 2975600).
  // The old catalog-name rule expected "Amazon Chime" and diffed a row live
  // calls `amazonChimeClassesGroup`.
  assert.equal(
    serviceRowName(definition("Amazon Chime"), "amazonChimeClassesGroup", catalog("false"), "testService"),
    "amazonChimeClassesGroup"
  );
});

test("a template title does not name a row", () => {
  // eC2Next's templates are titled "Quick estimate" and "Advanced estimate",
  // yet live renders `quickEstimate` and `advanceEstimate`: the fallback is the
  // template id, never the template title.
  assert.equal(
    serviceRowName(definition("Amazon EC2"), "advanceEstimate", catalog("false"), "testService"),
    "advanceEstimate"
  );
});

test("a registered service uses its definition name, not the catalog name", () => {
  // Live rebuilds `serviceName` from the definition it loaded
  // (`R.serviceName || estimateFor`), so a labelled definition keeps its name
  // even when the catalog spells it differently.
  const catalogWithDifferentName: Catalog = {
    awsServices: [
      {
        name: "Amazon Chime",
        serviceCode: "testService",
        type: "AWSService",
        isActive: "true",
      },
      {
        name: "Unrelated Catalog Name",
        serviceCode: "other",
        type: "AWSService",
        isActive: "true",
      },
    ],
  };
  assert.equal(
    serviceRowName(
      definition("WorkSpaces Personal"),
      "workspaces",
      catalogWithDifferentName,
      "testService"
    ),
    "WorkSpaces Personal"
  );
});

test("an active definition without a label falls back to its template code", () => {
  assert.equal(
    serviceRowName(definition(""), "template_0", catalog("true"), "testService"),
    "template_0"
  );
});

test("with no catalog loaded the definition name is used", () => {
  // An offline build has no availability data; live always has the catalog, so
  // this only keeps local builds and unit tests deterministic.
  assert.equal(
    serviceRowName(definition("Amazon Chime"), "amazonChimeClassesGroup", undefined, "testService"),
    "Amazon Chime"
  );
});
