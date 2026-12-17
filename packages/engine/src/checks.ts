import { roomOutline, stairSizes } from "./geometry.js";
import type { Pricing, Room } from "./schema.js";

/** What a room still needs before the survey can be completed. */
export function roomMissing(r: Room): string[] {
  const m: string[] = [];
  if (r.kind === "stairs") {
    if (!stairSizes(r)) m.push("steps, width, riser and tread");
    if (r.stairs.nosings && !(r.stairs.nosingRate && r.stairs.nosingRate > 0)) m.push("nosing cost");
  } else {
    const o = roomOutline(r);
    if (!o.ok) m.push(r.outline.length ? "wall lengths" : "width and length");
  }
  if (!r.subfloorType) m.push("existing subfloor");
  if (!r.subfloor) m.push("subfloor condition");
  if (r.uplift && !r.asbestos) m.push("asbestos check");
  if (r.uplift && r.asbestos === "acm") m.push("asbestos present: untick uplift or refer");
  if (r.uplift && r.wasteDisposal && !(r.wasteDisposalCost && r.wasteDisposalCost > 0)) m.push("waste disposal cost");
  if (!(r.rate && r.rate > 0)) m.push("floorcovering cost rate");
  if (r.underlay && !(r.underlayRate && r.underlayRate > 0)) m.push("underlay cost rate");
  return m;
}
export function externalMissing(p: Pricing): string[] {
  const { lines, budget } = p.external, m: string[] = [];
  if (!lines.some((l) => l.price > 0)) m.push("at least one quote line with a price");
  if (lines.some((l) => l.price > 0 && !l.description.trim())) m.push("a description on every quote line");
  if (!Object.values(budget).some((v) => v > 0)) m.push("the cost budget");
  return m;
}
