import { GRIPPER, LATEX_CARPET, LATEX_VINYL, MOVE_FURNITURE, OBSTACLE, THRESHOLD } from "./finishes.js";
import { roomSize, stairSizes } from "./geometry.js";
import { num, r2 } from "./money.js";
import type { Line } from "./pricing.js";
import { PRICE_UNITS, PRICE_USES, type Category, type PriceList, type PriceListItem, type PriceUse, type Rate, type Room } from "./schema.js";

/*
 * Jobs priced from a client's price list. Costs are always the cost model, so the Pricing tab shows the real margin at the
 * agreed prices. Each line is priced, in order, from the list item of its use (measured quantity x agreed price, shared over
 * the lines it covers by cost), the list item of its task, the surveyor's own price, then cost + the default margins.
 */

export type LineGroup = PriceUse | "extra" | "task" | "other" | "waste";
/** The survey lines each use covers. "floor" is everything else priced for the floorcovering itself. */
const GROUPS: Partial<Record<LineGroup, string[]>> = {
  uplift: ["Uplift & Recycle", "Waste Handling", "Uplift Treads, Risers, Nosings & Recycle"],
  latex: ["Apply Smoothing Compound to Subfloor", "Primer (subfloor sealant)", LATEX_CARPET, LATEX_VINYL],
  dpm: ["Apply DPM", "Epoxy resin DPM membrane (F77)"],
  ply: ["Fix Plywood 6mm & Feather to Repair Subfloor", "Fix Plywood 6mm to Stair Treads and Risers", "Plywood - 6mm for Subfloor", "Ring Shank Nails for Plywood"],
  cove: ["Skirting - Install Cap & Cove", "Cove Former", "Capping Strip"],
  siton: ["Skirting - Install Sit-On PVC", "Sit-On Skirting - So100"],
  setin: ["Skirting - Install Set-In", "Set-In Skirting - Si100"],
  threshold: ["Threshold Strip / Door plate - Install & Fit", THRESHOLD],
  trim: ["Trimming a Door (trim bottom to fit floor height)"],
  clip: ["Clip Top - Doors - Install & Fit"],
  furn: [MOVE_FURNITURE],
  nosing: ["Stair Nosings - Install & Fit", "Stair Nosings Adhesive"],
  waste: ["Waste Disposal & Recycling"],
};
const OBSTACLE_TASKS = new Set(Object.values(OBSTACLE).map((o) => o.task));
export const isLatexRate = (r: Pick<Rate, "group" | "unit" | "cost">) => /^LATEX SCREEDS/i.test(r.group) && r.unit === "m2" && r.cost !== null;

export function lineGroup(l: Line, rate: (task: string) => Rate | undefined): LineGroup {
  if (l.source === "photo" || l.source === "added") return "extra";
  if (l.source === "template") return "task";
  if (l.category === "Materials" && l.task === "Stair Nosings") return "nosing";
  if (OBSTACLE_TASKS.has(l.task)) return "other";
  const r = rate(l.task);
  if (r && isLatexRate(r)) return "latex";
  for (const [g, tasks] of Object.entries(GROUPS)) if (tasks.includes(l.task)) return g as LineGroup;
  return l.kind === "addon" ? "other" : "floor";
}

/** Share a price over lines in proportion to cost; odd pennies go on the largest so the total is exact. */
export function sharePrice(lines: Line[], price: number, source: string) {
  if (!lines.length) return;
  const total = lines.reduce((t, l) => t + l.cost, 0), big = lines.reduce((a, b) => (b.cost > a.cost ? b : a));
  let left = r2(price);
  for (const l of lines) {
    l.sell = total > 0 ? r2((price * l.cost) / total) : l === big ? r2(price) : 0;
    left = r2(left - l.sell);
  }
  big.sell = r2(big.sell + left);
  for (const l of lines) {
    l.sellRate = l.quantity ? r2(l.sell / (l.quantity * (1 + l.wastePct / 100))) : l.sell;
    l.kind = "agreed";
    l.priceSource = source;
  }
}

/** The measured quantity an agreed price is charged on: no waste, no rounding to whole lengths. */
function measured(r: Room, use: PriceUse, unit: PriceListItem["unit"], lines: Line[]): number {
  const of = (task: string) => lines.filter((l) => l.task === task).reduce((t, l) => t + l.quantity, 0);
  switch (use) {
    case "furn": return r.furnitureUnits * r.count;
    case "floor": case "uplift": case "dpm": return roomSize(r).area * r.count;
    case "latex": return of("Apply Smoothing Compound to Subfloor");
    case "ply": return of("Plywood - 6mm for Subfloor");
    case "cove": return of("Skirting - Install Cap & Cove");
    case "siton": return of("Skirting - Install Sit-On PVC");
    case "setin": return of("Skirting - Install Set-In");
    case "threshold": return unit === "each" ? of("Threshold Strip / Door plate - Install & Fit")
      : lines.filter((l) => l.task === THRESHOLD).reduce((t, l) => t + num(l.metres), 0);
    case "nosing": return unit === "step" ? (stairSizes(r)?.steps ?? 0) * r.count : of("Stair Nosings - Install & Fit");
    default: return lines.reduce((t, l) => t + l.quantity, 0);
  }
}

export const findPriceItem = (list: PriceList | null | undefined, code: string | null) => (code ? list?.items.find((i) => i.code === code) : undefined);

/** Prices lines already costed, whole lengths and order rules included. `margins` are the default ones. */
export function priceFromList(rooms: Room[], lines: Line[], list: PriceList, margins: Record<Category, number>, rate: (task: string) => Rate | undefined): Line[] {
  const marked = (c: Category) => 1 - margins[c] / 100;
  return rooms.flatMap((r) => {
    const own = lines.filter((l) => l.roomId === r.id), group = new Map(own.map((l) => [l, lineGroup(l, rate)]));
    let rest = own;
    for (const use of Object.keys(PRICE_USES) as PriceUse[]) {
      const covered = rest.filter((l) => group.get(l) === use);
      if (!covered.length) continue;
      const item = use === "floor" ? findPriceItem(list, r.priceItem) : list.items.find((i) => i.use === use);
      if (!item || (use === "floor" && item.use !== "floor")) continue;
      const mat = num(item.mat);
      if (use === "floor" && !(mat > 0)) {
        // No material cost on the list: taken as what makes the standard margin at the agreed price.
        const material = covered.find((l) => l.source === "product" && l.kind === "material");
        if (material) {
          const other = covered.filter((l) => l !== material).reduce((t, l) => t + l.cost / marked(l.category), 0);
          const sell = Math.max(0, measured(r, use, item.unit, covered) * item.price - other);
          material.cost = r2(sell * marked("Materials"));
          material.costRate = material.quantity ? r2(material.cost / (material.quantity * (1 + material.wastePct / 100))) : 0;
          material.assumed = true;
          material.missingRate = false;
        }
      }
      if (use === "nosing" && mat > 0 && !covered.some((l) => l.task === "Stair Nosings")) {
        const quantity = measured(r, use, item.unit, covered), wastePct = num(item.waste);
        const extra: Line = {
          roomId: r.id, room: r.name, task: item.desc.slice(0, 80) || item.code, product: "", note: "", category: "Materials", unit: PRICE_UNITS[item.unit],
          quantity: r2(quantity), wastePct, costRate: mat, sellRate: 0, cost: r2(quantity * mat * (1 + wastePct / 100)), sell: 0,
          kind: "standard", missingRate: false, key: [r.id, "", `list:${item.code}`].join("|"),
        };
        covered.push(extra);
        own.push(extra);
      }
      const quantity = measured(r, use, item.unit, covered);
      sharePrice(covered, quantity * item.price, item.code);
      // Kept on one line of the group: the customer's quote shows it once.
      covered.forEach((l, i) => { l.priceQuantity = i === 0 ? r2(quantity) : 0; });
      rest = rest.filter((l) => !covered.includes(l));
    }
    for (const l of rest) {
      const item = list.items.find((i) => i.use === "task" && i.task === l.task), over = r.priceOverrides[l.key ?? ""];
      if (item) {
        l.sell = r2(l.quantity * item.price);
        l.priceQuantity = l.quantity;
        l.sellRate = item.price;
        l.priceSource = item.code;
      } else if (over !== undefined) {
        l.sellRate = over;
        l.sell = r2(l.quantity * (1 + l.wastePct / 100) * over);
        l.priceSource = "surveyor";
      } else l.priceSource = "standard";
    }
    return own;
  });
}

export interface AgreedItem { room: string; code: string; desc: string; unit: string; quantity: number; rate: number; amount: number }
/** The quote of a price list job: agreed items with their measured quantities, then anything that isn't on the list. */
export function priceListBreakdown(rooms: { id: string; name: string; count: number }[], lines: Line[], list: PriceList | null): { items: AgreedItem[]; extras: AgreedItem[] } {
  const items: AgreedItem[] = [], extras: AgreedItem[] = [];
  for (const r of rooms) {
    const room = r.count > 1 ? `${r.name} × ${r.count}` : r.name, by = new Map<string, AgreedItem>();
    for (const l of lines.filter((x) => x.roomId === r.id && x.priceSource)) {
      if (l.priceSource === "standard" || l.priceSource === "surveyor") {
        const quantity = r2(l.quantity * (1 + l.wastePct / 100));
        extras.push({ room, code: "", desc: l.task, unit: l.unit, quantity, rate: quantity ? l.sell / quantity : l.sell, amount: l.sell });
        continue;
      }
      const item = findPriceItem(list, l.priceSource!), code = item?.code ?? l.priceSource!;
      const row = by.get(code) ?? { room, code, desc: item?.desc ?? code, unit: item ? PRICE_UNITS[item.unit] : "", quantity: 0, rate: item?.price ?? 0, amount: 0 };
      row.quantity = r2(row.quantity + num(l.priceQuantity));
      row.amount = r2(row.amount + l.sell);
      by.set(code, row);
    }
    items.push(...by.values());
  }
  return { items, extras };
}

/** Products bought in whole standard lengths for the job: strips counted by the piece, or metres rounded to the length. */
export function wholeLengthRule(task: string, unit: string, rate: Rate | undefined): { length: number; count: boolean } | null {
  if (task === THRESHOLD) return { length: 2.7, count: true };
  if (task === GRIPPER) return { length: 1.52, count: true };
  if (!rate || !/whole\s+multiple/i.test(rate.note)) return null;
  const m = task.match(/(\d+(?:\.\d+)?)\s*m(?![a-z])/i);
  return m ? { length: Number(m[1]), count: !/^(lm|m|metres?|lin\.? ?m)$/i.test(unit.trim()) } : null;
}
