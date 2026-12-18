import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS, acumatica, newRoom, priceJob, priceListBreakdown, priceListSchema, pricingSchema, r2, type AcumaticaFormat, type Category, type Line, type Priced, type Rate, type Room, type RoomInput, type Table,
} from "../src/index.js";

/* Every figure here comes from the demo page's own sample job J-24117, priced four ways. */
const json = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
type Row = [room: string, task: string, quantity: number, waste: number, costRate: number, sellRate: number, cost: number, sell: number, source: string, product: string];
interface Expected {
  lines: Row[]; categories: Record<Category, { cost: number; sell: number }>; vat: number; total: number; jobCosts: number; grossProfit: number;
  rebate: number; employment: number; van: number; contribution: number; days: number; budget: number[]; area: number;
  formats: Record<AcumaticaFormat, Table>; budgetRows: string[][];
}
const sample = json("./fixtures/j24117.json") as {
  rooms: (RoomInput & { id: string })[]; base: Expected; custom: Expected; fixed: Expected; pricelist: Expected & { items: unknown[][]; extras: unknown[][] };
};
const rates = json("../../../apps/api/src/db/data/demo.json").rates as Rate[], list = priceListSchema.parse(json("./fixtures/pricelist.json"));
const rooms = (change: (r: Room, i: number) => Partial<Room> = () => ({})): Room[] => sample.rooms.map((r, i) => { const room = { ...newRoom(r), id: r.id }; return { ...room, ...change(room, i) }; });
const price = (own: Room[], pricing: object = {}, more: object = {}) => priceJob({ rooms: own, pricing: pricingSchema.parse(pricing), rates, settings: DEFAULT_SETTINGS, ...more });

const row = (l: Line): unknown[] => [l.room, l.task, l.quantity, l.wastePct, l.costRate, l.sellRate, l.cost, l.sell, l.product];
function expectSame(p: Priced, e: Expected) {
  const sort = (rows: unknown[][]) => rows.map((r) => JSON.stringify(r)).sort();
  expect(sort(p.lines.map(row))).toEqual(sort(e.lines.map((l) => [...l.slice(0, 8), l[9]])));
  for (const [c, v] of Object.entries(e.categories)) expect(p.costing.categories[c as Category]).toEqual({ cost: r2(v.cost), sell: r2(v.sell) });
  const c = p.costing;
  for (const k of ["jobCosts", "grossProfit", "rebate", "employment", "van", "contribution", "days"] as const) expect(c[k], k).toBeCloseTo(e[k], 6);
  expect([p.vat, p.total]).toEqual([r2(e.vat), r2(e.total)]);
  expect(p.area).toBeCloseTo(e.area, 6);
  expect(c.budget.map((b) => b.amount)).toEqual(e.budget.map(r2));
  // The demo keeps an agreed line beside its room's other lines: the order inside a room isn't compared.
  for (const [f, t] of Object.entries(e.formats)) {
    const own = acumatica(p, f as AcumaticaFormat);
    expect(own.head, f).toEqual(t.head);
    if (f !== "G") expect(sort(own.rows), f).toEqual(sort(t.rows.map((r) => r.map(String))));
  }
  expect(acumatica(p, "budget").rows).toEqual(e.budgetRows.map((r) => r.map(String)));
}

describe("parity with the demo page on J-24117", () => {
  it("gives every line, category total and contribution figure", () => {
    const p = price(rooms());
    expect(p.subtotal).toBe(21602.62);
    expectSame(p, sample.base);
    expect(p.lines.at(-1)!.note).toContain("6.30 m in all on this job require 3 × 2.7 m strips, the extra priced here");
  });

  it("follows changed margins, job costs, a typed cost and an order rule", () => {
    const own = rooms(), uplift = price(own).lines.find((l) => l.task === "Uplift & Recycle")!;
    const p = price(own, {
      marginOverride: { Labour: 42, Materials: 30 }, days: 6, fitters: 3, hotels: 120, parking: 40, hire: 75, skips: 200, otherCosts: 15, rebatePct: 2, reverseCharge: true,
      orderRules: { [own[0]!.product]: { min: 170, box: 6 } }, costOwn: { [uplift.key!]: { rate: 4.44, note: "n" } },
    });
    expectSame(p, sample.custom);
    expect(p.lines.find((l) => l.key === uplift.key)!.own).toMatchObject({ auto: uplift.costRate, note: "n" });
  });

  it("prices a client price list, with the surveyor's price on one line", () => {
    const codes = ["FL4", "FL5", "FL23", null, "FL24", null, "FL2"], plain = price(rooms());
    const ply = plain.lines.find((l) => l.task === "Fix Plywood 6mm & Feather to Repair Subfloor")!;
    const own = rooms((r, i) => ({ priceItem: codes[i]!, priceOverrides: r.name === ply.room ? { [ply.key!]: 33.33 } : {} }));
    const p = price(own, { basis: "pricelist", priceListId: list.id }, { priceList: list });
    expectSame(p, sample.pricelist);
    const b = priceListBreakdown(p.rooms, p.lines, list);
    expect(b.items.map((i) => [i.room, i.code, i.quantity, i.amount])).toEqual(sample.pricelist.items);
    expect(b.extras.map((i) => [i.room, i.desc, i.quantity, i.amount])).toEqual(sample.pricelist.extras);
  });

  it("keeps fixed room prices whatever the size, with the surveyor's own for one room", () => {
    const template = { id: "t", name: "Cell", client: "", room: { Materials: 317.11, Labour: 381.84, Consumables: 134.56, Other: 24.85 }, stairs: null };
    const own = rooms((_r, i) => (i ? {} : { fixedOwn: { Materials: 500, Labour: 400, Consumables: 100, Other: 50, reason: "r", by: "", at: null } }));
    expectSame(price(own, { basis: "fixed" }, { template }), sample.fixed);
  });

  it("falls back to cost + margin, and says so, when the price list is gone", () => {
    const p = price(rooms(), { basis: "pricelist", priceListId: "x" });
    expect(p.subtotal).toBe(21602.62);
    expect(p.warnings[0]).toContain("price list");
  });
  it("warns when the same waste may be costed twice", () => {
    const own = rooms((_r, i) => (i ? {} : { wasteDisposal: true, wasteDisposalCost: 50 }));
    expect(price(own, { skips: 100 }).warnings.join()).toContain("(£50.00 cost, charged to the customer)");
  });
});

it("rounds a rate sold in whole multiples up to the length supplied", () => {
  const task = "2.5m Hardwood profile", extra = { id: "x", task, quantity: 6 };
  const p = priceJob({
    rooms: [{ ...newRoom({ name: "Hall", width: 4, length: 5, rate: 10, extras: [extra] }), id: "r" }], pricing: pricingSchema.parse({}), settings: DEFAULT_SETTINGS,
    rates: [...rates, { task, unit: "m", category: "Consumables", cost: 2, basis: "cost", group: "", note: "Price in whole multiples of the length supplied" }],
  });
  expect(p.lines.at(-1)).toMatchObject({ quantity: 7.5, note: "6.00 m requires 3 × 2.5 m lengths, the extra priced here" });
  expect(acumatica(p, "E").rows.at(-1)!.slice(0, 2)).toEqual([`Hall - ${task} (m)`, "7.5"]);
});
