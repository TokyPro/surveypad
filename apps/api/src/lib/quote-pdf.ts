import {
  CUSTOMER_CATEGORIES, FINISH, QUOTE_DAYS, categorySell, otherLabel, preparation, roomSize, type Costing, type Line, type Pricing, type Room,
} from "@surveypad/engine";
import { BLUE, YELLOW, company, dmy, money, sheet } from "./pdf.js";

export interface QuoteDocument {
  number: number;
  revisionNo: number;
  acumaticaQuote: string;
  draft: boolean;
  date: Date;
  client: string;
  contact: string;
  email: string;
  project: string;
  site: string;
  preparedBy: string;
  rooms: Room[];
  lines: Line[];
  roomPrices: { id: string; sell: number }[];
  agreed: Costing["agreed"];
  pricing: Pricing;
  totals: { subtotal: number; vat: number; vatPct: number; reverseCharge: boolean; total: number };
}

const TERMS = [
  `Quotation is valid for ${QUOTE_DAYS} days from quotation issue date displayed above`,
  "Pricing assumes normal working hours and clear, continuous working areas unless stated otherwise",
  "Others are to ease/trim doors where this may be required.",
  "Prices do not include VAT but are subject to VAT at the current rate.",
  "Acceptance of this quotation indicates acceptance of the Standard Terms and Conditions of Crown FM (trading name of Crown Flooring Limited); copies are available upon request",
  "Subject to relative humidity of subfloor to be below 75%. Damp testing can be provided upon request (this may incur additional charges).",
  'Works to repair or "make good" do not carry the standard Crown FM guarantees',
  'Active Fire and other Alarm Heads/Sensors must be "capped" by others',
  "Quotation is subject to site survey",
  "Asbestos information is to be provided to us prior to quotation",
  "Large furniture and personal possessions are to be removed prior to works where applicable.",
];

const DAY = 24 * 3600e3;
/** The job number as people see it. */
export const jobRef = (number: number) => `J-${number}`;
/** The number the customer knows the quote by: Acumatica's once there is one. */
export const quoteNumber = (number: number, rev: number, acumatica = "") => acumatica || `${jobRef(number)}${rev > 1 ? `-R${rev}` : ""}`;
export const quoteFileName = (number: number, rev: number, acumatica = "") =>
  `${company.name} Quotation ${quoteNumber(number, rev, acumatica).replace(/[^\w .-]/g, "-")}.pdf`;
const validUntil = (d: Date) => dmy(new Date(d.getTime() + QUOTE_DAYS * DAY));
const finishOf = (r: Room) => r.product || FINISH[r.finish].label;
const areaOf = (r: Room, unit: string) => `${roomSize(r).area.toFixed(1)} ${unit}${r.count > 1 ? " each" : ""}`;

/** The client's copy: rooms, finishes and prices. Costs and margins never appear here. */
export function quotePdf(q: QuoteDocument): Promise<Buffer> {
  const no = quoteNumber(q.number, q.revisionNo, q.acumaticaQuote), L = 15, W = 180, BOTTOM = 220, t = q.totals;
  const { text, split, fill, box, logo, addPage, finish } = sheet({ title: `Quotation ${no}` });
  const band = (x: number, top: number, w: number, h: number, label: string, size: number, centre = false) => {
    fill(x, top, w, h);
    text(label, centre ? x + w / 2 : x + 2, top + h / 2 + size * 0.13, { size, bold: true, color: YELLOW, align: centre ? "center" : "left" });
  };
  const header = () => {
    box(L, 12, 95, 38);
    [company.name, ...company.lines, company.phone].slice(0, 8).forEach((l, i) => text(l, L + 3, 17 + i * 3.97));
    logo(122, 14, 73);
    band(120, 34, 75, 10, q.draft ? "Draft quotation" : "Quotation", 16, true);
    band(L, 55, 95, 5, "Issued To:", 8);
    box(L, 60, 95, 24);
    split([q.client, q.contact && `FAO ${q.contact}`, q.email].filter(Boolean).join("\n"), 89, { size: 10 }).slice(0, 5).forEach((l, i) => text(l, L + 3, 66 + i * 4.06, { size: 10 }));
    box(120, 48, 75, 36);
    [
      ["Quote Nbr.", no], ["Quote Date", dmy(q.date)], ["Valid Until", validUntil(q.date)],
      ["Prepared By", q.preparedBy], ["Customer", q.client], ["Revision", String(q.revisionNo)],
    ].forEach(([k, v], i) => {
      text(k!, 123, 54 + i * 5, { size: 8, bold: true });
      text(split(v!, 42, { size: 8, bold: true })[0]!, 150, 54 + i * 5, { size: 8, bold: true });
    });
  };
  const itemsHead = () => {
    const style = { size: 8, bold: true, color: YELLOW };
    fill(L, 92, W, 6);
    text("Item", L + 2, 96.2, style);
    text("Quantity", 140, 96.2, { ...style, align: "right" });
    text("Price", 167, 96.2, { ...style, align: "right" });
    text("Amount", 193, 96.2, { ...style, align: "right" });
    y = 103;
  };
  const ensure = (h: number) => { if (y + h > BOTTOM) { addPage(); header(); itemsHead(); } };
  const line = (label: string, figures: string[] = [], { bold = false, width = 112 } = {}) => {
    for (const [i, l] of split(label, width, { bold }).entries()) {
      ensure(6);
      text(l, L + 2, y, { bold });
      if (i === 0) [140, 167, 193].forEach((x, n) => { if (figures[n]) text(figures[n], x, y, { bold, align: "right" }); });
      y += 4;
    }
    y += 1.5;
  };
  const describe = (r: Room) => {
    const prep = preparation(r);
    return `${finishOf(r)}, ${areaOf(r, "m2")}${prep !== "None" ? `. Preparation: ${prep}` : ""}`;
  };

  let y = 0;
  header();
  itemsHead();
  for (const l of split(q.project, 120, { size: 12, bold: true })) { text(l, L + 2, y, { size: 12, bold: true }); y += 5; }
  y += 2;
  const external = q.lines.filter((l) => l.kind === "external");
  if (q.pricing.basis === "external") {
    for (const l of external) { line(l.task, ["1", money(l.sell), money(l.sell)]); y += 1; }
    y += 1.5;
  } else if (q.agreed) {
    const unit = (u: string) => u.replace("²", "2");
    line(`Priced at the agreed rates (${q.agreed.list})`, [], { bold: true });
    for (const i of q.agreed.items) line(`${i.room}: ${i.code} ${i.desc}`, [`${i.quantity.toFixed(2)} ${unit(i.unit)}`, money(i.rate), money(i.amount)], { width: 98 });
    if (q.agreed.extras.length) {
      y += 1.5;
      line("Additional items not on the price list", [], { bold: true });
      for (const i of q.agreed.extras) line(`${i.room}: ${i.desc}`, [`${i.quantity.toFixed(2)} ${unit(i.unit)}`, money(i.rate), money(i.amount)], { width: 98 });
    }
    y += 1.5;
  } else if (q.pricing.showRoomPrices) {
    for (const r of q.rooms) {
      const own = q.lines.filter((l) => l.roomId === r.id), sell = q.roomPrices.find((p) => p.id === r.id)?.sell ?? 0, n = r.count, each = n > 1 ? " each" : "";
      line(r.name, [String(n), money(sell / n), money(sell)], { bold: true });
      line(describe(r));
      line(CUSTOMER_CATEGORIES.map((c) => `${c} £${money(categorySell(own, c) / n)}`).join("   ") + each);
      const other = categorySell(own, "Other");
      if (other) line(`${otherLabel(own)} £${money(other / n)}${each}`);
      y += 1.5;
    }
  } else if (q.rooms.length === 1) {
    const r = q.rooms[0]!;
    line(r.name, [String(r.count), money(t.subtotal / r.count), money(t.subtotal)], { bold: true });
    line(describe(r));
  } else {
    line(q.project || "Flooring works", ["1", money(t.subtotal), money(t.subtotal)], { bold: true });
    y += 1;
    for (const r of q.rooms) line(`${r.name}${r.count > 1 ? ` (${r.count} ${r.kind === "stairs" ? "stairways" : "rooms"})` : ""}: ${describe(r)}`);
  }
  if (q.pricing.quoteText.trim()) {
    y += 2;
    for (const p of q.pricing.quoteText.trimEnd().split("\n")) if (p.trim()) line(p, [], { width: W - 4 }); else y += 2;
  }

  ensure(0);
  band(L, 228, 95, 8, "Deliver To:", 12);
  box(L, 236, 95, 26);
  split(q.site, 89, { size: 10 }).slice(0, 5).forEach((l, i) => text(l, L + 3, 242 + i * 4.06, { size: 10 }));
  band(120, 228, 75, 8, "Quotation Total", 12, true);
  box(120, 236, 75, 26);
  [
    ["Net Total (GBP)", money(t.subtotal)], ["Less Discount (GBP)", "0.00"],
    [t.reverseCharge ? "VAT (reverse charge)" : "VAT Total (GBP)", money(t.vat)], ["Total (GBP)", money(t.total)],
  ].forEach(([k, v], i) => {
    text(k!, 123, 242 + i * 5, { bold: true });
    text(v!, 192, 242 + i * 5, { bold: i === 3, align: "right" });
  });
  if (t.reverseCharge) text("Customer to account to HMRC for the VAT.", 123, 261, { size: 7 });

  addPage();
  header();
  text("Terms", L + 2, 96, { size: 10, bold: true });
  y = 103;
  for (const term of TERMS) for (const l of split(`- ${term}`, W - 6)) { text(l, L + 2, y); y += 4.2; }
  y += 8;
  if (company.termsUrl) {
    text(`Full ${company.name} Terms and Conditions are available at:`, L + 2, y);
    text(`${company.name} Terms and Conditions`, 112, y, { color: BLUE, link: company.termsUrl });
  }
  return finish((page, pages) => {
    text(`${company.name} - Confidential${q.draft ? " - Draft, not an offer" : ""}`, L, 287, { size: 8, italic: true });
    if (page < pages) text("Continued...", 105, 287, { size: 8, bold: true, align: "center" });
    text(`Page ${page} of ${pages}`, 195, 287, { size: 8, align: "right" });
  });
}

/** The e-mail that carries the quotation. */
export function quoteEmail(q: QuoteDocument): { subject: string; body: string } {
  const no = quoteNumber(q.number, q.revisionNo, q.acumaticaQuote), t = q.totals, price = (r: Room) => q.roomPrices.find((p) => p.id === r.id)?.sell ?? 0;
  return {
    subject: `${company.name} quotation ${no}: ${q.project}`.replace(/\s+/g, " "),
    body: [
      `Dear ${q.contact || "Sir or Madam"},`, "",
      `Thank you for the opportunity to quote for ${q.project}. Please find our quotation ${no} attached.`, "",
      ...(q.pricing.basis === "external"
        ? q.lines.filter((l) => l.kind === "external").map((l) => `- ${l.task}: £${money(l.sell)}`)
        : q.rooms.map((r) => `- ${r.name}${r.count > 1 ? ` × ${r.count}` : ""}: ${finishOf(r)}, ${areaOf(r, "m²")}${q.pricing.showRoomPrices && !q.agreed ? `, £${money(price(r))}` : ""}`)),
      "", `Net total: £${money(t.subtotal)}`,
      t.reverseCharge ? "VAT: reverse charge (customer to account to HMRC)" : `VAT at ${t.vatPct}%: £${money(t.vat)}`,
      `Total: £${money(t.total)}`, "",
      `This quotation is valid until ${validUntil(q.date)} and is subject to our terms, which are in the attached quotation${company.termsUrl ? ` and at ${company.termsUrl}` : ""}`, "",
      `To accept, please reply to this email or contact us on ${company.phone}.`, "",
      "Kind regards,", "", q.preparedBy, company.name, company.phone,
    ].join("\n"),
  };
}
