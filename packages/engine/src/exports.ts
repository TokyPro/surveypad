import { r2 } from "./money.js";
import type { Line, Priced } from "./pricing.js";

export const ACUMATICA_FORMATS = {
  A: "Total, lines as notes", B: "Total only", C: "Labour and materials", E: "Detail, every line",
  F: "By area", G: "By area, products and tasks", H: "By area, products", budget: "Project cost budget",
} as const;
export type AcumaticaFormat = keyof typeof ACUMATICA_FORMATS;
export interface Table { head: string[]; rows: string[][] }

const ACCOUNT = ["70", "", "BUDREVWIP", "STANDARD"];
const HEAD = ["Description", "Quantity", "Unit Price", "Ext. Price", "Project Task", "Cost Account Group", "Revenue Account Group", "Tax Category"];
const NOTE_HEAD = ["Description", "Note Text", ...HEAD.slice(1)];
const money = (v: number) => r2(v).toFixed(2);

export function acumatica(p: Priced, f: AcumaticaFormat): Table {
  if (f === "budget") return {
    head: ["Project Task", "Inventory ID", "Account Group", "Description", "Original Budgeted Quantity", "UOM", "Unit Rate", "Original Budgeted Amount"],
    rows: p.costing.budget.map((b) => [b.task, b.inventory, b.account, b.description, "1", "EACH", money(b.amount), money(b.amount)]),
  };
  const external = p.lines.some((l) => l.kind === "external");
  const lines = external ? p.lines.filter((l) => l.kind === "external") : p.lines, c = p.costing.categories;
  const describe = (l: Line) => (external ? l.task : `${l.room} - ${l.task}${l.product && !l.task.startsWith(l.product) ? ` - ${l.product}` : ""}`);
  const total = ["Quotation Total", "", "", money(p.subtotal), ...ACCOUNT];
  if (f === "A") return { head: HEAD, rows: [total, ...lines.map((l) => [describe(l), "", "", "", ...ACCOUNT])] };
  if (f === "B") return { head: HEAD, rows: [total] };
  if (f === "C") return {
    head: HEAD,
    rows: [
      ["Materials", "", "", money(c.Materials.sell + c.Consumables.sell), ...ACCOUNT],
      ["Labour", "", "", money(c.Labour.sell + c.Other.sell), ...ACCOUNT],
    ],
  };
  if (external) return { head: NOTE_HEAD, rows: lines.map((l) => [l.task, "", "1", money(l.sell), money(l.sell), ...ACCOUNT]) };
  if (f === "E") return { head: HEAD, rows: lines.map((l) => [`${describe(l)} (${l.unit})`, String(l.quantity), money(l.quantity ? l.sell / l.quantity : 0), money(l.sell), ...ACCOUNT]) };
  const label = (r: Priced["rooms"][number]) => (r.count > 1 ? `${r.name} × ${r.count}` : r.name);
  const rooms = p.rooms.map((r) => ({ r, own: lines.filter((l) => l.roomId === r.id) })).filter((x) => x.own.length);
  if (f === "F") return { head: HEAD, rows: rooms.map(({ r }) => [label(r), "", "", money(r.sell), ...ACCOUNT]) };
  const products = (own: Line[]) => [...new Set(own.map((l) => l.product).filter(Boolean))].join(", ");
  return {
    head: NOTE_HEAD,
    rows: rooms.map(({ r, own }) => [
      label(r), f === "G" ? `${products(own)}\n(${own.map((l) => l.task).join(", ")})` : products(own), "", "", money(r.sell), ...ACCOUNT,
    ]),
  };
}

/** Text starting with = + - @ gets a leading quote, so a client's wording can't run as a formula in Excel. */
export function toCsv(t: Table): string {
  const cell = (v: string) => {
    const s = /^[=+@\t\r]|^-(?![\d.]+$)/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.head, ...t.rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
