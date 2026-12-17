import { FINISH, GRIPPER, MOVE_FURNITURE, OBSTACLE, TACKIFIER, THRESHOLD } from "./finishes.js";
import { roomSize, stairSizes } from "./geometry.js";
import { num, r2 } from "./money.js";
import {
  CATEGORIES, OBSTACLES, type Category, type FixedPrices, type Pricing, type Rate, type Room, type RoomTemplate, type Settings,
} from "./schema.js";

export const ENGINE_VERSION = "1.0.0";

export interface Line {
  roomId: string | null;
  room: string;
  task: string;
  product: string;
  note: string;
  category: Category;
  unit: string;
  quantity: number;
  wastePct: number;
  costRate: number;
  sellRate: number;
  cost: number;
  sell: number;
  /** "addon" lines stay outside a fixed room price. */
  kind: "standard" | "material" | "addon" | "external" | "budget" | "agreed";
  missingRate: boolean;
}
export interface PriceInput {
  rooms: Room[];
  pricing: Pricing;
  rates: Rate[];
  /** Rates already fixed on the job by an earlier revision. They win over `rates`. */
  pinnedRates?: Record<string, Rate>;
  settings: Settings;
  template?: RoomTemplate | null;
}
export interface Costing {
  categories: Record<Category, { cost: number; sell: number }>;
  cost: number;
  sell: number;
  margin: number;
  jobCosts: number;
  grossProfit: number;
  rebate: number;
  employment: number;
  van: number;
  contribution: number;
  contributionPct: number;
  status: "on_target" | "below_target" | "approval_required";
  days: number;
  daysEstimated: boolean;
  fitters: number;
  fitterDays: number;
  labour: number;
  budget: { task: string; inventory: string; account: string; description: string; amount: number }[];
}
export interface Priced {
  engineVersion: string;
  lines: Line[];
  rooms: { id: string; name: string; count: number; area: number; sell: number; labourCost: number }[];
  costing: Costing;
  subtotal: number;
  vat: number;
  vatPct: number;
  reverseCharge: boolean;
  total: number;
  area: number;
  missing: string[];
  warnings: string[];
}

interface Draft {
  /** A rate book task, or null when the cost comes from the survey (a product or a custom item). */
  task: string | null;
  quantity: number;
  material?: string;
  product?: string;
  note?: string;
  rate?: number | null;
  ownRate?: number | null;
  multiplier?: number;
  wastePct?: number;
  category?: Category;
  kind?: Line["kind"];
  unit?: string;
  metres?: number;
}

const LABOUR_WORDS = /Install|Uplift|Apply|Fix |Cut |Remove|Move|Trim|Handling/;
const sum = (lines: Line[], k: "cost" | "sell") => lines.reduce((t, l) => t + l[k], 0);

export function priceJob(input: PriceInput): Priced {
  const { pricing, settings } = input;
  const book = new Map(input.rates.map((r) => [r.task, r]));
  const marginPct = (c: Category) =>
    pricing.basis === "standard" ? (pricing.marginOverride[c] ?? settings.margins[c]) : settings.margins[c];
  const warnings = new Set<string>();
  const metres = new Map<Line, number>();

  const build = (room: Room, d: Draft): Line | null => {
    let quantity = r2(d.quantity);
    if (!(quantity > 0)) return null;
    let unit = d.unit ?? "item";
    let category = d.category ?? "Labour";
    let costRate = num(d.rate);
    let missingRate = !(costRate > 0);
    if (d.task !== null) {
      const rate = input.pinnedRates?.[d.task] ?? book.get(d.task);
      if (!rate) {
        warnings.add(`"${d.task}" is not in the rate book`);
        unit = "";
        category = LABOUR_WORDS.test(d.task) ? "Labour" : "Consumables";
        costRate = 0;
        missingRate = true;
      } else {
        unit = rate.unit;
        category = rate.category;
        if (rate.cost !== null) {
          costRate = num(d.ownRate) > 0 ? num(d.ownRate)
            : r2(rate.basis === "sell" ? rate.cost * (1 - marginPct(category) / 100) : rate.cost);
          missingRate = false;
        }
      }
      if (d.multiplier) costRate = r2(costRate * d.multiplier);
    }
    const sellRate = r2(costRate / (1 - marginPct(category) / 100));
    const wastePct = d.wastePct ?? 0;
    const f = 1 + wastePct / 100;
    if (room.count > 1) quantity = r2(quantity * room.count);
    const line: Line = {
      roomId: room.id, room: room.name,
      task: d.material ?? d.task ?? (d.product || "Custom item"),
      product: d.task === null && !d.material ? "" : (d.product ?? ""),
      note: d.note ?? "", category, unit, quantity, wastePct, costRate, sellRate,
      cost: r2(quantity * costRate * f), sell: r2(quantity * sellRate * f),
      kind: d.kind ?? "standard", missingRate,
    };
    if (d.metres != null) metres.set(line, r2(d.metres * room.count));
    return line;
  };

  let lines: Line[];
  if (pricing.basis === "external") lines = externalLines(pricing);
  else {
    lines = input.rooms.flatMap((r) => draftRoom(r).map((d) => build(r, d)).filter((l): l is Line => !!l));
    wholeLengths(lines, metres);
    lines = orderRules(lines, pricing);
    if (pricing.basis === "fixed") {
      if (input.template) lines = fixedPrices(input.rooms, lines, input.template);
      else warnings.add("No fixed price template is chosen, so rooms are priced at cost + margin");
    }
  }

  const costing = costJob(lines, pricing, settings);
  const vat = pricing.reverseCharge ? 0 : r2((costing.sell * settings.vat) / 100);
  if (pricing.skips > 0 && lines.some((l) => l.task === "Waste Disposal & Recycling"))
    warnings.add("Waste is costed both on rooms and under skips: check it isn't counted twice");
  const rooms = pricing.basis === "external" ? [] : input.rooms.map((r) => {
    const own = lines.filter((l) => l.roomId === r.id);
    return {
      id: r.id, name: r.name, count: r.count, area: roomSize(r).area, sell: r2(sum(own, "sell")),
      labourCost: r2(sum(own.filter((l) => l.category === "Labour"), "cost")),
    };
  });
  return {
    engineVersion: ENGINE_VERSION, lines, rooms, costing,
    subtotal: costing.sell, vat, vatPct: settings.vat, reverseCharge: pricing.reverseCharge, total: r2(costing.sell + vat),
    area: rooms.reduce((t, r) => t + r.area * r.count, 0),
    missing: lines.filter((l) => l.missingRate).map((l) => `${l.room}: ${l.task}`),
    warnings: [...warnings],
  };
}

/** Share of the floor needing repair: nothing on a sound floor, all of it otherwise, unless the surveyor says. */
export const repairShare = (r: Room) => (r.repairPct ?? (r.subfloor === "sound" ? 0 : 100)) / 100;

/** Floorcovering for a 100 mm cove up every wall, doorways ignored. */
export function coveArea(r: Room): number {
  if (!r.cove || !FINISH[r.finish].canCove || r.kind === "stairs") return 0;
  const { perimeter } = roomSize(r);
  return perimeter > 0 ? r2(perimeter * 0.1 + 0.04) : 0;
}

function draftRoom(r: Room): Draft[] {
  const out = r.kind === "stairs" ? stairs(r) : floor(r);
  if (r.kind === "room") {
    if (num(r.furnitureFixed) > 0)
      out.push({ task: MOVE_FURNITURE, quantity: 1, ownRate: r.furnitureFixed, product: "Fixed cost", kind: "addon" });
    else if (r.furnitureUnits > 0)
      out.push({
        task: MOVE_FURNITURE, quantity: r.furnitureUnits * r.furniturePeople, kind: "addon",
        product: `${r.furnitureUnits} units × ${r.furniturePeople} people`,
      });
  }
  for (const k of OBSTACLES) {
    const n = r.obstacles[k] ?? 0;
    if (n > 0) out.push({ task: OBSTACLE[k].task, quantity: k === "ramp" ? num(r.rampWidth) || n * 0.9 : n, product: OBSTACLE[k].label, kind: "addon" });
  }
  for (const x of r.extras)
    out.push({ task: x.task, quantity: x.quantity, product: x.description, rate: x.rate, category: x.category, kind: "addon" });
  return out;
}

const usesGripper = (r: Room) => r.finish === "broadloom" && r.carpetFix === "gripper";

function adhesive(r: Room, standard: string | undefined, area: number): Draft[] {
  if (r.finish === "loose_lay") return r.tackifier ? [{ task: TACKIFIER, quantity: area }] : [];
  if (!standard || usesGripper(r)) return [];
  return r.finish === "broadloom" && r.carpetFix === "double" && r.underlay
    ? [{ task: standard, quantity: area * 2, product: "Double stick: underlay to subfloor and carpet to underlay" }]
    : [{ task: standard, quantity: area }];
}

function covering(r: Room, area: number, underlayArea: number, note: string): Draft[] {
  const info = FINISH[r.finish];
  const out: Draft[] = [{
    task: null, material: info.label, quantity: area, unit: "m2", product: r.product, rate: r.rate,
    wastePct: r.wastePct, category: "Materials", kind: "material", note,
  }];
  if (info.underlay && r.underlay)
    out.push({ task: null, material: "Underlay", quantity: underlayArea, unit: "m2", product: r.underlayName, rate: r.underlayRate, wastePct: 5, category: "Materials" });
  return out;
}

/** Latex, primer and ply on the share of the floor that needs it; a surface DPM needs latex over the whole floor. */
function preparation(r: Room, area: number, plyTask: string): Draft[] {
  const out: Draft[] = [];
  const share = repairShare(r), dpm = r.dpm && r.kind === "room";
  const part = share < 1 ? `${Math.round(share * 100)}% repaired` : "";
  if (r.latex || dpm) {
    const latexArea = dpm ? area : area * share, note = dpm ? "" : part;
    const depth = r.latexDepthPct !== 100 ? `${r.latexDepthPct}% of standard depth` : "";
    out.push(
      { task: "Apply Smoothing Compound to Subfloor", quantity: latexArea, note },
      { task: "Primer (subfloor sealant)", quantity: latexArea, note },
      { task: FINISH[r.finish].latex, quantity: (latexArea * r.latexDepthPct) / 100, note: [note, depth].filter(Boolean).join("; ") },
    );
  }
  if (dpm) out.push({ task: "Apply DPM", quantity: area }, { task: "Epoxy resin DPM membrane (F77)", quantity: area });
  if (r.ply)
    out.push(
      { task: plyTask, quantity: area * share, note: part },
      { task: "Plywood - 6mm for Subfloor", quantity: area * share, ownRate: r.plyRate, note: part },
      { task: "Ring Shank Nails for Plywood", quantity: area * share, note: part },
    );
  return out;
}

const stuck = (r: Room): Partial<Draft> => (r.upliftStuck ? { multiplier: 1.5, note: "Stuck down (+50%)" } : {});
const wasteDisposal = (r: Room): Draft[] =>
  r.wasteDisposal ? [{ task: "Waste Disposal & Recycling", quantity: 1, rate: r.wasteDisposalCost, ownRate: r.wasteDisposalCost }] : [];

function thresholds(count: number, width: number): Draft[] {
  return count
    ? [{ task: "Threshold Strip / Door plate - Install & Fit", quantity: count }, { task: THRESHOLD, quantity: width / 2.7, metres: width }]
    : [];
}

function floor(r: Room): Draft[] {
  const { area, perimeter } = roomSize(r), info = FINISH[r.finish], cove = coveArea(r);
  const edge = Math.max(0, perimeter - r.openings.reduce((t, o) => t + o.width, 0));
  const coved = r.cove && !!info.canCove;
  const out = covering(r, area + cove, area, cove ? `Includes ${cove.toFixed(2)} m² for 100 mm cove` : "");
  out.push({ task: info.fit, quantity: area }, ...adhesive(r, info.adhesive, area));
  if (usesGripper(r)) out.push({ task: GRIPPER, quantity: edge / 1.52, metres: edge });
  if (info.weld) out.push({ task: "Weld Rod", quantity: area / 2 + (coved ? edge : 0) });
  if (r.uplift) out.push({ task: "Uplift & Recycle", quantity: area, ...stuck(r) }, { task: "Waste Handling", quantity: area }, ...wasteDisposal(r));
  out.push(...preparation(r, area, "Fix Plywood 6mm & Feather to Repair Subfloor"));
  const along = (on: boolean, ...tasks: string[]) => { if (on) for (const task of tasks) out.push({ task, quantity: edge }); };
  along(coved, "Skirting - Install Cap & Cove", "Cove Former", "Capping Strip");
  along(r.sitOn && !!info.canSkirt, "Skirting - Install Sit-On PVC", "Sit-On Skirting - So100");
  along(r.setIn && !!info.canSkirt, "Skirting - Install Set-In", "Set-In Skirting - Si100");
  const th = r.openings.filter((o) => o.threshold);
  out.push(
    ...thresholds(th.length, th.reduce((t, o) => t + o.width, 0)),
    { task: "Trimming a Door (trim bottom to fit floor height)", quantity: r.openings.filter((o) => o.trim).length },
    { task: "Clip Top - Doors - Install & Fit", quantity: r.openings.filter((o) => o.clip).length },
  );
  return out;
}

function stairs(r: Room): Draft[] {
  const g = stairSizes(r), info = FINISH[r.finish], s = r.stairs;
  if (!g) return [];
  const out = covering(r, g.materialArea, g.materialArea, "");
  if (info.stairFit) out.push({ task: info.stairFit, quantity: g.area });
  else out.push({ task: "Stair Treads & Risers - Install & Fit - Carpet or Carpet Tile", quantity: g.stepMetres }, { task: info.fit, quantity: g.landingArea });
  if (usesGripper(r)) {
    const m = g.stepMetres * 2 + s.landings * 2 * g.width;
    out.push({ task: GRIPPER, quantity: m / 1.52, metres: m });
  } else out.push(...adhesive(r, "Adhesive Treads & Risers", g.area));
  if (r.uplift)
    out.push({ task: "Uplift Treads, Risers, Nosings & Recycle", quantity: g.stepMetres, ...stuck(r) }, { task: "Uplift & Recycle", quantity: g.landingArea, ...stuck(r) }, ...wasteDisposal(r));
  out.push(...preparation(r, g.area, "Fix Plywood 6mm to Stair Treads and Risers"));
  if (s.nosings)
    out.push(
      { task: "Stair Nosings - Install & Fit", quantity: g.stepMetres }, { task: "Stair Nosings Adhesive", quantity: g.stepMetres },
      { task: null, material: "Stair Nosings", unit: "each", quantity: g.steps, product: s.nosingName, rate: s.nosingRate, category: "Materials" },
    );
  out.push({ task: "Stair Edge Angles (for open end of step) - Install & Fit", quantity: g.steps * s.edgeAngleSides }, ...thresholds(s.thresholds, s.thresholds * g.width));
  return out;
}

function reprice(l: Line, quantity: number) {
  const f = 1 + l.wastePct / 100;
  l.quantity = r2(quantity);
  l.cost = r2(l.quantity * l.costRate * f);
  l.sell = r2(l.quantity * l.sellRate * f);
}

/** Strips are bought whole for the job: the rooms' shares are added up and the rounding goes on the last line. */
function wholeLengths(lines: Line[], metres: Map<Line, number>) {
  for (const [task, length] of [[GRIPPER, 1.52], [THRESHOLD, 2.7]] as const) {
    const own = lines.filter((l) => l.task === task && metres.has(l)), last = own.at(-1);
    if (!last) continue;
    const total = own.reduce((t, l) => t + l.quantity, 0), strips = Math.max(1, Math.ceil(total - 1e-6));
    if (strips - total > 1e-6) reprice(last, last.quantity + strips - total);
    const m = own.reduce((t, l) => t + metres.get(l)!, 0);
    last.note = `${m.toFixed(2)} m on this job needs ${strips} × ${length} m strip${strips === 1 ? "" : "s"}`;
  }
}

/** Minimum order and box size: the job's total of a product is raised, and the extra shown as its own line. */
function orderRules(lines: Line[], p: Pricing): Line[] {
  const done = new Set<string>();
  return lines.flatMap((l) => {
    const rule = p.orderRules[l.product];
    if (l.kind !== "material" || !l.product || !rule || done.has(l.product) || !(rule.min > 0 || rule.box > 0)) return [l];
    done.add(l.product);
    const need = r2(lines.filter((x) => x.kind === "material" && x.product === l.product).reduce((t, x) => t + x.quantity * (1 + x.wastePct / 100), 0));
    const least = Math.max(need, rule.min);
    const order = rule.box > 0 ? Math.ceil(least / rule.box - 1e-9) * rule.box : least, extra = r2(order - need);
    if (!(extra > 0.004)) return [l];
    const x: Line = { ...l, kind: "standard", wastePct: 0, note: `Extra to order ${r2(order).toFixed(2)} m² for ${need.toFixed(2)} m² needed` };
    reprice(x, extra);
    return [l, x];
  });
}

/** Spread an agreed price over lines in proportion to cost; odd pennies go on the largest so the total is exact. */
function share(lines: Line[], price: number) {
  const total = sum(lines, "cost"), big = lines.reduce((a, b) => (b.cost > a.cost ? b : a));
  let left = r2(price);
  for (const l of lines) {
    l.sell = total > 0 ? r2((price * l.cost) / total) : l === big ? r2(price) : 0;
    left = r2(left - l.sell);
  }
  big.sell = r2(big.sell + left);
  for (const l of lines) {
    l.sellRate = r2(l.sell / (l.quantity * (1 + l.wastePct / 100)));
    l.kind = "agreed";
  }
}

function fixedPrices(rooms: Room[], lines: Line[], t: RoomTemplate): Line[] {
  return rooms.flatMap((r) => {
    const own = lines.filter((l) => l.roomId === r.id);
    const fixed: FixedPrices | null = r.kind === "stairs" ? t.stairs : t.room;
    if (!fixed || !CATEGORIES.some((c) => fixed[c] > 0)) return own;
    const extra: Line[] = [];
    for (const c of CATEGORIES) {
      const price = r2(fixed[c] * r.count), covered = own.filter((l) => l.category === c && l.kind !== "addon");
      if (covered.length) share(covered, price);
      else if (price > 0)
        extra.push({
          roomId: r.id, room: r.name, task: `Agreed room price: ${c.toLowerCase()}`, product: "", note: "", category: c, unit: "item",
          quantity: r.count, wastePct: 0, costRate: 0, sellRate: fixed[c], cost: 0, sell: price, kind: "agreed", missingRate: false,
        });
    }
    return [...extra, ...own];
  });
}

function externalLines(p: Pricing): Line[] {
  const b = p.external.budget;
  const line = (task: string, category: Category, cost: number, sell: number, kind: Line["kind"]): Line => ({
    roomId: null, room: kind === "external" ? "Quote lines" : "Cost budget", task, product: "", note: "", category, unit: "item",
    quantity: 1, wastePct: 0, costRate: r2(cost), sellRate: r2(sell), cost: r2(cost), sell: r2(sell), kind, missingRate: false,
  });
  const costs: [string, Category, number][] = [
    ["Labour", "Labour", b.labour], ["Stock materials and consumables", "Consumables", b.stock], ["Floor coverings", "Materials", b.floor],
    ["One-off purchases", "Other", b.oneOff], ["Subcontractor costs", "Other", b.subcontract],
  ];
  return [
    ...p.external.lines.map((l) => line(l.description, l.category, 0, l.price, "external")),
    ...costs.filter((c) => c[2] > 0).map(([n, c, v]) => line(n, c, v, 0, "budget")),
  ];
}

function costJob(lines: Line[], p: Pricing, s: Settings): Costing {
  const categories = Object.fromEntries(CATEGORIES.map((c) => {
    const own = lines.filter((l) => l.category === c);
    return [c, { cost: r2(sum(own, "cost")), sell: r2(sum(own, "sell")) }];
  })) as Costing["categories"];
  const cost = r2(CATEGORIES.reduce((t, c) => t + categories[c].cost, 0));
  const sell = r2(CATEGORIES.reduce((t, c) => t + categories[c].sell, 0));
  const labour = categories.Labour.cost, external = p.basis === "external";
  const days = p.days ?? Math.max(1, Math.floor(labour / (s.fitterDay * p.fitters) + 1e-9));
  const fitterDays = days * p.fitters, crew = Math.max(fitterDays, 1), hol = s.holiday / 100;
  const jobCosts = external ? 0 : p.hotels + p.parking + p.hire + p.skips + p.otherCosts;
  const rebate = (sell * p.rebatePct) / 100;
  const employment = labour > 0
    ? (labour * hol) / (1 - hol) + ((s.employerNi + s.pension) / 100) * (labour / (1 - hol)) + s.otherFitter * crew
    : 0;
  const van = labour > 0 ? s.van * crew : 0;
  const grossProfit = sell - cost - jobCosts, contribution = grossProfit - rebate - employment - van;
  const contributionPct = sell ? (contribution / sell) * 100 : 0;
  const b = p.external.budget;
  const row = (task: string, inventory: string, account: string, description: string, amount: number) => ({ task, inventory, account, description, amount: r2(amount) });
  return {
    categories, cost, sell, margin: sell - cost, jobCosts, grossProfit, rebate, employment, van, contribution, contributionPct,
    status: contributionPct >= s.target ? "on_target" : contributionPct >= s.approval ? "below_target" : "approval_required",
    days, daysEstimated: p.days === null, fitters: p.fitters, fitterDays, labour,
    budget: [
      row("01", "LABOURSTD", "WIPLABOUR", "Labour", external ? b.labour : labour + categories.Other.cost),
      row("02", "<N/A>", "WIPSTKCOST", "Consumables", external ? b.stock : categories.Consumables.cost),
      row("03", "<N/A>", "WIPBGHTIN", "Bought In", external ? b.floor : categories.Materials.cost),
      row("04", "<N/A>", "WIPBGHTIN", "One Off Purchase", external ? b.oneOff : jobCosts),
      row("05", "SUBCONTRACT", "WIPSUBCONT", "Subcontract", external ? b.subcontract : 0),
      row("06", "RETRO", "WIPRETRO", "Retro", rebate),
    ],
  };
}
