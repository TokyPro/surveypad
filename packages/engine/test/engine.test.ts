import { describe, expect, it } from "vitest";
import {
  AUTOMATIC_TASKS, DEFAULT_SETTINGS, acumatica, addWorkingDays, newRoom, priceJob, pricingSchema, quoteDeadline, r2, roomMissing,
  slaOf, solveOutline, suggestWaste, toCsv, type Rate, type Room, type RoomInput,
} from "../src/index.js";

/* Round figures so the expected prices can be checked by hand: labour £5, consumables £2, margin 35%. */
const LABOUR = /Install|Uplift|Apply|Fix |Cut |Remove|Move|Trim|Handling/;
const rates: Rate[] = AUTOMATIC_TASKS.map((task) => ({
  task, unit: "m2", category: LABOUR.test(task) ? "Labour" : "Consumables", cost: LABOUR.test(task) ? 5 : 2, basis: "cost", group: "", note: "",
}));
const room = (o: Partial<RoomInput> = {}, id = "r1"): Room => ({
  id, ...newRoom({ name: "Office", width: 4, length: 5, rate: 10, product: "Tile X", wastePct: 5, subfloorType: "concrete", subfloor: "sound", ...o }),
});
const price = (rooms: Room[], p: object = {}, more: object = {}) =>
  priceJob({ rooms, pricing: pricingSchema.parse(p), rates, settings: DEFAULT_SETTINGS, ...more });
const line = (p: ReturnType<typeof price>, task: string) => p.lines.find((l) => l.task === task)!;

describe("pricing", () => {
  it("prices a plain room line by line", () => {
    const p = price([room()]);
    // 20 m² x £10 x 1.05 = 210; sell rate 10 / 0.65 = 15.38, so 322.98
    expect(line(p, "Carpet Tiles")).toMatchObject({ quantity: 20, cost: 210, sellRate: 15.38, sell: 322.98 });
    // fitting 20 x 7.69 = 153.80, adhesive 20 x 3.08 = 61.60
    expect(p.lines).toHaveLength(3);
    expect([p.subtotal, p.vat, p.total]).toEqual([538.38, 107.68, 646.06]);
  });
  it("keeps the current tool's binary rounding", () => expect(r2(0.58 * 3.75)).toBe(2.17));
  it("works out the contribution and asks for approval below 15%", () => {
    const c = price([room()]).costing;
    // labour 100: holiday 14.94, NI and pension 18.97, other 5 x 2, vans 40 x 2
    expect(c.fitterDays).toBe(2);
    expect(c.employment).toBeCloseTo(43.91, 2);
    expect(c.contribution).toBeCloseTo(538.38 - 350 - 43.908 - 80, 2);
    expect(c.status).toBe("approval_required");
  });
  it("multiplies identical rooms", () => expect(price([room({ count: 3 })]).subtotal).toBe(1615.14));
  it("takes doorways off the skirting run and counts cove up the walls", () => {
    const p = price([room({ finish: "safety_vinyl", cove: true, openings: [{ id: "d", width: 1 }] })]);
    expect(line(p, "Cove Former").quantity).toBe(17);
    expect(line(p, "Safety Vinyl").quantity).toBe(21.84);
    expect(line(p, "Weld Rod").quantity).toBe(27);
  });
  it("buys whole threshold strips for the whole job", () => {
    const openings = [{ id: "d", width: 0.9 }], p = price([room({ openings }), room({ name: "Store", openings }, "r2")]);
    expect(r2(p.lines.filter((l) => l.task.startsWith("Threshold Cover")).reduce((t, l) => t + l.quantity, 0))).toBe(1);
  });
  it("prices latex on the share to repair, and on the whole floor under a DPM", () => {
    expect(line(price([room({ latex: true, subfloor: "latex", repairPct: 25 })]), "Primer (subfloor sealant)").quantity).toBe(5);
    expect(line(price([room({ dpm: true, subfloor: "latex", repairPct: 25 })]), "Primer (subfloor sealant)").quantity).toBe(20);
  });
  it("adds 50% to stuck-down uplift", () =>
    expect(line(price([room({ uplift: true, upliftStuck: true })]), "Uplift & Recycle").costRate).toBe(7.5));
  it("works a sell-basis rate back to the price entered", () => {
    const task = "Carpet Tiles - Install & Fit", sell = rates.map((r) => (r.task === task ? { ...r, basis: "sell" as const, cost: 13 } : r));
    expect(line(price([room()], {}, { rates: sell }), task)).toMatchObject({ costRate: 8.45, sellRate: 13 });
  });
  it("keeps rates pinned by an earlier revision", () => {
    const task = "Carpet Tile Adhesive", pinned = { ...rates.find((r) => r.task === task)!, cost: 1 };
    expect(line(price([room()], {}, { pinnedRates: { [task]: pinned } }), task).costRate).toBe(1);
  });
  it("prices a fixed-price room exactly, with add-ons on top", () => {
    const template = { id: "t", name: "Cell", client: "", room: { Materials: 300, Labour: 100.01, Consumables: 50, Other: 0 }, stairs: null };
    expect(price([room({ width: 9, furnitureUnits: 2 })], { basis: "fixed" }, { template }).subtotal).toBe(r2(450.01 + 2 * 7.69));
  });
  it("prices a quote prepared in Excel", () => {
    const p = price([], { basis: "external", external: { lines: [{ id: "a", description: "Works", price: 1000 }], budget: { labour: 300, floor: 200 } } });
    expect([p.subtotal, p.costing.cost]).toEqual([1000, 500]);
    expect(acumatica(p, "budget").rows[0]!.at(-1)).toBe("300.00");
    expect(acumatica(p, "F").rows).toHaveLength(1);
  });
  it("raises an order to the minimum and whole boxes", () =>
    expect(price([room()], { orderRules: { "Tile X": { min: 22, box: 5 } } }).lines[1]).toMatchObject({ quantity: 4, wastePct: 0, cost: 40 }));
  it("charges no VAT under the reverse charge", () => expect(price([room()], { reverseCharge: true }).vat).toBe(0));
  it("prices stairs on treads, risers and landings", () => {
    const p = price([room({ kind: "stairs", stairs: { steps: 10, width: 1, riser: 0.2, tread: 0.3, landings: 1, nosings: true, nosingRate: 8 } })]);
    expect(line(p, "Carpet Tiles - Install & Fit on Stairway").quantity).toBe(6);
    expect(line(p, "Carpet Tiles").quantity).toBe(r2(5.5 * 1.1 + 1.21));
    expect(line(p, "Stair Nosings").cost).toBe(80);
  });
  it("reports a task missing from the rate book", () => {
    const p = price([room()], {}, { rates: [] });
    expect(p.missing).toHaveLength(2);
    expect(p.warnings[0]).toContain("not in the rate book");
  });
  it("never lets a description run as a formula in the CSV", () =>
    expect(toCsv({ head: ["a"], rows: [["=1+1"], ["-5.00"], ["-x"]] })).toBe("a\r\n'=1+1\r\n-5.00\r\n'-x"));
});

describe("geometry", () => {
  const square: [number, number][] = [[0, 0], [4, 0], [4, 3], [0, 3]];
  it("solves an L-shaped room", () => {
    const o = solveOutline([[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]], [6, 3, 3, 3, 3, 6]);
    expect(o).toMatchObject({ ok: true, perimeter: 24 });
    expect(o.ok && o.area).toBeCloseTo(27, 6);
  });
  it("turns walls slightly when the measurements don't close", () => {
    const o = solveOutline(square, [4, 3, 4.3, 3]);
    expect(o.ok && o.skewDeg > 0 && o.skewDeg < 30).toBe(true);
  });
  it("refuses impossible measurements", () => expect(solveOutline(square, [4, 3, 20, 3]).ok).toBe(false));
  it("suggests waste from the size the product is sold in", () => {
    expect(suggestWaste(room())!.pct).toBe(2); // 80 whole tiles, breakage only
    expect(suggestWaste(room({ finish: "sheet_vinyl" }))!.pct).toBe(2); // two 5.1 m drops of 2 m roll
  });
  it("lists what is missing", () =>
    expect(roomMissing(room({ rate: null, uplift: true, subfloor: "" }))).toEqual(["subfloor condition", "asbestos check", "floorcovering cost rate"]));
});

describe("SLA", () => {
  const hols = new Set(["2026-12-25", "2026-12-28", "2027-01-01"]);
  it("skips weekends and bank holidays", () =>
    expect(addWorkingDays(new Date("2026-12-23T10:00Z"), 3, hols).toISOString()).toBe("2026-12-30T10:00:00.000Z"));
  it("moves a deadline on a day off to the same time next working day", () =>
    expect(quoteDeadline(new Date("2026-12-24T15:00Z"), 24, hols).toISOString()).toBe("2026-12-29T15:00:00.000Z"));
  it("keeps the clock time when the clocks change", () =>
    expect(quoteDeadline(new Date("2026-03-27T10:00Z"), 24, new Set()).toISOString()).toBe("2026-03-30T09:00:00.000Z"));
  it("measures the first quote sent", () => {
    const base = { requestedAt: new Date("2026-12-14T09:00Z"), surveyedAt: new Date("2026-12-15T09:00Z"), closed: false };
    expect(slaOf({ ...base, firstSentAt: new Date("2026-12-16T08:00Z") }, DEFAULT_SETTINGS, hols).state).toBe("met");
    expect(slaOf({ ...base, firstSentAt: null }, DEFAULT_SETTINGS, hols, new Date("2026-12-16T10:00Z"))).toMatchObject({ stage: "quote", state: "late" });
  });
});
