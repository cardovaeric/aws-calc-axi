/**
 * The zero-substitution report.
 *
 * A row that prices with substituted meters must not read as clean. The engine
 * records every substitution (`src/engine/zero-substitutions.ts`), the tracker
 * label becomes `substituted:N`, and `cost --full` lists each meter with its
 * component, region, and reason.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  countZeroSubstitutions,
  runtimeOkLabel,
  type ZeroSubstitution,
} from "../src/engine/zero-substitutions.ts";

const substitution = (reason: ZeroSubstitution["reason"]): ZeroSubstitution => ({
  reason,
  serviceCode: "test",
  componentId: "price",
  region: "US East (Ohio)",
  meter: `meter-${reason}`,
  mapping: "test",
});

test("a row with no substitutions stays ok", () => {
  assert.equal(runtimeOkLabel([]), "ok");
  assert.deepEqual(countZeroSubstitutions([]), {
    "absent-meter": 0,
    "tier-fallback": 0,
  });
});

test("a row that prices with substituted meters says so, with a count", () => {
  const substitutions = [
    substitution("tier-fallback"),
    substitution("tier-fallback"),
    substitution("absent-meter"),
  ];
  assert.equal(runtimeOkLabel(substitutions), "substituted:3");
  assert.deepEqual(countZeroSubstitutions(substitutions), {
    "absent-meter": 1,
    "tier-fallback": 2,
  });
});

test("every reason has its own label so the tracker can attribute the zero", () => {
  const reasons: Array<ZeroSubstitution["reason"]> = ["absent-meter", "tier-fallback"];
  const counts = countZeroSubstitutions(reasons.map(substitution));
  assert.deepEqual(Object.keys(counts).sort(), [...reasons].sort());
  for (const reason of reasons) assert.equal(counts[reason], 1, reason);
});
