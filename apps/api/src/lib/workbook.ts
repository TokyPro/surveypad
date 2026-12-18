import { randomUUID } from "node:crypto";
import {
  AUTOMATIC_TASKS, baseFinish, baseMaterial, CATEGORIES, LATEX_CARPET, LATEX_VINYL, materialFromText, materialName, PRICE_UNITS, PRICE_USE_KEYS, PRICE_USE_UNITS, PRICE_USES,
  TEMPLATE_FIELDS, TEMPLATE_PER,
  type Category, type FixedPrices, type Material, type PriceList, type Rate, type TemplateDetails, type TemplateField, type TemplateValue,
} from "@surveypad/engine";
import { rateImportRowSchema } from "./dto.js";
import { badRequest } from "./errors.js";
import type { Stock } from "./library.js";
import { readBook, writeBook, type Book, type Cell, type RowStyle, type SheetOut } from "./xlsx.js";

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const text = (v: unknown) => String(v ?? "").trim();
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
/** A figure typed with or without £ and thousands commas. */
const figure = (v: unknown): number | null => {
  const n = parseFloat(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

/** The first sheet with a given heading in its first twenty rows, its columns in any order. */
function findTable(book: Book, heading: string) {
  for (const { sheet, rows } of book) {
    const head = rows.slice(0, 20).findIndex((r) => r.some((c) => norm(c) === norm(heading)));
    if (head < 0) continue;
    const heads = rows[head]!.map(norm), col = (start: string) => heads.findIndex((h) => h.startsWith(start));
    return { sheet, col, rows: rows.slice(head + 1).map((r, i) => ({ n: head + i + 2, r, cell: (c: number) => (c < 0 ? "" : text(r[c])) })) };
  }
  return null;
}

/** A row left out, with what it said when it can still be put right by hand. */
export interface Skipped<T = Record<string, string>> { where: string; name: string; why: string; raw?: T }

/* ---- task rates ---- */

/** Rows in this section of Crown's workbook hold the price charged to the client, not a cost. */
const SELL_SECTION = /^LABOUR RATES \(Unspecified/i;
/** Task names used in earlier workbooks. */
const TASK_RENAMED: Record<string, string> = {
  "Move Furniture": "Move Furniture or Appliances",
  "Surface DPM membrane (material)": "Epoxy resin DPM membrane (F77)",
  "Wood Gripper / Concrete Gripper (per strip)": "Wood Gripper / Concrete Gripper (per 1.52m strip)",
  "Threshold Cover Strip": "Threshold Cover Strip (per 2.7m strip)",
  "Stair Nosings - Aluminium": "Stair Nosings",
  "Stair Angles - Install & Fit": "Stair Edge Angles (for open end of step) - Install & Fit",
  "Labour - Average Day Rate STD (6am-6pm)": "Labour - Additional Labour Charges - Day Rate",
  "Labour - Average Price per m2 STD (6am-6pm)": "Labour - Additional Labour Charges - per m2",
  "Labour - Subcontractor Day Rate": "Labour - Subcontractor Charges - Day Rate",
  "Labour - Subcontractor Price per m2 Rate": "Labour - Subcontractor Charges - per m2",
  Primer: "Primer (subfloor sealant)",
  "Latex 3mm for Vinyl / Linoleum": LATEX_VINYL,
  "Latex 3mm for Carpet / Carpet Tile Skim Coat": LATEX_CARPET,
  "Latex - Flexible Smoothing Compound Subfloor": "Latex 3mm Flexible Smoothing Compound",
  "Latex - Flexible Wood": "Latex 3mm Flexible Wood Smoothing Compound",
  "Latex - Fast Drying": "Latex 3mm Fast Drying Smoothing Compound",
  "Ardex Ardurapid A45 Repair Mortar & Filler": "Ardex Ardurapid A45 Repair Mortar & Filler - 11kg",
  "Ardex Feather Finish Patching & Smoothing Compound": "Ardex 1mm Feather Finish Patching & Smoothing Compound",
  "Tackifier Adhesive": "Tackifier Adhesive for Loose Lay Carpet Tiles or Vinyl Tiles",
  "SD Adhesive": "SD Adhesive (Static Dissipative or Conductive)",
  "Hybrid Flooring & Contact (pressure sensitive)": "Hybrid Pressure Sensitive Adhesive",
  "Stair Nosings - Other": "Stair Nosings",
  "LVT - Install & Fit on Stairway": "Vinyl Tiles - Install & Fit on Stairway",
  "LVT - Install & Fit": "Vinyl Tiles - Install & Fit",
  "LVT Floorcovering": "Vinyl Tiles Floorcovering",
  "Stair Treads & Risers - Install & Fit - Vinyl or LVT": "Stair Treads & Risers - Install & Fit - Vinyl or Vinyl Tiles",
  "Latex 3mm Smoothing Compound for Vinyl / Linoleum / LVT": LATEX_VINYL,
  "Tackifier Adhesive for Loose Lay Carpet Tiles or LVT": "Tackifier Adhesive for Loose Lay Carpet Tiles or Vinyl Tiles",
  "Gradus T450/T600 2m flexible pvc ramp edge profile": "PVC Ramp Edge Floor Height Transition Strip",
};
const TASK_REMOVED = new Set([
  "Apply Smoothing Compound to Stair Treads", "Flexi Fix Adhesive Stair Nosings", "Labour - Average Day Rate OOH1 (6pm-6am and Sat)",
  "Labour - Average Day Rate OOH2 (Sun & Bank Hols)", "Labour - Average Price per m2 OOH1 (6pm-6am and Sat)", "Labour - Average Price per m2 OOH2 (Sun & Bank Hols)",
  "Latex - Screed for Stair Treads", "Maestri Plastic Collated Ring Coil Nails for Nail Gun (10 pack)", "Plywood Sheets - 6mm for Subfloor", "Primer (5L)",
  "Expansion joint cover (coil)",
]);
/** Floorcoverings that were in the rates workbook before the Materials table. */
const NOW_MATERIALS = new Set([
  "Carpet Tiles Floorcovering", "Carpet Floorcovering", "Vinyl Floorcovering", "Linoleum Floorcovering", "Vinyl Tiles Floorcovering", "Other Floorcovering",
  "Entrance Matting Floorcovering", "Loose Lay Tiles Floorcovering", "Stair Nosings",
]);
const automatic = new Set(AUTOMATIC_TASKS);
const isLatexRate = (r: Rate) => /^LATEX SCREEDS/i.test(r.group) && r.unit === "m2" && r.cost !== null;
const isSpecialAdhesive = (r: Rate) => /^SPECIALIST ADHESIVES/i.test(r.group) && r.cost !== null;
/** The tasks offered under Other tasks or materials. */
const isOfferable = (r: Rate) => !automatic.has(r.task) && !isSpecialAdhesive(r) && !(isLatexRate(r) && r.task !== LATEX_CARPET && r.task !== LATEX_VINYL);

export interface SkippedRate { unit: string; group: string; note: string; category: Category | ""; cost: number | null }
export interface WorkbookRows { rows: Rate[]; problems: string[]; skipped: Skipped<SkippedRate>[]; sheet: string }

/** Reads Crown's rates workbook: any sheet with a "Task or material" heading, its columns in any order. */
export async function readWorkbook(data: Buffer, fileName = "workbook.xlsx"): Promise<WorkbookRows> {
  return ratesOf(await readBook(data, fileName));
}

export function ratesOf(book: Book): WorkbookRows {
  // "Task" and "Basis" head the columns of the CSV files used before.
  const t = findTable(book, "Task or material") ?? findTable(book, "Task");
  if (!t) throw badRequest("no_heading", 'No sheet has a "Task or material" heading');
  const at = { task: t.col("task"), unit: t.col("unit"), category: t.col("category"), cost: t.col("cost"), group: t.col("group"), note: t.col("note"), entered: t.col("entered as") };
  if (at.entered < 0) at.entered = t.col("basis");
  if (at.cost < 0) at.cost = t.col("benchmark");
  if (at.category < 0 || at.cost < 0) throw badRequest("missing_columns", `The "${t.sheet}" sheet needs Category and Cost £ columns`);
  const rows: Rate[] = [], skipped: Skipped<SkippedRate>[] = [], seen = new Set<string>();
  for (const { n, cell } of t.rows) {
    const typed = cell(at.task), task = TASK_RENAMED[typed] ?? typed;
    if (!task) continue;
    const skip = (why: string, raw?: SkippedRate) => skipped.push({ where: `Row ${n}`, name: task.slice(0, 200), why, raw });
    if (NOW_MATERIALS.has(task)) { skip("now in the Materials table on the Rates tab"); continue; }
    if (TASK_REMOVED.has(task)) { skip("no longer used in SurveyPad"); continue; }
    if (seen.has(norm(task))) { skip("appears twice, the first is used"); continue; }
    const category = CATEGORIES.find((c) => norm(c) === norm(cell(at.category)));
    const typedCost = cell(at.cost).replace(/[£,\s]/g, ""), perJob = !typedCost || /perjob|bespoke/i.test(typedCost), cost = perJob ? null : Number(typedCost);
    const group = cell(at.group), unit = cell(at.unit) || "m2", note = cell(at.note);
    const parsed = rateImportRowSchema.safeParse({
      task, unit, category, cost, basis: !perJob && (SELL_SECTION.test(group) || /sell/i.test(cell(at.entered))) ? "sell" : "cost", group, note,
    });
    if (parsed.success) { seen.add(norm(task)); rows.push(parsed.data); continue; }
    const badCost = cost !== null && !(cost >= 0 && cost <= 1_000_000);
    const raw = { unit: unit.slice(0, 40), group: group.slice(0, 200), note: note.slice(0, 1000), category: category ?? "" as const, cost: badCost ? null : cost };
    if (!category) skip(`category must be ${CATEGORIES.join(", ")}`, raw);
    else if (badCost) skip("the cost isn't a positive number", raw);
    else skip("the name, unit, group or note is too long");
  }
  if (!rows.length) throw badRequest("empty_workbook", "No usable rows were found under the headings");
  return { rows, skipped, sheet: t.sheet, problems: skipped.map((s) => `${s.where}, ${s.name}: ${s.why}`) };
}

function usedIn(r: Rate): string {
  if (automatic.has(r.task)) return "Automatic: added from the survey";
  if (isLatexRate(r)) return "Latex product list (step 4) only, replacing the standard latex";
  if (isSpecialAdhesive(r)) return "Specialist adhesive list (step 5) only, replacing the standard adhesive";
  return "Only if added under Other tasks or materials";
}
export function ratesWorkbook(rates: Rate[]): Buffer {
  // Only written when a price charged to the client couldn't be told from its group.
  const entered = rates.some((r) => r.basis === "sell" && !SELL_SECTION.test(r.group));
  return writeBook([{
    name: "Rates", widths: [48, 8, 14, 14, 30, 50, 44, ...(entered ? [12] : [])],
    rows: [
      ["Task or material", "Unit", "Category", "Cost £", "Group", "Note", "Used in SurveyPad", ...(entered ? ["Entered as"] : [])],
      ...rates.map((r): Cell[] => [r.task, r.unit, r.category, r.cost ?? "Per job", r.group, r.note, usedIn(r), ...(entered ? [r.basis] : [])]),
    ],
    styles: [1, ...rates.map((r): RowStyle => (automatic.has(r.task) ? 2 : 3))],
  }]);
}

/* ---- products of a price source ---- */

export interface ProductRow { name: string; finish: string; cost: number; unit: string; supplier: string; maker: string }
export interface SkippedProduct { cost: number | null; finish: string; unit: string; supplier: string; maker: string }

/** A nosing is priced each, per metre, or per length supplied ("3.22", "3.22m", "3220mm"). */
export function nosingUnit(v: unknown): string | null {
  const t = norm(v);
  if (t === "" || /^(each|ea|per nosing|nosing|unit|item|pc|piece)s?$/.test(t)) return "each";
  if (/^(m|metre|meter|lm|lin|per m|per metre|\/m)\b/.test(t)) return "m";
  const m = /^(\d+(?:\.\d+)?)\s*(mm|cm|m|metres?|meters?)?\b/.exec(t);
  if (!m) return null;
  let n = parseFloat(m[1]!);
  if (m[2] === "mm" || (!m[2] && n >= 100)) n /= 1000;
  else if (m[2] === "cm") n /= 100;
  return n >= 0.3 && n <= 12 ? `${Number(n.toFixed(3))} m length` : null;
}
const isNosing = (materials: Material[], finish: string) => baseMaterial(materials, finish) === "nosing";
export const productUnit = (materials: Material[], finish: string, unit: unknown) => (isNosing(materials, finish) ? nosingUnit(unit) ?? "each" : "m2");

export function productsOf(book: Book, materials: Material[], supplier: string) {
  const t = findTable(book, "Product");
  const at = t && { name: t.col("product"), finish: t.col("finish"), cost: t.col("cost"), supplier: t.col("supplier"), unit: t.col("unit"), maker: t.col("manufacturer") };
  if (!t || !at || at.finish < 0 || at.cost < 0)
    throw badRequest("no_heading", "That file isn't laid out like the template: it needs Product, Finish and Cost £ columns. Download the template, put the supplier's prices in its columns and upload it again.");
  const rows: ProductRow[] = [], skipped: Skipped<SkippedProduct>[] = [], seen = new Set<string>();
  for (const { n, cell } of t.rows) {
    const name = cell(at.name).slice(0, 200);
    if (!name) continue;
    const finish = materialFromText(materials, cell(at.finish)), cost = figure(cell(at.cost)), good = cost !== null && cost >= 0 && cost <= 1_000_000;
    const raw: SkippedProduct = { cost: good ? r2(cost) : null, finish: finish ?? "", unit: cell(at.unit).slice(0, 40), supplier: (cell(at.supplier) || supplier).slice(0, 120), maker: cell(at.maker).slice(0, 120) };
    const why = seen.has(norm(name)) ? "appears twice; the first one is used" : !finish ? "finish not recognised" : !good ? "cost isn't a number" : "";
    if (why || !finish || !good) { skipped.push({ where: `Row ${n}`, name, why, raw: seen.has(norm(name)) ? undefined : raw }); continue; }
    seen.add(norm(name));
    rows.push({ name, finish, cost: r2(cost), unit: productUnit(materials, finish, raw.unit), supplier: raw.supplier, maker: raw.maker });
  }
  if (!rows.length && !skipped.some((s) => s.raw)) throw badRequest("empty_workbook", "No usable rows found under the headings.");
  return { rows, skipped, sheet: t.sheet };
}

export function productsWorkbook(rows: ProductRow[], materials: Material[]): Buffer {
  return writeBook([{
    name: "Products", widths: [56, 20, 22, 24, 22, 22],
    rows: [
      ["Product", "Finish", "Cost £ per m² (nosings: per unit)", "Supplier", "Unit (nosings: each, m, or length in m e.g. 3.22)", "Manufacturer"],
      ...rows.map((p): Cell[] => {
        const length = parseFloat(p.unit);
        return [p.name, materialName(materials, p.finish), p.cost, p.supplier, isNosing(materials, p.finish) ? (Number.isFinite(length) ? length : p.unit) : "", p.maker];
      }),
    ],
  }]);
}

/* ---- local warehouse stock ---- */

export function stockOf(book: Book, materials: Material[]) {
  const t = findTable(book, "Product");
  if (!t) throw badRequest("no_heading", "That workbook isn't laid out like the stock template. Download the template and use its columns.");
  const at = { name: t.col("product"), finish: t.col("finish"), qty: t.col("quantity"), price: t.col("cost"), warehouse: t.col("warehouse"), notes: t.col("notes") };
  if (at.finish < 0 || at.qty < 0) throw badRequest("missing_columns", "The stock list needs Finish and Quantity in stock columns, as in the template.");
  const items: Stock["items"] = [], skipped: string[] = [];
  for (const { cell } of t.rows) {
    const name = cell(at.name).slice(0, 250);
    if (!name) continue;
    const ftype = materialFromText(materials, cell(at.finish)), qty = figure(cell(at.qty)), price = figure(cell(at.price));
    if (!ftype || !qty || qty <= 0 || qty > 1_000_000) { skipped.push(name); continue; }
    items.push({ id: `stk_${randomUUID()}`, name, ftype, qty, price: price && price > 0 && price <= 1_000_000 ? price : null, warehouse: cell(at.warehouse).slice(0, 120), notes: cell(at.notes).slice(0, 500) });
  }
  if (!items.length) throw badRequest("empty_workbook", "No stock rows found: each row needs a product, a finish and a quantity in m².");
  if (items.length > 5000) throw badRequest("sheet_too_big", "A stock list can have 5,000 products at most.");
  return { items, skipped };
}
export function stockWorkbook(items: Stock["items"], materials: Material[]): Buffer {
  return writeBook([{
    name: "Stock", widths: [48, 18, 22, 22, 16, 30],
    rows: [
      ["Product", "Finish", "Quantity in stock (m²)", "Cost £ per m² (optional)", "Warehouse", "Notes"],
      ...items.map((x): Cell[] => [x.name, materialName(materials, x.ftype), x.qty, x.price, x.warehouse, x.notes]),
    ],
  }]);
}

/* ---- fixed price room templates ---- */

export interface FixedTemplate { name: string; client: string; room: FixedPrices; stairs: FixedPrices | null; details: TemplateDetails }
const pricesOf = (v: Record<string, TemplateValue>): FixedPrices =>
  Object.fromEntries(CATEGORIES.map((c) => [c, Number(v[`fix.${c}`]) || 0])) as FixedPrices;
/** A template can only be used once its rooms have a price. */
export const hasPrice = (p: FixedPrices | null) => !!p && CATEGORIES.some((c) => p[c] > 0);

/** A value of the workbook as SurveyPad keeps it, or what it should have been. */
function readValue(f: TemplateField, v: string, materials: Material[], rates: Rate[]): { value: TemplateValue } | { should: string } {
  const named = (list: string[]) => list.find((x) => norm(x) === norm(v));
  switch (f.type) {
    case "yn": return /^(y|yes|true|1)$/i.test(v) ? { value: true } : /^(n|no|false|0)$/i.test(v) ? { value: false } : { should: "Yes or No" };
    case "num": {
      const n = figure(v);
      if (n === null || n < 0 || n > 1_000_000) return { should: "a number" };
      // Percentages typed as Excel percentages arrive as fractions (100% = 1).
      const part = (f.key === "repairPct" && n <= 1) || (f.key === "latexAdj" && n <= 5) || (f.key === "waste" && n < 1);
      return { value: n > 0 && part ? r2(n * 100) : n };
    }
    case "pick": {
      const key = Object.entries(f.options!).find(([k, l]) => norm(l) === norm(v) || norm(k) === norm(v))?.[0];
      return key ? { value: key } : { should: "one of the drop-down choices" };
    }
    case "finish": {
      const key = materialFromText(materials, v);
      return key && baseFinish(materials, key) ? { value: key } : { should: "a finish on the Materials table" };
    }
    case "latex": case "spec": {
      const task = named(rates.filter(f.type === "latex" ? isLatexRate : isSpecialAdhesive).map((r) => r.task));
      return task ? { value: task } : { should: `a ${f.type === "latex" ? "latex product" : "specialist adhesive"} in the Rates workbook` };
    }
    default: return { value: v.slice(0, 4000) };
  }
}

const sheetReader = (rows: unknown[][]) => ({
  at: (label: string) => rows.findIndex((r) => norm(r[0]) === norm(label)),
  cell: (i: number, c: number) => (i < 0 ? "" : text(rows[i]?.[c])),
});

/** Every sheet with a "Template name" row and the Field | Room | Stairway table is one template. */
export function templatesOf(book: Book, materials: Material[], rates: Rate[]) {
  const items: FixedTemplate[] = [], warnings: string[] = [];
  for (const { rows } of book) {
    const { at, cell } = sheetReader(rows), name = cell(at("Template name"), 1).slice(0, 200);
    if (at("Field") < 0 || !name) continue;
    const warn = (m: string) => warnings.push(`${name}: ${m}`);
    const details: TemplateDetails = { desc: cell(at("Description"), 1).slice(0, 1000), quoteText: cell(at("Quote text"), 1).slice(0, 4000), room: {}, stair: {}, tasks: [] };
    for (const f of TEMPLATE_FIELDS) {
      const i = at(f.label);
      for (const [part, c, label] of [["room", 1, "Room"], ["stair", 2, "Stairway"]] as const) {
        const v = cell(i, c);
        if (!v) continue;
        if (f.on !== "both" && f.on !== part) { warn(`${f.label} is only for ${f.on === "room" ? "rooms" : "stairways"}, so the ${label} value was left out.`); continue; }
        const got = readValue(f, v, materials, rates);
        if ("should" in got) warn(`${f.label} (${label}): "${v.slice(0, 80)}" isn't ${got.should}, so it was left out.`);
        else details[part][f.key] = got.value;
      }
    }
    const first = at("Task or material"), offered = rates.filter(isOfferable);
    for (let i = first + 1; first >= 0 && i < rows.length && details.tasks.length < 100; i++) {
      const typed = cell(i, 0);
      if (!typed) continue;
      const rate = offered.find((r) => norm(r.task) === norm(typed)), where = norm(cell(i, 1)), on = where.startsWith("stair") ? "stair" : where.startsWith("both") ? "both" : "room";
      const typedQty = cell(i, 2), per = (Object.keys(TEMPLATE_PER) as (keyof typeof TEMPLATE_PER)[]).find((k) => norm(TEMPLATE_PER[k]) === norm(typedQty)) ?? "", qty = figure(typedQty);
      if (!rate) { warn(`task "${typed.slice(0, 80)}" isn't one of the Other tasks or materials in the Rates workbook, so it was left out.`); continue; }
      if (per && on !== "room") { warn(`${rate.task}: Floor area and Perimeter only work for rooms. Give stairways a number.`); continue; }
      if (!per && !(qty && qty > 0 && qty <= 1_000_000)) { warn(`${rate.task}: the quantity "${typedQty.slice(0, 40)}" isn't a number, Floor area or Perimeter, so the task was left out.`); continue; }
      const own = figure(cell(i, 4)), cost = own !== null && own >= 0 && own <= 1_000_000 ? own : null;
      if (rate.cost === null && !cost) warn(`${rate.task} is priced per job: give it a Cost £, or the surveyor will need to.`);
      details.tasks.push({ task: rate.task, for: on, qty: per ? 0 : qty!, per, product: cell(i, 3).slice(0, 300), rate: cost });
    }
    const room = pricesOf(details.room), stairs = pricesOf(details.stair);
    if (!hasPrice(room)) warn("no fixed prices for rooms. Enter Fixed price – Materials, Labour and Consumables before the template can be used.");
    if (items.some((o) => norm(o.name) === norm(name))) warn("another sheet has the same template name; only the first is used.");
    else items.push({ name, client: cell(at("Client"), 1).slice(0, 200), room, stairs: hasPrice(stairs) ? stairs : null, details });
  }
  if (!items.length) throw badRequest("no_templates", 'No templates found. Each template sheet needs its name next to "Template name" and the Field | Room | Stairway table.');
  if (items.length > 100) throw badRequest("too_many", "A workbook can hold 100 templates at most.");
  return { items, warnings };
}

function showValue(f: TemplateField, v: TemplateValue | undefined, materials: Material[]): Cell {
  if (v === undefined || v === "") return "";
  if (f.type === "yn") return v ? "Yes" : "No";
  if (f.type === "pick") return f.options![String(v)] ?? String(v);
  if (f.type === "finish") return materialName(materials, String(v));
  return typeof v === "boolean" ? String(v) : v;
}
/** What each field accepts, as the workbook tells it. */
const choices = (f: TemplateField) => [f.note, f.options && `Choose: ${Object.values(f.options).join(" | ")}`].filter(Boolean).join(" ");

export function templatesWorkbook(list: FixedTemplate[], materials: Material[]): Buffer {
  const blank: FixedTemplate = { name: "", client: "", room: pricesOf({}), stairs: null, details: { desc: "", quoteText: "", room: {}, stair: {}, tasks: [] } };
  return writeBook((list.length ? list : [blank]).map((t): SheetOut => {
    // A template made by hand only has its prices.
    const parts = { room: { ...fixedValues(t.room), ...t.details.room }, stair: { ...fixedValues(t.stairs), ...t.details.stair } };
    const rows: Cell[][] = [
      ["Template name", t.name], ["Client", t.client], ["Description", t.details.desc], ["Quote text", t.details.quoteText], [],
      ["Field", "Room", "Stairway", "Notes"],
      ...TEMPLATE_FIELDS.map((f): Cell[] => [f.label, showValue(f, parts.room[f.key], materials), showValue(f, parts.stair[f.key], materials), choices(f)]),
      [],
      ["Task or material", "For (Room, Stairway or Both)", "Quantity (a number, Floor area or Perimeter)", "Product or description", "Cost £ (tasks priced per job)"],
      ...t.details.tasks.map((x): Cell[] => [x.task, x.for === "stair" ? "Stairway" : x.for === "both" ? "Both" : "Room", x.per ? TEMPLATE_PER[x.per] : x.qty, x.product, x.rate]),
    ];
    const bold = new Set([5, 7 + TEMPLATE_FIELDS.length]);
    return { name: t.name || "Template", widths: [42, 40, 40, 90, 24], frozen: 0, rows, styles: rows.map((_, i): RowStyle => (bold.has(i) ? 1 : 0)) };
  }));
}
const fixedValues = (p: FixedPrices | null): Record<string, TemplateValue> =>
  p ? Object.fromEntries(CATEGORIES.filter((c) => p[c] > 0).map((c) => [`fix.${c}`, p[c]])) : {};

/* ---- client price lists ---- */

const UNITS: [RegExp, "m2" | "m" | "each" | "step"][] = [
  [/^(m2|sqm|sq m|m sq|square metres?)$/, "m2"], [/^(m|lm|lin m|linear metres?|metres?|per lm)$/, "m"], [/^(each|unit|no|nr|item)$/, "each"], [/^(steps?|per step)$/, "step"],
];
export type ParsedPriceList = Omit<PriceList, "id">;

/** Every sheet with a Code | Description | Unit | Agreed price heading row is one price list. */
export function priceListsOf(book: Book, materials: Material[], rates: Rate[]) {
  const items: ParsedPriceList[] = [], warnings: string[] = [];
  for (const { sheet, rows } of book) {
    const { at, cell } = sheetReader(rows), head = at("Code");
    if (head < 0 || !/agreed price/i.test(cell(head, 3))) continue;
    const client = cell(at("Client"), 1).slice(0, 200);
    if (!client) {
      if (rows.slice(head + 1).some((r) => text(r[0]))) warnings.push(`${sheet}: no client name next to "Client", so this price list was left out.`);
      continue;
    }
    const warn = (m: string) => warnings.push(`${client} price list: ${m}`), list: PriceList["items"] = [];
    for (let i = head + 1; i < rows.length && list.length < 2000; i++) {
      const code = cell(i, 0).slice(0, 60), desc = cell(i, 1).slice(0, 1000);
      if (!code && !desc) continue;
      const tag = code || desc.slice(0, 30), unitText = norm(cell(i, 2)).replace(/[²2]$/, "2"), unit = UNITS.find(([re]) => re.test(unitText))?.[1];
      const price = figure(cell(i, 3)), mat = figure(cell(i, 4)), waste = figure(cell(i, 5)), useText = cell(i, 6);
      const use = PRICE_USE_KEYS.find((k) => norm(PRICE_USES[k]) === norm(useText) || k === norm(useText)) ?? (norm(useText) === "furniture move" ? "furn" : undefined);
      const task = use ? "" : rates.find((r) => norm(r.task) === norm(useText))?.task;
      if (!(price && price > 0 && price <= 1_000_000)) { warn(`${tag} has no agreed price, so it was left out. It will be priced at Crown's price.`); continue; }
      if (!use && !task) { warn(`${tag}: SurveyPad use "${useText.slice(0, 80)}" isn't one of the uses or a task in the Rates workbook, so it was left out.`); continue; }
      if (!unit) { warn(`${tag}: unit "${cell(i, 2).slice(0, 40)}" isn't m², m, each or step, so it was left out.`); continue; }
      if (use && !PRICE_USE_UNITS[use].includes(unit)) {
        warn(`${tag}: ${PRICE_USES[use]} can't be priced per ${PRICE_UNITS[unit]} (use ${PRICE_USE_UNITS[use].map((u) => PRICE_UNITS[u]).join(" or ")}), so it was left out.`);
        continue;
      }
      let ftype = "";
      if (use === "floor") {
        const key = materialFromText(materials, cell(i, 7));
        if (!key || !baseFinish(materials, key)) { warn(`${tag}: floor finish type "${cell(i, 7).slice(0, 60)}" isn't on the Materials table, so it was left out.`); continue; }
        ftype = key;
      }
      if (list.some((x) => x.code === tag.slice(0, 60))) { warn(`${tag} appears twice; the first is used.`); continue; }
      list.push({
        code: code || desc.slice(0, 20), desc, unit, price, mat: mat && mat > 0 ? mat : "", waste: waste === null || waste < 0 ? "" : waste > 0 && waste < 1 ? r2(waste * 100) : waste,
        use: use ?? "task", task: task ?? "", ftype,
      });
    }
    const name = (cell(at("Template name"), 1) || client).slice(0, 200);
    if (items.some((o) => norm(o.name) === norm(name))) warnings.push(`${name}: two price lists with this name; only the first is used.`);
    else items.push({ name, client, rebate: Math.min(100, Math.max(0, figure(cell(at("Rebate %"), 1)) ?? 0)), items: list });
  }
  if (!items.length) throw badRequest("no_price_lists", 'No price lists found. Each price list sheet needs "Client" and the Code | Description | Unit | Agreed price heading row.');
  return { items, warnings };
}

export function priceListsWorkbook(lists: PriceList[], materials: Material[]): Buffer {
  const blank: PriceList = { id: "", name: "", client: "", rebate: 0, items: [] };
  return writeBook((lists.length ? lists : [blank]).map((l): SheetOut => ({
    name: l.name || "Price list", widths: [16, 70, 10, 18, 18, 10, 34, 24], frozen: 0,
    rows: [
      ["Template name", l.name], ["Client", l.client], ["Rebate %", l.rebate], [],
      ["Code", "Description", "Unit", "Agreed price £ (ex VAT)", "Material cost £", "Waste %", "SurveyPad use", "Floor finish type"],
      ...l.items.map((x): Cell[] => [x.code, x.desc, x.unit, x.price, x.mat, x.waste, x.use === "task" ? x.task : PRICE_USES[x.use], x.ftype && materialName(materials, x.ftype)]),
    ],
    styles: [0, 0, 0, 0, 1],
  })));
}
export const sortByLabel = <T extends { name: string; client: string }>(list: T[]) =>
  [...list].sort((a, b) => byName(`${a.client ? `${a.client} · ` : ""}${a.name}`, `${b.client ? `${b.client} · ` : ""}${b.name}`));
export { norm as normName, byName };
