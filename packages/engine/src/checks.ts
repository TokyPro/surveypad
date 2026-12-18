import { roomOutline } from "./geometry.js";
import { nosingCost, stairSizes } from "./stairs.js";
import type { Pricing, Room } from "./schema.js";

/** What a room still needs before the survey can be completed. */
export function roomMissing(r: Room): string[] {
  const m: string[] = [];
  if (r.kind === "stairs") {
    const s = r.stairs;
    // Stairways surveyed before they were sketched have all their sizes and no outline.
    if (!s.drawn && (s.outline.length || !stairSizes(r))) m.push("stair outline");
    else {
      if (!s.width) m.push("stair width");
      if (!s.riser) m.push("riser height");
      if (!s.steps) m.push("number of steps");
      if (!s.tread) m.push("tread width");
      if (s.turns.some((t) => t.type === "winders" && t.steps < 2)) m.push("winder steps");
    }
    if (s.nosings) {
      const cost = nosingCost(s);
      if (!s.nosingId && !s.nosingName.trim()) m.push("nosing product name");
      if (!cost) m.push("nosing cost");
      else if (s.nosingUnit !== "each" && !s.width) m.push("stair width for the nosing length");
      else if (s.nosingUnit === "len" && !s.nosingLength) m.push("nosing length");
      else if (s.nosingUnit === "len" && !cost.perLength) m.push("a nosing length at least as long as the stair width");
    }
  } else {
    const o = roomOutline(r);
    if (!o.ok) m.push(r.outlineOpen ? "room outline" : r.outline.length ? "wall lengths" : "width and length");
    if (r.openings.some((o) => !(o.width > 0) || (r.outline.length > 0 && o.dist === null && !r.walls[o.wall]))) m.push("doorway and stair distances");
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
/** The survey steps of a room or a stairway, as shown along the top of its editor. */
export const ROOM_STEPS = ["Sketch", "Dimensions", "Doors and stairs", "Floor condition", "New floorcovering", "Other tasks or materials", "Furniture and obstacles", "Photos"];
export const STAIR_STEPS = ["Sketch", "Dimensions", "Stair details", "Floor condition", "New floorcovering", "Other tasks or materials", "Obstacles", "Photos"];

/** What is still needed, by the number of the step where it is filled in. */
export function missingBySteps(r: Room): Record<number, string[]> {
  const out: Record<number, string[]> = {};
  for (const m of roomMissing(r)) {
    const step = /cost rate/.test(m) ? 5
      : /outline/.test(m) ? 1
      : /wall|width and length|doorway and stair|stair width|riser|number of steps|tread width|winder/.test(m) ? 2
      : /nosing/.test(m) ? 3 : 4;
    (out[step] ??= []).push(m);
  }
  return out;
}

export function externalMissing(p: Pricing): string[] {
  const { lines, budget } = p.external, m: string[] = [];
  if (!lines.some((l) => l.price > 0)) m.push("at least one quote line with a price");
  if (lines.some((l) => l.price > 0 && !l.description.trim())) m.push("a description on every quote line");
  if (!Object.values(budget).some((v) => v > 0)) m.push("the cost budget");
  return m;
}
