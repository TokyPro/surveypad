import { CATEGORIES, ZONE, gbp, type Costing, type Line, type Priced, type Pricing, type Settings } from "@surveypad/engine";
import { YELLOW, company, dmy, sheet, type TextStyle } from "./pdf.js";

export interface PricingDocument {
  reference: string;
  client: string;
  place: string;
  /** Who prepared it, and whether the quote was sent or accepted. */
  about: string;
  date: Date;
  priced: Priced;
  pricing: Pricing;
  settings: Settings;
  approved: boolean;
}
type Column = [heading: string, width: number, align?: "right"];
type Row = { cells: string[]; bold?: boolean } | { group: string; total: string };

const STATUS: Record<Costing["status"], string> = { on_target: "On target", below_target: "Below target", approval_required: "Approval required" };
const percent = (v: number) => `${v.toFixed(1)}%`;
export const stamp = (d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: ZONE });

/** The Pricing tab on paper: margin and contribution, every line by room, then the totals. Internal, never for the customer. */
export function pricingPdf(p: PricingDocument): Promise<Buffer> {
  const { text: write, split, fill, rule, logo, addPage, finish } = sheet({ landscape: true, title: `Pricing ${p.reference}` });
  const L = 12, W = 273, BOTTOM = 195, { priced: q, pricing } = p, c = q.costing, grey = "#555555";
  let y = 0;
  const text = (t: string, x: number, style?: TextStyle) => write(t, x, y, style);
  const header = () => {
    fill(L, 10, 120, 10);
    write("Pricing (internal)", L + 2, 17, { size: 15, bold: true, color: YELLOW });
    logo(L + W - 60, 9, 60);
    y = 28;
  };
  const need = (h: number) => {
    if (y + h <= BOTTOM) return false;
    addPage();
    header();
    return true;
  };
  const table = (cols: Column[], rows: Row[]) => {
    const tw = cols.reduce((t, k) => t + k[1], 0);
    const head = () => {
      fill(L, y - 4, tw, 6);
      let x = L;
      for (const [h, w, a] of cols) { text(h, a ? x + w - 1.5 : x + 1.5, { size: 8, bold: true, color: YELLOW, align: a }); x += w; }
      y += 5;
    };
    head();
    for (const r of rows) {
      if ("group" in r) {
        if (need(12)) head();
        fill(L, y - 3.6, tw, 5.4, "#eeeeee");
        text(r.group, L + 1.5, { size: 8.5, bold: true });
        text(r.total, L + tw - 1.5, { size: 8.5, bold: true, align: "right" });
        y += 5.4;
        continue;
      }
      const parts = r.cells.map((t, i) => split(t, cols[i]![1] - 3, { size: 8, bold: i === 0 })), h = Math.max(...parts.map((l) => l.length)) * 3.4 + 1.6;
      if (need(h)) head();
      let x = L;
      for (const [i, lines] of parts.entries()) {
        const [, w, a] = cols[i]!;
        // The first line is the item; its product and notes follow in grey.
        lines.forEach((l, n) => write(l, a ? x + w - 1.5 : x + 1.5, y + n * 3.4, { size: 8, bold: r.bold || (i === 0 && n === 0), align: a, color: i === 0 && n > 0 ? "#5a5a5a" : undefined }));
        x += w;
      }
      rule(L, y + h - 3, tw);
      y += h;
    }
  };

  header();
  text(`${p.reference} · ${p.client}`, L, { size: 12, bold: true });
  y += 5;
  text(p.place, L);
  y += 4.5;
  text(p.about, L, { size: 8.5, color: grey });
  y += 7;

  const approval = c.status !== "approval_required" ? "" : p.approved ? ", approved" : ", needs admin approval";
  text(`Margin and contribution: contribution ${percent(c.contributionPct)} (${STATUS[c.status]})${approval}`, L, { size: 10, bold: true });
  y += 5;
  const top = y, agreed = pricing.basis !== "standard";
  table([["Category", 40], ["Cost", 30, "right"], ["Margin", 22, "right"], ["Quotation", 32, "right"]], [
    ...CATEGORIES.map((k) => {
      const v = c.categories[k], own = agreed ? undefined : pricing.marginOverride[k];
      return {
        cells: [`${k}${own === undefined ? "" : " (override)"}`, gbp(v.cost), agreed ? (v.sell ? percent(((v.sell - v.cost) / v.sell) * 100) : "–") : `${own ?? p.settings.margins[k]}%`, gbp(v.sell)],
      };
    }),
    { cells: ["Total", gbp(c.cost), percent(c.sell ? ((c.sell - c.cost) / c.sell) * 100 : 0), gbp(c.sell)], bold: true },
  ]);
  const left = y, X = L + 140, fitterDays = Math.max(c.fitterDays, 1), share = (v: number) => (c.sell ? percent((v / c.sell) * 100) : "0.0%");
  y = top;
  const ledger: [string, string, boolean?][] = [
    ["Materials and labour margin", gbp(c.sell - c.cost)],
    ["Additional Job Costs", gbp(-c.jobCosts)],
    ["Gross profit", `${gbp(c.grossProfit)} (${share(c.grossProfit)})`, true],
    ...([["Customer rebate", c.rebate], ["Other employment costs", c.employment], ["Crown van costs", c.van]] as const).filter(([, v]) => v > 0).map(([k, v]): [string, string] => [k, gbp(-v)]),
    ["Contribution", `${gbp(c.contribution)} (${percent(c.contributionPct)})`, true],
    ["Labour budget", `${gbp(c.labour)} (${gbp(c.labour / fitterDays)} per fitter-day)`],
    ["Total labour and van related costs", gbp(c.labour + c.employment + c.van)],
    ["Fitter-days", `${c.fitterDays} (${c.days} day${c.days === 1 ? "" : "s"} x ${c.fitters} fitter${c.fitters === 1 ? "" : "s"})`],
  ];
  for (const [k, v, bold] of ledger) {
    text(k, X, { size: 8.5, bold });
    text(v, L + W, { size: 8.5, bold, align: "right" });
    y += 4.6;
  }
  if (pricing.marginReason && !agreed) for (const l of split(`Margin override reason: ${pricing.marginReason}`, W - 140, { size: 8 })) { text(l, X, { size: 8, color: grey }); y += 4.6; }
  y = Math.max(y, left) + 6;

  const rows: Row[] = [];
  let last: string | null | undefined;
  for (const l of q.lines) {
    const id = l.roomId ?? l.room;
    if (id !== last) {
      last = id;
      const r = q.rooms.find((x) => x.id === l.roomId);
      rows.push({ group: r ? `${r.name}${r.count > 1 ? ` × ${r.count}` : ""}` : l.room, total: gbp(r ? r.sell : q.lines.filter((x) => (x.roomId ?? x.room) === id).reduce((t, x) => t + x.sell, 0)) });
    }
    rows.push({ cells: [itemText(l), String(l.quantity), l.unit, l.category, gbp(l.costRate), l.wastePct ? `${l.wastePct}%` : "", gbp(l.cost), gbp(l.sell)] });
  }
  need(16);
  table([["Item", 105], ["Qty", 16, "right"], ["Unit", 18], ["Category", 26], ["Cost rate", 22, "right"], ["Waste", 15, "right"], ["Cost", 33, "right"], ["Price ex VAT", 38, "right"]], rows);
  y += 4;

  need(24);
  for (const [k, v, bold] of [
    ["Subtotal ex VAT", gbp(q.subtotal)], [q.reverseCharge ? "VAT" : `VAT ${q.vatPct}%`, q.reverseCharge ? "Reverse charge" : gbp(q.vat)], ["Total", gbp(q.total), true],
  ] as [string, string, boolean?][]) {
    text(k, L + W - 90, { size: 9.5, bold });
    text(v, L + W, { size: 9.5, bold, align: "right" });
    y += 5.5;
  }
  if (q.area > 0) text(`${gbp(q.subtotal / q.area)} per m² ex VAT, all-in`, L + W, { size: 8, color: grey, align: "right" });

  return finish((page, pages) => {
    write(`${company.name} - Confidential, internal pricing`, L, 203, { size: 8, italic: true });
    write(dmy(p.date), L + W / 2, 203, { size: 8, align: "center" });
    write(`Page ${page} of ${pages}`, L + W, 203, { size: 8, align: "right" });
  });
}

const itemText = (l: Line) => [l.task, l.product, l.note, l.source === "added" && "Added task", l.missingRate && "Rate needed"].filter(Boolean).join("\n");
