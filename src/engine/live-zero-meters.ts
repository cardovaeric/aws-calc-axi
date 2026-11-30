/**
 * Meters that live really does bill at 0, observed rather than inferred.
 *
 * Live's price lookups read the meter out of the regional map and fall back to
 * 0 when the map does not carry it (`n = a[o] ? a[o] : 0; if (!n) return
 * {value: 0}`, `analysis/bundle.js` offset 497900 for `singlePricePoint`, and
 * the same shape for `pricingComboV2`). So "live either charges a figure or
 * refuses" is false: live renders a total while its own map lacks the meter.
 * Six ledger rows proved it - each was a pass/pass receipt with a live editor
 * recompute of the same total, on 2026-11-24/25.
 *
 * The engine still fails closed by default (a silent zero is how a fabricated
 * receipt gets published), but these exact observations bill 0, because their
 * receipts say live does. Every entry must carry the receipt that proves it:
 * no receipt, no exemption. An entry only ever applies when the meter is
 * *absent* - a present price always wins, so a loader or meter fix makes the
 * entry inert instead of shadowing real data.
 *
 * Keep the list small. If it grows past what a receipt proves, the growth is
 * the signal, not the entry.
 */
export interface LiveZeroMeter {
  /** Exact metered unit label, as the definition composes it. */
  meter: string;
  /** Mapping definition the component reads. */
  mapping: string;
  /** Receipt that shows live rendering the same total with this meter absent. */
  receipt: string;
  /** Why live bills 0 here - the definition and price-map evidence. */
  note: string;
}

export const LIVE_ZERO_METERS: readonly LiveZeroMeter[] = [
  {
    meter: "DataProcessedReserved0Mbps1Yr",
    mapping: "mediaconnect",
    receipt: "receipts/p1-utilization-mediaconnect.json",
    note:
      "MediaConnect's outbound reserved bandwidth offers None (id \"0\") beside 50, 150, 500 " +
      "and 1500 Mbps, and those four meters are priced in every region; the None option " +
      "composes a meter no region carries, so the flow is billed by the running-flow meters " +
      "only. The receipt's live editor recompute is 16,425.00 with this component at 0.",
  },
  {
    meter:
      "Application Bundle Standard Plus License Included Windows Server 2019 Basic utilities plus 64bit Office 2019 Pro Plus AlwaysOn",
    mapping: "workspaces",
    receipt: "receipts/p1-utilization-workSpaces.json",
    note:
      "The default Windows bundle (Standard 2 vCPU, 4GB) resolves through " +
      "`replaceBundleNames2019` to this Office 2019 licence meter, which us-east-2's map " +
      "does not carry (17 regions do) while 16 neighbouring bundle meters are priced there. " +
      "The receipt recomputes Personal Monthly 33.00 and Hourly 55.25 with this line at 0.",
  },
  {
    meter:
      "Application Bundle Standard Plus License Included Windows Basic utilities plus Office 2013 AlwaysOn",
    mapping: "workspaces",
    receipt: "receipts/p1-utilization-workSpaces.json",
    note:
      "The same default bundle through `replaceBundleNames2013`, so the sibling 2013 licence " +
      "line; no region carries this exact string either. The receipt's 2,297.58 includes " +
      "both licence lines at 0.",
  },
  {
    meter: "Application Bundle Performance Plus License BYOL Windows Office 2019 AlwaysOn",
    mapping: "workspaces",
    receipt: "receipts/p1-utilization-workSpaces.json",
    note:
      "The BYOL bundle licence line (`additionalBundleUnitPrice2` in amazonWorkspaces and " +
      "`additionalBundleUnitPrice2_iso` in workSpacesCore) that D-032 already recorded as " +
      "live-zero: no region carries the meter, and live's 2,297.58 recompute includes it at 0.",
  },
  {
    meter: "Standard (2 vCPU, 4GB RAM)IncludedWorkSpaces Core Windows",
    mapping: "workspaces",
    receipt: "receipts/p1-utilization-workSpaces.json",
    note:
      "WorkSpaces Core's bundle line for the same default Windows bundle; no region carries " +
      "it. The receipt recomputes Core Bundles at 29.00 with this line at 0.",
  },
  {
    meter: "RunningFlow 0-1080p Per Hour",
    mapping: "mediaconnect",
    receipt: "receipts/p1-utilization-mediaconnect.json",
    note:
      "MediaConnect's Source type dropdown offers CDI and JPEG XS beside the empty default " +
      "(label \"\", id \"0\"), and only the CDI meters (\"RunningFlow CDI-1080p Per Hour\" " +
      "and siblings) are priced. The default composes \"RunningFlow 0-1080p Per Hour\", which " +
      "no region carries; the NDI fixture bills through the NDI meters and its editor " +
      "recompute is 16,425.00 with this line at 0.",
  },
  {
    meter: "Lightsail CDN bundle subscription fee up to 50GB",
    mapping: "lightsail",
    receipt: "receipts/p1-w10-lightsail.json",
    note:
      "Lightsail CDN's default bundle line; us-east-2's lightsail map does not carry it. " +
      "The receipt's 143.81 includes the CDN row at 0.",
  },
  {
    meter: "ContainerSvc Data Transfer Outbound to Global",
    mapping: "lightsail",
    receipt: "receipts/p1-w10-lightsail.json",
    note:
      "Lightsail container data transfer to Global; six regions carry it and us-east-2 does " +
      "not, so the live total for the container's overage is 0. The exemption keeps that " +
      "verified total; the repair belongs in the us-east-2 meter, and a price that appears " +
      "there wins over this entry.",
  },
  {
    meter: "Provisioned IOPS SQL Server Enterprise General Purpose SSD Single-AZ",
    mapping: "rds-flex-ondemand",
    receipt: "receipts/p0-w10-rds-family.json",
    note:
      "RDS Custom for SQL Server composes this IOPS name from the storage type; the map " +
      "spells its IOPS meters `... RDS Provisioned IO2 IOPS ...` and " +
      "`... Provisioned IOPS SSD GB-Mo`, so the composed name exists in no region. The " +
      "receipt's RDS family total 756.29 includes this line at 0, so the exemption keeps the " +
      "verified total; the composed name belongs to the definition/data repair.",
  },
  {
    meter: "CAzczgR8ay6wo-3_keJLFlfIxzpZnfUq2LvGDPhz2eg",
    mapping: "rdsocpulicensefees",
    receipt: "receipts/w11-sqlserver-pricing.json",
    note:
      "The SQL Server licence table's own meter token for the Express Windows licence; two " +
      "regions carry it and us-east-2 does not. The receipt recomputes 1,474.64 with this " +
      "licence line at 0, so the exemption keeps the verified total until the region's meter " +
      "lands.",
  },
];

export interface LiveZeroExemption {
  serviceCode: string;
  componentId: string;
  region: string;
  meter: string;
  mapping: string;
  receipt: string;
}

/** The observed exemption for this absent meter, or undefined. Exact match only. */
export function liveZeroMeter(
  mapping: string,
  meter: string
): LiveZeroMeter | undefined {
  return LIVE_ZERO_METERS.find((entry) => entry.mapping === mapping && entry.meter === meter);
}
