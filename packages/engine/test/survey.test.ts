import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS, addClick, addStroke, applyOutline, closeOutline, closeStairs, estimateOpenings, flightSteps, missingBySteps, moveCorner, moveWall,
  newRoom, openingSchema, priceJob, pricingSchema, removeCorner, removeStairCorner, roomMissing, roomSize, setStairOutline, stairSizes, stairsFromTrace, suggestWaste, wallsCross,
  type Point, type Rate, type Room, type RoomInput,
} from "../src/index.js";

/* The expected figures are the ones the demo page gives for the same stairways, with its rates. */
const { rates } = JSON.parse(readFileSync(new URL("../../../apps/api/src/db/data/demo.json", import.meta.url), "utf8")) as { rates: Rate[] };
const room = (over: Partial<RoomInput> = {}): Room => ({ ...newRoom({ name: "Room", width: 5, length: 4, rate: 10, product: "Tile", subfloorType: "concrete", subfloor: "sound", ...over }), id: "r1" });
const price = (r: Room) => priceJob({ rooms: [r], pricing: pricingSchema.parse({}), rates, settings: DEFAULT_SETTINGS });
const line = (r: Room, task: string) => price(r).lines.find((l) => l.task === task);

const U: Point[] = [[2, 2], [10, 2], [10, 4], [4, 4], [4, 7], [10, 7], [10, 9], [2, 9]];
const L: Point[] = [[1, 1], [3, 1], [3, 7], [9, 7], [9, 9], [1, 9]];
function stairway(outline: Point[], stairs: Partial<Room["stairs"]>, over: Partial<RoomInput> = {}): Room {
  const r = room({ kind: "stairs", width: null, length: null, ...over }), read = closeStairs(outline);
  const s = { ...r, stairs: { ...setStairOutline(r.stairs, read.outline, read.route!), ...stairs } };
  return { ...s, wastePct: suggestWaste(s)?.pct ?? 5, wasteOnBare: true };
}

describe("stairways", () => {
  it("reads a U-shaped outline as three flights and two landings", () => {
    const r = stairway(U, { width: 1.2, riser: 0.18, tread: 0.25, steps: 14 }, { uplift: true, asbestos: "clear", rate: 12 });
    expect(r.stairs.route).toEqual([[10, 3], [3, 3], [3, 8], [10, 8]]);
    expect(flightSteps(r.stairs)).toEqual([6, 3, 5]);
    expect(stairSizes(r)).toMatchObject({ landings: 2, winders: 0, stepMetres: 16.8 });
    expect(stairSizes(r)!.area).toBeCloseTo(10.104, 9);
    expect(suggestWaste(r)).toEqual({
      pct: 23, units: "49 tiles",
      note: "50 × 50 cm tiles: about 2.5 per step and 14 for landings, 49 in all (12.3 m² for 10.1 m² of treads, risers and landings), plus 2% breakage. Cutting from whole tiles covers the fitting allowances.",
    });
    expect(price(r).lines.map((l) => [l.task, l.quantity, l.cost])).toEqual([
      ["Carpet Tiles", 10.1, 149.08], ["Carpet Tiles - Install & Fit on Stairway", 10.1, 117.67], ["Adhesive Treads & Risers", 10.1, 13.43],
      ["Uplift Treads, Risers, Nosings & Recycle", 16.8, 14.45], ["Uplift & Recycle", 2.88, 7.14],
    ]);
  });

  it("prices winders, nosings cut from lengths, edge angles and gripper", () => {
    const r = stairway(L, {
      width: 1.1, riser: 0.17, tread: 0.28, steps: 13, turns: [{ type: "winders", steps: 3 }], nosings: true, nosingUnit: "len", nosingLength: 3.22, nosingRate: 18,
      nosingName: "N", thresholdTop: true, thresholds: 1, sides: "both", edgeAngleSides: 2,
    }, { finish: "broadloom", rate: 14, underlay: true, underlayRate: 5 });
    expect(flightSteps(r.stairs)).toEqual([5, 5]);
    expect(r.wastePct).toBe(120);
    expect(line(r, "Broadloom Carpet")).toMatchObject({ quantity: 6.72, cost: 206.98 });
    expect(line(r, "Underlay")).toMatchObject({ quantity: 8.23, cost: 43.21 });
    expect(line(r, "Stair Nosings")).toMatchObject({ quantity: 7, cost: 126 });
    expect(line(r, "Stair Edge Angles (for open end of step) - Install & Fit")).toMatchObject({ quantity: 26, cost: 196.3 });
    expect(line(r, "Wood Gripper / Concrete Gripper (per 1.52m strip)")!.metres).toBeCloseTo(28.6, 9);
    expect(line(r, "Adhesive Treads & Risers")).toBeUndefined();
  });

  it("keeps the outline a stairway when it is edited", () => {
    const r = stairway(L, { steps: 10 });
    expect(removeStairCorner(r.stairs, 2)).toMatchObject({ drawn: true });
    const straight = stairway([[2, 5], [14, 5], [14, 7], [2, 7]], { steps: 10, width: 1, riser: 0.2, tread: 0.25 });
    expect(removeStairCorner(straight.stairs, 1)).toBe("A stairway needs at least 4 corners.");
    const odd = closeStairs([[1, 1], [9, 1], [9, 9], [1, 9], [1, 5], [4, 5], [4, 3]]);
    expect(odd).toMatchObject({ outline: [[9, 1], [9, 9], [1, 9], [1, 5], [4, 5], [4, 1]], route: { points: [[6.5, 1], [6.5, 7], [1, 7]] } });
    expect(closeStairs([[2, 2], [12, 2], [12, 5], [8, 5], [8, 9], [6, 9], [6, 5], [2, 5]]).route).toBeNull();
  });

  it("reads a stairway traced at an angle on a drawing", () => {
    const turned = L.map(([x, y]): Point => [100 + 20 * (x * 0.8 - y * 0.6), 100 + 20 * (x * 0.6 + y * 0.8)]);
    expect(stairsFromTrace(turned).route!.points).toHaveLength(3);
  });

  it("asks for an outline, except on stairways measured before they were sketched", () => {
    expect(roomMissing(room({ kind: "stairs" }))).toContain("stair outline");
    expect(roomMissing(room({ kind: "stairs", stairs: { steps: 10, width: 1, riser: 0.2, tread: 0.25 } }))).toEqual([]);
  });
});

describe("sketch", () => {
  it("straightens a finger's path, keeps clearly angled walls and closes", () => {
    const raw: Point[] = [[1, 1], [4, 1.2], [9, 1.1], [9.2, 4], [9, 6], [5, 8.5], [1.1, 8.6], [1, 4], [1.2, 1.4]];
    const { points, closes } = addStroke([], raw, false);
    expect(points).toEqual([[1, 1], [9, 1], [9, 6], [5, 9], [1, 9], [1, 1]]);
    expect(closes).toBe(true);
    expect(closeOutline(points)).toEqual([[1, 1], [9, 1], [9, 6], [5, 9], [1, 9]]);
    expect(closeOutline([[1, 1], [5, 1]])).toBeNull();
  });

  it("puts corners in one click at a time, until the start is clicked", () => {
    let p: Point[] = [];
    for (const at of [[2, 2], [8, 2.4], [8.2, 7], [2.3, 7]] as Point[]) p = addClick(p, at, false).points!;
    expect(p).toEqual([[2, 2], [8, 2], [8, 7], [2, 7]]);
    expect(addClick(p, [2.2, 2.3], false)).toEqual({ points: null, closes: true });
  });

  const box: Point[] = [[2, 2], [12, 2], [12, 8], [2, 8]];
  const door = (over = {}) => openingSchema.parse({ id: "d", wall: 1, ...over });
  it("keeps measurements that still hold when the outline changes", () => {
    const r = room({ outline: box, walls: [5, 3, 5, 3], openings: [door(), door({ id: "e", wall: 3 })] });
    expect(moveWall(box, 0, 0, 1.4)[0]).toEqual([2, 3]);
    expect(moveCorner(box, 0, 1, 1, true)).toEqual([[3, 3], [12, 3], [12, 8], [3, 8]]);
    const added = applyOutline(r, [[2, 2], [12, 2], [13, 5], [12, 8], [2, 8]], { added: 2 });
    expect(added.room.walls).toEqual([5, null, null, 5, 3]);
    expect(added.room.openings.map((o) => o.wall)).toEqual([4]);
    expect(added.note).toContain("Measure walls B–C and C–D on step 2");
    const cut = removeCorner(r, 1);
    expect(typeof cut === "string" ? cut : cut.room.walls).toEqual([null, 5, 3]);
    expect(wallsCross([[0, 0], [5, 5], [5, 0], [0, 5]])).toBe(true);
  });

  it("works distances out from the sketch until they are measured", () => {
    const r = room({ outline: box, walls: [5, 3, 5, 3], openings: [door({ t: 0.25 }), door({ id: "e", wall: 0, dist: 1.2 })] });
    expect(estimateOpenings(r).map((o) => [o.dist, o.est, o.from])).toEqual([[0.3, true, "start"], [1.2, false, "start"]]);
  });

  it("says on which step each thing is missing", () => {
    expect(missingBySteps(room({ outlineOpen: true, rate: null, subfloor: "" }))).toEqual({ 1: ["room outline"], 4: ["subfloor condition"], 5: ["floorcovering cost rate"] });
    expect(missingBySteps(room({ outline: box, walls: [5, null, 5, 3] }))).toEqual({ 2: ["wall lengths"] });
  });
});

describe("room lines", () => {
  it("counts doorways only on a room without a sketch", () => {
    const counted = room({ doors: 2, trims: 1, clips: 2 });
    expect(line(counted, "Threshold Strip / Door plate - Install & Fit")!.quantity).toBe(2);
    expect(line(counted, "Trimming a Door (trim bottom to fit floor height)")!.quantity).toBe(1);
    const placed = room({ openings: [{ id: "a", width: 0.9 }, { id: "b", width: 0.9 }] });
    expect(price(room({ doors: 2 })).subtotal).toBe(price(placed).subtotal);
    const sketched = room({ doors: 2, outline: [[0, 0], [5, 0], [5, 4], [0, 4]], walls: [5, 4, 5, 4] });
    expect(line(sketched, "Threshold Strip / Door plate - Install & Fit")).toBeUndefined();
  });

  it("lets a specialist adhesive, another latex and the surveyor's prices replace the standard ones", () => {
    const r = room({ specialistAdhesive: true, specialistAdhesiveTask: "Hybrid Pressure Sensitive Adhesive", latex: true, repairPct: 50, latexTask: "Latex 3mm Flexible Smoothing Compound", obstacles: { wc: 2, other: 1 }, wcCost: 40, obstacleOther: "Safe", obstacleOtherCost: 30 });
    expect(line(r, "Carpet Tile Adhesive")).toBeUndefined();
    expect(line(r, "Hybrid Pressure Sensitive Adhesive")!.quantity).toBe(20);
    expect(line(r, "Latex 3mm Flexible Smoothing Compound")!.quantity).toBe(10);
    expect(line(r, "Remove & Reinstate WC's")).toMatchObject({ quantity: 2, cost: 80 });
    expect(line(r, "Safe")).toMatchObject({ quantity: 1, cost: 30, kind: "addon" });
  });

  it("follows the room with tasks priced on its area or perimeter", () => {
    const r = room({ extras: [{ id: "x", task: "Weld Rod", per: "perimeter" }, { id: "y", task: "Waste Handling", per: "area" }] });
    expect([line(r, "Weld Rod")!.quantity, line(r, "Waste Handling")!.quantity]).toEqual([18, 20]);
    expect(roomSize(r)).toEqual({ area: 20, perimeter: 18 });
  });
});
