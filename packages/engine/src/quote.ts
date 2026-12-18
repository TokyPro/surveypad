import { FINISH } from "./finishes.js";
import type { Line } from "./pricing.js";
import { repairShare } from "./pricing.js";
import type { Category, Room } from "./schema.js";

/** Days a quotation stays valid. */
export const QUOTE_DAYS = 30;

/** Preparation as the customer reads it. Latex and ply say which share of the subfloor they cover. */
export function preparation(r: Room): string {
  const info = FINISH[r.finish], share = repairShare(r), stairs = r.kind === "stairs", dpm = r.dpm && !stairs;
  const part = share < 1 ? ` (about ${Math.round(share * 100)}% of the ${stairs ? "stairs" : "floor"})` : "";
  return [
    r.uplift && "Uplift existing",
    (r.furnitureUnits > 0 || (r.furnitureFixed ?? 0) > 0) && "Move furniture or appliances",
    stairs && "Stairs",
    r.dpm && "Surface DPM",
    ((r.latex && share > 0) || dpm) && `Prime and latex${dpm ? "" : part}`,
    r.ply && share > 0 && `6mm ply overlay${part}`,
    r.cove && info.canCove && "Coved skirting",
    r.sitOn && info.canSkirt && "Sit-on skirting",
    r.setIn && info.canSkirt && "Set-in skirting",
  ].filter(Boolean).join(", ") || "None";
}

/** Quotes split a room's price this way; Other only shows when the job has some. */
export const CUSTOMER_CATEGORIES: Category[] = ["Materials", "Consumables", "Labour"];
export const categorySell = (lines: Line[], c: Category) => lines.filter((l) => l.category === c).reduce((t, l) => t + l.sell, 0);
export function otherLabel(lines: Line[]): string {
  const names = [...new Set(lines.filter((l) => l.category === "Other" && !l.key?.includes("|agreed:")).map((l) => l.task))];
  return names.length ? `Other: ${names.join(", ")}` : "Other";
}
