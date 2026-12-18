import { z } from "zod";
import { gbp, num, r2 } from "./money.js";
import { suggestWaste } from "./waste.js";
import type { Costing, Line } from "./pricing.js";
import type { Category, Room } from "./schema.js";
import type { Holidays } from "./sla.js";

/*
 * The Job Sheet goes to the fitters (labour tasks, duration, how they are paid); the Stock Sheet to the fitter or the
 * warehouse (materials and consumables at Crown's cost). Both are finalised once the quote is accepted.
 */
export const SHEET_NOTES =
  "Check Quality (snagging / tidyness / cleanliness etc) on completion of the job before leaving site. No raw edges of flooring to be left. New floor, new threshold.";
export const PRICED_NOTE =
  "Fitters must not share or discuss the Price with anyone other than their Contract Manager or the relevant Consultant Surveyor or Senior Management as doing so could be disruptive. Breach of this or any of the other requirements set out in this document will lead to the Price becoming void and potential disciplinary action.";

const text = (max: number) => z.string().max(max).default("");
const day = z.union([z.literal(""), z.iso.date()]).default("");
const yes = z.enum(["", "Y", "N"]).default("");
/** null = not entered yet, or cleared. */
const price = z.number().min(0).max(10_000_000).nullable();
export const sheetsSchema = z.object({
  jobNo: text(40), leadFitter: text(120), team: text(500),
  fitDate: day, endDate: day,
  address: text(500), hours: text(200), parking: text(500), access: text(1000), facilities: yes, power: yes,
  notes: z.string().max(4000).default(SHEET_NOTES), stockNotes: text(4000),
  pay: z.enum(["day", "priced"]).default("day"),
  pricedBy: z.enum(["room", "job"]).default("room"),
  split: z.enum(["same", "diff"]).default("same"),
  jobPrice: price.default(null),
  /** The fixed price of each room, by room id. */
  rooms: z.record(z.string().max(60), price).default({}),
  /** What each fitter gets, by name in lower case: for the job, then room by room. */
  fitterPay: z.record(z.string().max(200), price).default({}),
  roomFitterPay: z.record(z.string().max(60), z.record(z.string().max(200), price)).default({}),
  fitEmail: text(320), stockEmail: text(320),
});
export type SheetsData = z.output<typeof sheetsSchema>;
/** Who finalised the sheets, and the revision of the quote they were finalised from. */
export interface SheetsFinal { at: string; by: string; rev: number }
export type Sheets = SheetsData & { version: number; final: SheetsFinal | null };
export const readSheets = (stored: unknown): Sheets => {
  const s = (stored ?? {}) as Partial<Sheets>;
  return { ...sheetsSchema.parse(s), version: s.version ?? 0, final: s.final ?? null };
};

/** What the documents need to know about a job. */
export interface DocJob {
  number: number; clientName: string; clientContact: string; clientEmail: string; contactPhone: string;
  siteName: string; siteAddress: string; sitePostcode: string; siteType: string; liveSite: string; secureSite: boolean;
  notes: string; surveyorName: string | null;
}
/** The quote behind the documents: its number and where it stands. */
export interface DocQuote { revisionNo: number; status: string }

const address = (j: DocJob) => [j.siteAddress, j.sitePostcode].filter(Boolean).join(", ");
export const docProject = (j: DocJob) => j.siteName.trim() || address(j);
/** The address under the project name, when the job has both. */
export const docSite = (j: DocJob) => (j.siteName.trim() ? address(j) : "");
export const docAddress = (j: DocJob, s: SheetsData) => s.address || address(j) || j.siteName;
export const sheetNo = (j: DocJob, s: SheetsData) => s.jobNo || `J-${j.number}`;
export const yesNo = (v: string) => (v === "Y" ? "Yes" : v === "N" ? "No" : "");
export const liveText = (j: Pick<DocJob, "liveSite">) => (j.liveSite === "yes" ? "Yes" : j.liveSite === "no" ? "No" : "Not known");
export const roomTitle = (r: { name: string; count: number }) => (r.count > 1 ? `${r.name} × ${r.count}` : r.name);
export const furnitureMoves = (r: Room) => r.furnitureUnits > 0 || num(r.furnitureFixed) > 0;
const unitText = (u: string) => (u === "m²" ? "m2" : u);
export const lineTitle = (l: Pick<Line, "task" | "product">) => (l.product && l.product !== l.task ? `${l.task} (${l.product})` : l.task);
export const lineQuantity = (l: Line) => `${+(l.quantity * (1 + l.wastePct / 100)).toFixed(2)} ${unitText(l.unit)}`.trim();

/** A finalised sheet belongs to the signed quote: amending the quote or clearing the acceptance unlocks it. */
export const isFinal = (s: Sheets, quote: DocQuote | null) => !!s.final && quote?.status === "accepted" && s.final.rev === quote.revisionNo;

export interface SheetRoom { room: Room; labour: number; tasks: Line[]; stock: Line[] }
/** Labour tasks at cost add up to the labour on the quote; other items, such as waste disposal, are listed with them. */
export function sheetRooms(rooms: Room[], lines: Line[]): SheetRoom[] {
  const of = (own: Line[], ...c: Category[]) => own.filter((l) => c.includes(l.category) && l.kind !== "agreed");
  return rooms.map((room) => {
    const own = lines.filter((l) => l.roomId === room.id);
    return { room, labour: r2(of(own, "Labour").reduce((t, l) => t + l.cost, 0)), tasks: of(own, "Labour", "Other"), stock: of(own, "Materials", "Consumables") };
  });
}

const isCovering = (l: Line) => l.kind === "material" || l.kind === "order";
/** "Warehouse" for local stock, otherwise the supplier of the product chosen from a price list. Blank for products typed by hand. */
export function stockSupplier(r: Room, l: Line, suppliers: ReadonlyMap<string, string>): string {
  if (isCovering(l) && r.stock) return "Warehouse";
  const id = isCovering(l) ? r.productId : l.task === "Underlay" ? r.underlayId : l.task === "Stair Nosings" ? r.stairs.nosingId : null;
  return (id && suppliers.get(id)) || "";
}
export function supplierMap(products: { id: string; supplier: string; source: string }[], sources: { name: string; supplier: string }[]): Map<string, string> {
  const bySource = new Map(sources.map((s) => [s.name, s.supplier || s.name]));
  return new Map(products.map((p) => [p.id, p.supplier || bySource.get(p.source) || p.source]));
}
/** Whole tiles or roll length, when the waste is the one SurveyPad worked out. */
export function stockNote(r: Room, l: Line): string {
  if (l.kind !== "material") return "";
  const w = suggestWaste(r);
  return w?.units && l.wastePct === w.pct ? `About ${w.units}` : "";
}

export interface StockItem { name: string; category: Category; unit: string; costRate: number; supplier: string; quantity: number; cost: number }
/** The same item added up across the rooms; materials first, then consumables, each by cost. */
export function stockSummary(rooms: SheetRoom[], suppliers: ReadonlyMap<string, string>): StockItem[] {
  const items = new Map<string, StockItem>();
  for (const { room, stock } of rooms) for (const l of stock) {
    const product = isCovering(l) || l.task === "Underlay" || l.task === "Stair Nosings" ? l.product : "", supplier = stockSupplier(room, l, suppliers);
    const key = [l.task, product, l.unit, l.costRate, supplier].join("|"), quantity = l.quantity * (1 + l.wastePct / 100), old = items.get(key);
    if (old) { old.quantity += quantity; old.cost = r2(old.cost + l.cost); }
    else items.set(key, { name: lineTitle({ task: l.task, product }), category: l.category, unit: l.unit, costRate: l.costRate, supplier, quantity, cost: l.cost });
  }
  const order = (c: Category) => (c === "Materials" ? 0 : 1);
  return [...items.values()].sort((a, b) => order(a.category) - order(b.category) || b.cost - a.cost);
}
export const stockQuantity = (e: StockItem) => `${+e.quantity.toFixed(2)} ${unitText(e.unit)}`.trim();
export const stockTotal = (c: Costing) => r2(c.categories.Materials.cost + c.categories.Consumables.cost);

/* ---- how the fitters are paid ---- */

/** The lead fitter, then the team: names are split at commas, "and", "&", "/" or new lines. */
export function fitterNames(s: Pick<SheetsData, "leadFitter" | "team">): string[] {
  const seen = new Set<string>();
  return `${s.leadFitter},${s.team}`.split(/,|;|\/|&|\n|\band\b/i).map((x) => x.trim())
    .filter((x) => { const k = x.toLowerCase(); if (!x || seen.has(k)) return false; seen.add(k); return true; });
}
export const payKey = (name: string) => name.toLowerCase();
export const pricedTotal = (rooms: Room[], s: SheetsData) => (s.pricedBy === "job" ? num(s.jobPrice) : r2(rooms.reduce((t, r) => t + num(s.rooms[r.id]), 0)));
/** Priced by room with a different price for each fitter: the price of every room is shared out. */
export const splitsRooms = (s: SheetsData) => s.pay === "priced" && s.pricedBy === "room" && s.split === "diff";
export function roomSplit(r: Room, s: SheetsData) {
  const total = num(s.rooms[r.id]), values = fitterNames(s).map((n) => s.roomFitterPay[r.id]?.[payKey(n)] ?? null), given = r2(values.reduce<number>((t, v) => t + (v ?? 0), 0));
  return { total, values, given, left: r2(total - given) };
}
export function fitterSplit(rooms: Room[], s: SheetsData) {
  const names = fitterNames(s), total = pricedTotal(rooms, s), byRoom = splitsRooms(s), splits = byRoom ? rooms.map((r) => roomSplit(r, s)) : [];
  const each = names.map((name, i) => {
    const own = s.fitterPay[payKey(name)] ?? null;
    return byRoom ? { name, amount: r2(splits.reduce((t, x) => t + (x.values[i] ?? 0), 0)), set: true } : { name, amount: num(own), set: own !== null };
  });
  const given = r2(each.reduce((t, x) => t + x.amount, 0));
  return { names, total, each, given, left: r2(total - given), diff: s.split === "diff", byRoom };
}
/** When only one fitter is left without a price, they get the balance. */
export function fillBalance(names: string[], pay: Record<string, number | null>, total: number): Record<string, number | null> {
  const blank = names.filter((n) => pay[payKey(n)] == null), left = r2(total - names.reduce((t, n) => t + num(pay[payKey(n)]), 0));
  return blank.length === 1 && left > 0 ? { ...pay, [payKey(blank[0]!)]: left } : pay;
}

/** What still stops the sheets from being finalised. */
export function sheetIssues(rooms: Room[], s: SheetsData, quote: DocQuote | null): string[] {
  const out: string[] = [];
  if (!quote || quote.status === "draft") out.push("The quote has not been sent yet.");
  else if (quote.status !== "accepted") out.push("The client hasn't accepted the quote yet. Please record it with Quote accepted on the Customer quote tab once it is accepted.");
  if (!rooms.length) out.push("There are no rooms on the survey.");
  if (s.pay !== "priced") return out;
  if (s.pricedBy === "job" && !(num(s.jobPrice) > 0)) out.push("Enter the fixed price for the whole job.");
  if (s.pricedBy === "room") {
    const missing = rooms.filter((r) => !(num(s.rooms[r.id]) > 0)).map((r) => r.name);
    if (missing.length) out.push(`Enter a fixed price for ${missing.join(", ")}.`);
  }
  const f = fitterSplit(rooms, s);
  if (!f.names.length) out.push("Name the lead fitter and the fitting team, so the price can be shown for each fitter.");
  else if (f.byRoom) {
    const off = rooms.filter((r) => num(s.rooms[r.id]) > 0 && Math.abs(roomSplit(r, s).left) >= 0.005).map((r) => r.name);
    if (off.length) out.push(`Split the price between the fitters for ${off.join(", ")}.`);
  } else if (f.diff && f.total > 0 && Math.abs(f.left) >= 0.005)
    out.push(f.left > 0 ? `Split the fixed price between the fitters: ${gbp(f.left)} still to allocate.` : `The fitters' prices add up to ${gbp(-f.left)} more than the fixed price.`);
  return out;
}

/* ---- days on site ---- */

/* Days are plain dates ("2026-12-17"): noon UTC keeps them clear of every clock change. */
const at = (d: string) => new Date(`${d}T12:00:00Z`), iso = (d: Date) => d.toISOString().slice(0, 10);
const isOff = (d: Date, hols: Holidays) => d.getUTCDay() % 6 === 0 || hols.has(iso(d));
const next = (d: Date) => d.setUTCDate(d.getUTCDate() + 1);
/** Working days from the first fitting day: weekends and bank holidays are skipped. */
export function fittingEnd(start: string, days: number, hols: Holidays): string {
  const d = at(start);
  while (isOff(d, hols)) next(d);
  for (let n = 1; n < days;) { next(d); if (!isOff(d, hols)) n++; }
  return iso(d);
}
/** Working days from the start date to the completion date, both included. Null until both are known. */
export function scheduledDays(s: Pick<SheetsData, "fitDate" | "endDate">, hols: Holidays): number | null {
  if (!s.fitDate || !s.endDate || s.endDate < s.fitDate) return null;
  let n = 0;
  for (const d = at(s.fitDate), end = at(s.endDate); d <= end; next(d)) if (!isOff(d, hols)) n++;
  return n;
}
const show = (d: string, options: Intl.DateTimeFormatOptions) => (d ? at(d).toLocaleDateString("en-GB", { timeZone: "UTC", ...options }) : "");
/** "Thu-17-Dec-26" */
export const sheetDay = (d: string) => show(d, { weekday: "short", day: "2-digit", month: "short", year: "2-digit" }).replace(/,/g, "").replace(/ /g, "-");
export const longDay = (d: string) => show(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
/** "17 Dec 2026" */
export const plainDay = (d: string) => show(d, { day: "2-digit", month: "short", year: "numeric" });

export const sheetName = (kind: "job" | "stock") => (kind === "job" ? "Job Sheet" : "Stock Sheet");
export function sheetEmail(j: DocJob, s: SheetsData, kind: "job" | "stock", rooms: Room[], costing: Costing, hols: Holidays, company: { name: string; phone: string }): { subject: string; body: string } {
  const what = kind === "job" ? "job sheet" : "stock sheet", days = scheduledDays(s, hols), n = fitterNames(s).length, many = (v: number, one: string) => `${v} ${one}${v === 1 ? "" : "s"}`;
  const lines = [
    "Hello,", "",
    `Please find attached the ${what} for ${docProject(j)} (${j.clientName}), Crown job ${sheetNo(j, s)}.`, "",
    s.fitDate ? `Start date (on-site): ${sheetDay(s.fitDate)}${s.endDate ? `, completion ${sheetDay(s.endDate)}` : ""}` : "",
    days ? `Scheduled days on site: ${days}${n ? ` with ${many(n, "fitter")}` : ""}` : `Estimated duration: ${many(costing.days, "day")} with ${many(costing.fitters, "fitter")}`,
    kind === "job" && s.pay === "priced" ? `Priced Work: ${gbp(pricedTotal(rooms, s))} for the job, as on the sheet.` : "",
    "", "Kind regards,", "", j.surveyorName ?? "", company.name, company.phone,
  ];
  return { subject: `${company.name} ${what} ${sheetNo(j, s)}: ${docProject(j)}`, body: lines.filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n") };
}
