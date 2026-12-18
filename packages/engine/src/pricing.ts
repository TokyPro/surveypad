import { FINISH, GRIPPER, MOVE_FURNITURE, OBSTACLE, TACKIFIER, THRESHOLD } from "./finishes.js";
import { roomSize, stairSizes } from "./geometry.js";
import { nosingCost } from "./stairs.js";
import { gbp, num, r2 } from "./money.js";
import { priceFromList, priceListBreakdown, sharePrice, wholeLengthRule, type AgreedItem } from "./pricelist.js";
import {
  CATEGORIES, OBSTACLES, type Category, type FixedPrices, type PriceList, type Pricing, type Rate, type Room, type RoomTemplate, type Settings,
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
  kind: "standard" | "material" | "addon" | "external" | "budget" | "agreed" | "order";
  missingRate: boolean;
  /** Names the line on its job, so a cost or a price typed for it finds it again. */
  key?: string;
  /** Where the line comes from when it isn't worked out by the survey rules. */
  source?: "product" | "added" | "template" | "photo";
  /** The task, photo or other item of the survey behind the line. */
  ref?: string;
  /** Length in metres behind a quantity of strips. */
  metres?: number;
  /** A cost typed on the Pricing tab, with the automatic one it replaces. */
  own?: { auto: number; note: string; by: string; at: number | null };
  /** Fixed price jobs: "room", "addon" or "standard". Price list jobs: an item code, "standard" or "surveyor". */
  priceSource?: string;
  /** The measured quantity an agreed price is charged on. */
  priceQuantity?: number;
  /** The material cost isn't on the price list: worked back from the standard margin. */
  assumed?: boolean;
}
export interface PriceInput {
  rooms: Room[];
  pricing: Pricing;
  rates: Rate[];
  /** Rates already fixed on the job by an earlier revision. They win over `rates`. */
  pinnedRates?: Record<string, Rate>;
  settings: Settings;
  template?: RoomTemplate | null;
  priceList?: PriceList | null;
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
  /** Price list jobs: the quote by agreed item, then what isn't on the list. */
  agreed?: { list: string; items: AgreedItem[]; extras: AgreedItem[] };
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
  source?: Line["source"];
  ref?: string;
}

const LABOUR_WORDS = /Install|Uplift|Apply|Fix |Cut |Remove|Move|Trim|Handling/;
const sum = (lines: Line[], k: "cost" | "sell") => lines.reduce((t, l) => t + l[k], 0);

export function priceJob(input: PriceInput): Priced {
  const { pricing, settings } = input;
  const book = new Map(input.rates.map((r) => [r.task, r]));
  const marginPct = (c: Category) =>
    pricing.basis === "standard" ? (pricing.marginOverride[c] ?? settings.margins[c]) : settings.margins[c];
  const warnings = new Set<string>();
  const rateOf = (task: string) => input.pinnedRates?.[task] ?? book.get(task);

  const build = (room: Room, d: Draft): Line | null => {
    let quantity = r2(d.quantity);
    if (!(quantity > 0)) return null;
    let unit = d.unit ?? "item";
    let category = d.category ?? "Labour";
    let costRate = num(d.rate);
    let missingRate = !(costRate > 0);
    if (d.task !== null) {
      const rate = rateOf(d.task);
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
      product: d.task === null && !d.material ? "" : (d.product ?? lengthOf(d, room)),
      note: d.note ?? "", category, unit, quantity, wastePct, costRate, sellRate,
      cost: r2(quantity * costRate * f), sell: r2(quantity * sellRate * f),
      kind: d.kind ?? "standard", missingRate,
    };
    line.key = [room.id, d.ref ?? "", line.task].join("|");
    if (d.material && !d.source) line.source = "product";
    if (d.source) line.source = d.source;
    if (d.ref) line.ref = d.ref;
    if (d.metres != null) line.metres = r2(d.metres * room.count);
    return line;
  };

  let lines: Line[];
  if (pricing.basis === "external") lines = externalLines(pricing);
  else {
    lines = input.rooms.flatMap((r) => draftRoom(r).map((d) => build(r, d)).filter((l): l is Line => !!l));
    wholeLengths(lines, rateOf);
    if (pricing.basis === "standard") ownCosts(lines, pricing, marginPct);
    lines = orderRules(lines, pricing);
    if (pricing.basis === "fixed") {
      if (input.template) lines = fixedPrices(input.rooms, lines, input.template);
      else warnings.add("No fixed price template is chosen, so rooms are priced at cost + margin");
    }
    if (pricing.basis === "pricelist") {
      if (input.priceList) lines = priceFromList(input.rooms, lines, input.priceList, settings.margins, rateOf);
      else warnings.add("The client price list of this job can't be found, so rooms are priced at cost + margin");
    }
  }

  const costing = costJob(lines, pricing, settings), list = pricing.basis === "pricelist" ? input.priceList : null;
  if (list) costing.agreed = { list: list.name || list.client, ...priceListBreakdown(input.rooms, lines, list) };
  const vat = pricing.reverseCharge ? 0 : r2((costing.sell * settings.vat) / 100);
  const waste = wasteTwice(lines, pricing);
  if (waste) warnings.add(waste);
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
    area: pricing.basis === "external" ? num(pricing.external.area) : rooms.reduce((t, r) => t + r.area * r.count, 0),
    missing: lines.filter((l) => l.missingRate).map((l) => `${l.room}: ${l.task}`),
    warnings: [...warnings],
  };
}

/** Strips are counted, so the line says which length they cover. */
const lengthOf = (d: Draft, r: Room) => (d.metres == null ? "" : `${r2(d.metres * r.count).toFixed(2)} m of ${d.task === THRESHOLD ? "thresholds" : "gripper"}`);

/** Share of the floor needing repair: nothing on a sound floor, all of it otherwise, unless the surveyor says. */
export const repairShare = (r: Room) => (r.repairPct ?? (r.subfloor === "sound" ? 0 : 100)) / 100;

/** Floorcovering for a 100 mm cove up every wall, doorways ignored. */
export function coveArea(r: Room): number {
  if (!r.cove || !FINISH[r.finish].canCove || r.kind === "stairs") return 0;
  const { perimeter } = roomSize(r);
  return perimeter > 0 ? r2(perimeter * 0.1 + 0.04) : 0;
}

/** Quantity of an added task: typed, or following the room's floor area or perimeter. */
export function extraQuantity(r: Room, x: Room["extras"][number]): number {
  if (!x.per || r.kind === "stairs") return x.quantity;
  const { area, perimeter } = roomSize(r);
  return r2(x.per === "area" ? area : perimeter);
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
    if (r.finish === "matting" && r.matWell)
      out.push({ task: null, quantity: 1, product: "Mat well frame - install or adjust", rate: r.matWellCost, ref: "mat well" });
  }
  for (const k of OBSTACLES) {
    const n = r.obstacles[k] ?? 0, { task, label } = OBSTACLE[k];
    if (!(n > 0)) continue;
    if (k === "ramp") {
      const width = num(r.rampWidth) || n * 0.9;
      out.push({ task, quantity: width, product: `${label}: ${width.toFixed(2)} m wide`, kind: "addon" });
    } else if (k === "wc" && num(r.wcCost) > 0) out.push({ task, quantity: n, product: `${label} (surveyor's price)`, ownRate: r.wcCost, kind: "addon" });
    else if (k === "other") out.push({ task, quantity: n, product: r.obstacleOther || label, rate: r.obstacleOtherCost, kind: "addon", ref: "other obstacle" });
    else out.push({ task, quantity: n, product: label, kind: "addon" });
  }
  for (const x of r.extras)
    out.push({ task: x.task, quantity: extraQuantity(r, x), product: x.description, rate: x.rate, category: x.category, kind: x.template ? "standard" : "addon", source: x.template ? "template" : "added", ref: x.id });
  return out;
}

const usesGripper = (r: Room) => r.finish === "broadloom" && r.carpetFix === "gripper";

const DOUBLE_STICK = "Double stick: underlay to subfloor and carpet to underlay";
function adhesive(r: Room, standard: string | undefined, area: number): Draft[] {
  if (r.specialistAdhesive && r.specialistAdhesiveTask) {
    const twice = r.finish === "broadloom" && r.carpetFix === "double" && r.underlay;
    return [{ task: r.specialistAdhesiveTask, quantity: twice ? area * 2 : area, product: twice ? DOUBLE_STICK : "Specialist adhesive" }];
  }
  if (r.finish === "loose_lay") return r.tackifier ? [{ task: TACKIFIER, quantity: area }] : [];
  if (!standard || usesGripper(r)) return [];
  return r.finish === "broadloom" && r.carpetFix === "double" && r.underlay
    ? [{ task: standard, quantity: area * 2, product: DOUBLE_STICK }]
    : [{ task: standard, quantity: area }];
}

function covering(r: Room, area: number, underlayArea: number, note: string): Draft[] {
  const info = FINISH[r.finish];
  const out: Draft[] = [{
    task: null, material: r.materialName || info.label, quantity: area, unit: "m2", product: r.product, rate: r.rate,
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
      { task: r.latexTask || FINISH[r.finish].latex, quantity: (latexArea * r.latexDepthPct) / 100, note: [note, depth].filter(Boolean).join("; ") },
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
  // Doorways are counted only on a room without a sketch and without openings placed on its walls.
  const counted = !r.openings.length && !r.outline.length, doors = counted ? r.doors : 0;
  const edge = Math.max(0, perimeter - (doors ? doors * 0.9 : r.openings.reduce((t, o) => t + o.width, 0)));
  const coved = r.cove && !!info.canCove;
  const out = covering(r, area + cove, area, cove ? `Includes ${cove.toFixed(2)} m² for 100 mm cove up the walls (assumed)` : "");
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
    ...thresholds(th.length + doors, th.reduce((t, o) => t + (o.width || 0.9), doors * 0.9)),
    { task: "Trimming a Door (trim bottom to fit floor height)", quantity: counted ? r.trims : r.openings.filter((o) => o.trim).length },
    { task: "Clip Top - Doors - Install & Fit", quantity: counted ? r.clips : r.openings.filter((o) => o.clip).length },
  );
  return out;
}

function nosings(s: Room["stairs"], steps: number, width: number): Draft {
  const cost = nosingCost(s), many = `${steps} nosing${steps === 1 ? "" : "s"}`;
  const line: Draft = { task: null, material: "Stair Nosings", unit: "each", quantity: steps, product: s.nosingName, rate: s.nosingRate, category: "Materials" };
  if (!cost || s.nosingUnit === "each") return line;
  if (s.nosingUnit === "m") return { ...line, rate: cost.each, note: `${gbp(cost.rate)}/m cut to ${width.toFixed(2)} m. ${many}` };
  if (!cost.lengths) return { ...line, rate: null };
  return {
    ...line, quantity: cost.lengths, rate: cost.rate,
    note: `${cost.perLength} nosing${cost.perLength === 1 ? "" : "s"} of ${width.toFixed(2)} m from each ${+s.nosingLength!.toFixed(2)} m length. ${many} = ${cost.lengths} length${cost.lengths === 1 ? "" : "s"}`,
  };
}

function stairs(r: Room): Draft[] {
  const g = stairSizes(r), info = FINISH[r.finish], s = r.stairs;
  if (!g) return [];
  const out = covering(r, r.wasteOnBare ? g.area : g.materialArea, g.materialArea, "");
  if (info.stairFit) out.push({ task: info.stairFit, quantity: g.area });
  else out.push({ task: "Stair Treads & Risers - Install & Fit - Carpet or Carpet Tile", quantity: g.stepMetres }, { task: info.fit, quantity: g.landingArea });
  if (usesGripper(r)) {
    const m = g.stepMetres * 2 + g.landingEdge;
    out.push({ task: GRIPPER, quantity: m / 1.52, metres: m });
  }
  out.push(...adhesive(r, "Adhesive Treads & Risers", g.area));
  if (r.uplift)
    out.push({ task: "Uplift Treads, Risers, Nosings & Recycle", quantity: g.stepMetres, ...stuck(r) }, { task: "Uplift & Recycle", quantity: g.landingArea, ...stuck(r), note: ["Landings", stuck(r).note].filter(Boolean).join("; ") }, ...wasteDisposal(r));
  out.push(...preparation(r, g.area, "Fix Plywood 6mm to Stair Treads and Risers"));
  if (s.nosings)
    out.push(
      { task: "Stair Nosings - Install & Fit", quantity: g.stepMetres }, { task: "Stair Nosings Adhesive", quantity: g.stepMetres },
      nosings(s, g.steps, g.width),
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

/** Lengths are bought whole for the job: the rooms' shares are added up and the rounding goes on the last line. */
function wholeLengths(lines: Line[], rateOf: (task: string) => Rate | undefined) {
  const surveyed = lines.filter((l) => l.source !== "photo");
  for (const task of new Set(surveyed.map((l) => l.task))) {
    const own = surveyed.filter((l) => l.task === task), last = own.at(-1)!, rule = wholeLengthRule(task, own[0]!.unit, rateOf(task));
    if (!rule) continue;
    const step = rule.count ? 1 : rule.length, total = own.reduce((t, l) => t + l.quantity, 0);
    const need = Math.max(1, Math.ceil(total / step - 1e-6)) * step, extra = need - total > 1e-6, pieces = Math.round(need / step);
    const m = own.reduce((t, l) => t + (l.metres ?? (rule.count ? l.quantity * rule.length : l.quantity)), 0);
    if (extra) reprice(last, last.quantity + need - total);
    const whole = `${m.toFixed(2)} m${own.length > 1 ? " in all on this job require" : " requires"} ${pieces} × ${rule.length} m ${/strip/i.test(task) ? "strip" : "length"}${pieces === 1 ? "" : "s"}${extra ? ", the extra priced here" : ""}`;
    last.note = [last.note, whole].filter(Boolean).join("; ");
  }
}

/** Costs typed on the Pricing tab replace the automatic ones; the price follows from the job's margin. */
function ownCosts(lines: Line[], p: Pricing, marginPct: (c: Category) => number) {
  for (const l of lines) {
    const o = p.costOwn[l.key ?? ""];
    if (!o) continue;
    l.own = { auto: l.costRate, note: o.note, by: o.by, at: o.at };
    l.costRate = r2(o.rate);
    l.sellRate = r2(l.costRate / (1 - marginPct(l.category) / 100));
    l.missingRate = false;
    reprice(l, l.quantity);
  }
}

/** The same waste may be paid for twice: charged to the customer on rooms and again under the job's costs. */
export function wasteTwice(lines: Line[], p: Pricing): string | null {
  const own = lines.filter((l) => l.category === "Other" && /waste/i.test(l.task) && l.cost > 0);
  if (!(p.skips > 0) || !own.length || p.basis === "external") return null;
  return `Check the waste costs: this job has ${[...new Set(own.map((l) => l.task))].join(", ")} (${gbp(sum(own, "cost"))} cost, charged to the customer) and Skips and waste (${gbp(p.skips)}) under Additional Job Costs. Make sure the same waste isn't costed twice.`;
}

/** The floorcovering an order rule applies to: its product, or the finish when no product is named. */
export const orderKey = (l: Pick<Line, "product" | "task">) => l.product || l.task;

/** Minimum order and box size: the job's total of a product is raised, and the extra shown as its own line. */
function orderRules(lines: Line[], p: Pricing): Line[] {
  const done = new Set<string>();
  return lines.flatMap((l) => {
    const key = orderKey(l), rule = p.orderRules[key];
    if (l.kind !== "material" || !rule || done.has(key) || !(rule.min > 0 || rule.box > 0)) return [l];
    done.add(key);
    const need = r2(lines.filter((x) => x.kind === "material" && orderKey(x) === key).reduce((t, x) => t + x.quantity * (1 + x.wastePct / 100), 0));
    const least = Math.max(need, rule.min);
    const order = rule.box > 0 ? Math.ceil(least / rule.box - 1e-9) * rule.box : least, extra = r2(order - need);
    if (!(extra > 0.004)) return [l];
    const why = [rule.min > 0 && `the minimum order of ${rule.min} m²`, rule.box > 0 && `${rule.box} m² boxes`].filter(Boolean).join(" and ");
    const x: Line = {
      ...l, kind: "order", wastePct: 0, own: undefined, key: `${l.key}|order`,
      note: `Extra to meet ${why}: ordering ${r2(order).toFixed(2)} m² for ${need.toFixed(2)} m² needed on this job (with waste)`,
    };
    reprice(x, extra);
    return [l, x];
  });
}

/** The agreed prices of a room: the surveyor's own for it, or the template's. Null when it has none. */
export function agreedPrices(r: Room, t: RoomTemplate | null | undefined): FixedPrices | null {
  const p = r.fixedOwn ?? (r.kind === "stairs" ? t?.stairs : t?.room);
  return p && CATEGORIES.some((c) => p[c] > 0) ? p : null;
}

function fixedPrices(rooms: Room[], lines: Line[], t: RoomTemplate): Line[] {
  return rooms.flatMap((r) => {
    const own = lines.filter((l) => l.roomId === r.id);
    const fixed = agreedPrices(r, t);
    if (!fixed) {
      for (const l of own) l.priceSource = "standard";
      return own;
    }
    for (const l of own) if (l.kind === "addon") l.priceSource = "addon";
    const extra: Line[] = [];
    for (const c of CATEGORIES) {
      const price = r2(fixed[c] * r.count), covered = own.filter((l) => l.category === c && l.kind !== "addon");
      if (covered.length) sharePrice(covered, price, "room");
      else if (price > 0)
        extra.push({
          roomId: r.id, room: r.name, task: `Agreed room price: ${c.toLowerCase()}`, product: "", note: "", category: c, unit: "item",
          quantity: r.count, wastePct: 0, costRate: 0, sellRate: fixed[c], cost: 0, sell: price, kind: "agreed", missingRate: false,
          key: `${r.id}||agreed:${c}`, priceSource: "room",
        });
    }
    return [...extra, ...own];
  });
}

function externalLines(p: Pricing): Line[] {
  const b = p.external.budget;
  const line = (task: string, category: Category, cost: number, sell: number, kind: Line["kind"]): Line => ({
    roomId: null, room: kind === "external" ? "Quote lines" : "Cost budget (not on the quote)", task, product: "", note: "", category, unit: "item",
    quantity: 1, wastePct: 0, costRate: r2(cost), sellRate: r2(sell), cost: r2(cost), sell: r2(sell), kind, missingRate: false,
  });
  const costs: [string, Category, number][] = [
    ["Labour", "Labour", b.labour], ["Stock materials and consumables", "Consumables", b.stock], ["Floor coverings", "Materials", b.floor],
    ["One-off purchases", "Other", b.oneOff], ["Subcontractor costs", "Other", b.subcontract],
  ];
  return [
    ...p.external.lines.map((l) => line(l.description || "(no description)", l.category, 0, l.price, "external")),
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
