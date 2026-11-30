/**
 * A meter the engine priced at 0 because the loaded regional data cannot
 * resolve it, following live's own lookup fallbacks.
 *
 * Live does not fail on an absent meter, in any of its three pricing lookups:
 * `singlePricePoint` reads `map[meteredUnit] || 0` and returns `{value: 0}`
 * (analysis/bundle.js offset 497900), `pricingComboV2` falls back the same way,
 * and `tieredPricing` prices an absent tier at 0 (`f.pricingData[e.meteredUnit]
 * ? price : 0`, offset 2823503). Matching that keeps our numbers equal to
 * live, which is the contract.
 *
 * Recording every substitution keeps the zero visible without making it an
 * error: a row that prices with substitutions is reported as `substituted:N`,
 * not as clean, and `cost --full` names each meter. The detector for a real
 * divergence is the receipt, not a refusal - if live bills a figure and this
 * engine bills 0, the rendered receipt fails, and the receipt work exercises
 * that hundreds of times.
 *
 * `analysis/W22_PRICE_DATA.md` lists the nine cases where live keeps a card
 * visible through its other meters, lacks the key, and bills the line at 0
 * (Q Business, Pinpoint, Personalize, DeviceFarm, MDC, S3 Standard-IA legacy,
 * ECR DSSE, Rekognition streaming, SageMaker geospatial, Firewall Manager
 * Shield, Transcribe CLM); `analysis/W20_PRICE_DATA_GAPS.md` proved the tier
 * fallback against five live pages.
 */
export type ZeroSubstitutionReason =
  /** An absent `singlePricePoint`/`pricingComboV2` meter (bundle offset 497900). */
  | "absent-meter"
  /** An absent `tieredPricing` tier meter (bundle offset 2823503). */
  | "tier-fallback";

export interface ZeroSubstitution {
  reason: ZeroSubstitutionReason;
  serviceCode: string;
  componentId: string;
  region: string;
  meter: string;
  mapping: string;
}

/** Count by reason, for the cost report and the tracker label. */
export function countZeroSubstitutions(
  substitutions: readonly ZeroSubstitution[]
): Record<ZeroSubstitutionReason, number> {
  const counts: Record<ZeroSubstitutionReason, number> = {
    "absent-meter": 0,
    "tier-fallback": 0,
  };
  for (const substitution of substitutions) counts[substitution.reason] += 1;
  return counts;
}

/**
 * The one-word runtime label for a service that priced.
 *
 * `ok` means every meter resolved; `substituted:N` means N meters were priced
 * at 0 by a live-matching fallback. The tracker and `cost --full` both read it,
 * so a substituted row never reads as clean-and-proven by accident.
 */
export function runtimeOkLabel(substitutions: readonly ZeroSubstitution[]): string {
  return substitutions.length === 0 ? "ok" : `substituted:${substitutions.length}`;
}
