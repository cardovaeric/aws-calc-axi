/**
 * A meter the engine priced at 0 because the loaded regional data cannot
 * resolve it, following live's own lookup fallbacks.
 *
 * Live does not fail on an absent meter. `singlePricePoint` reads
 * `n = a[o] ? a[o] : 0` and returns `{value: 0}` (analysis/bundle.js offset
 * 497900), and `tieredPricing` prices an absent tier at 0
 * (`f.pricingData[e.meteredUnit] ? price : 0`, offset 2823503). Matching that
 * keeps our numbers equal to live, which is the contract. Recording every
 * substitution keeps the zero visible: a row that prices with substitutions is
 * reported as `substituted:N`, not as clean, so a receipt that matches live
 * still says it matched *with substitutions*.
 *
 * `analysis/W20_PRICE_DATA_GAPS.md` proved the tier fallback against five live
 * pages (ACM, Cognito, Transcribe, MediaTailor, Firewall Manager).
 */
export type ZeroSubstitutionReason =
  /** A receipt proves live bills this exact meter at 0 (`LIVE_ZERO_METERS`). */
  | "exempt-live-zero"
  /** One mapping variant of a line a sibling mapping serves (Bedrock models). */
  | "variant-mapping"
  /** The composed name dropped an operand hidden on the current tier (MediaConvert). */
  | "hidden-operand"
  /** A `tieredPricing` tier meter the loaded region does not carry (bundle 2823503). */
  | "tier-fallback";

export interface ZeroSubstitution {
  reason: ZeroSubstitutionReason;
  serviceCode: string;
  componentId: string;
  region: string;
  meter: string;
  mapping: string;
  /** Set for `exempt-live-zero`: the receipt that proves live bills 0. */
  receipt?: string;
}

/** Count by reason, for the cost report and the tracker label. */
export function countZeroSubstitutions(
  substitutions: readonly ZeroSubstitution[]
): Record<ZeroSubstitutionReason, number> {
  const counts: Record<ZeroSubstitutionReason, number> = {
    "exempt-live-zero": 0,
    "variant-mapping": 0,
    "hidden-operand": 0,
    "tier-fallback": 0,
  };
  for (const substitution of substitutions) counts[substitution.reason] += 1;
  return counts;
}

/**
 * The one-word runtime label for a service that priced.
 *
 * `ok` means every meter resolved; `substituted:N` means N meters were priced
 * at 0 by a live-matching fallback. The tracker and the receipt both read it,
 * so a substituted row never reads as clean-and-proven by accident.
 */
export function runtimeOkLabel(substitutions: readonly ZeroSubstitution[]): string {
  return substitutions.length === 0 ? "ok" : `substituted:${substitutions.length}`;
}
