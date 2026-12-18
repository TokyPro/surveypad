import { z } from "zod";

/** A blank box is null, never zero: "not measured yet" and "0" mean different things on a survey. */
const amount = z.number().min(0).max(1_000_000).nullable().default(null);
const flag = z.boolean().default(false);
const text = (max: number) => z.string().max(max).default("");

export const FINISHES = [
  "carpet_tile", "broadloom", "safety_vinyl", "sheet_vinyl", "linoleum", "lvt", "timber", "matting", "rubber", "loose_lay",
] as const;
export const CATEGORIES = ["Materials", "Labour", "Consumables", "Other"] as const;
export const OBSTACLES = ["radiator", "pipework", "wc", "furniture", "floorbox", "ramp", "access", "other"] as const;

export type Finish = (typeof FINISHES)[number];
export type Category = (typeof CATEGORIES)[number];
export type Obstacle = (typeof OBSTACLES)[number];

export const openingSchema = z.object({
  id: z.string().max(60),
  kind: z.enum(["door", "stairs"]).default("door"),
  wall: z.number().int().min(0).max(60).default(0),
  /** 0 = not measured yet. */
  width: z.number().min(0).max(50).default(0.9),
  /** Metres from the corner at the start or the end of the wall. null = not measured yet. */
  dist: z.number().min(0).max(1000).nullable().default(null),
  from: z.enum(["start", "end"]).default("start"),
  /** Where it was dropped along the sketched wall, from 0 to 1. */
  t: z.number().min(0).max(1).default(0.5),
  /** The distance was worked out from the sketch: to be confirmed with a tape. */
  est: flag,
  threshold: z.boolean().default(true),
  trim: flag,
  clip: flag,
  note: text(500),
});

export type Opening = z.output<typeof openingSchema>;

export const extraTaskSchema = z.object({
  id: z.string().max(60),
  /** A task name from the rate book, or null for a custom item described in `description`. */
  task: z.string().max(200).nullable().default(null),
  description: text(300),
  quantity: z.number().min(0).max(1_000_000).default(1),
  /** The quantity follows the room: its floor area or its perimeter. */
  per: z.enum(["area", "perimeter"]).nullable().default(null),
  rate: amount,
  category: z.enum(CATEGORIES).default("Labour"),
  /** Put on the room by its fixed-price template: covered by the agreed price, not an add-on. */
  template: flag,
});

const point = z.tuple([z.number().min(-1000).max(1000), z.number().min(-1000).max(1000)]);
export const stairsSchema = z.object({
  steps: z.number().int().min(0).max(500).nullable().default(null),
  width: amount,
  riser: amount,
  tread: amount,
  landings: z.number().int().min(0).max(50).default(0),
  nosings: flag,
  nosingName: text(200),
  nosingRate: amount,
  thresholds: z.number().int().min(0).max(2).default(0),
  edgeAngleSides: z.number().int().min(0).max(2).default(0),
  /** The sketched outline on the drawing grid, closed once `drawn`. */
  outline: z.array(point).max(60).default([]),
  drawn: flag,
  /** Walking line up the middle of the outline, bottom step first, and the width of the band on the grid. */
  route: z.array(point).max(30).default([]),
  bandWidth: z.number().min(0).max(100).default(0),
  /** What happens at each corner of the walking line. */
  turns: z.array(z.object({ type: z.enum(["landing", "winders"]).default("landing"), steps: z.number().int().min(0).max(50).default(3) })).max(30).default([]),
  /** Steps on each flight set by hand. null = shared out by the sketch. */
  split: z.array(z.number().int().min(0).max(500)).max(30).nullable().default(null),
  sides: z.enum(["closed", "one", "both"]).default("closed"),
  bullnose: flag,
  thresholdTop: flag,
  thresholdBottom: flag,
  nosingId: z.string().max(60).nullable().default(null),
  nosingUnit: z.enum(["each", "m", "len"]).default("each"),
  /** Length supplied in metres, with nosingUnit "len". */
  nosingLength: amount,
});

const cost = z.number().min(0).max(1_000_000).default(0);
export const fixedPricesSchema = z.object({ Materials: cost, Labour: cost, Consumables: cost, Other: cost });

export const roomSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["room", "stairs"]).default("room"),
  /** Identical rooms: one is surveyed, `count` are quoted. */
  count: z.number().int().min(1).max(500).default(1),
  /** Corners of the sketch on the drawing grid. Empty = a plain width x length rectangle. */
  outline: z.array(z.tuple([z.number(), z.number()])).max(60).default([]),
  walls: z.array(z.number().positive().max(1000).nullable()).max(60).default([]),
  /** The sketch was started and isn't closed yet. */
  outlineOpen: flag,
  /** Shown beside the measurements, e.g. that they were read off a drawing. */
  dimNote: text(500),
  /** Place on the job's plan, in metres. */
  x: z.number().min(-10_000).max(10_000).default(0),
  y: z.number().min(-10_000).max(10_000).default(0),
  width: amount,
  length: amount,
  openings: z.array(openingSchema).max(60).default([]),
  /** Doorways of a room without a sketch: only counted, at 0.9 m each. */
  doors: z.number().int().min(0).max(1000).default(0),
  trims: z.number().int().min(0).max(1000).default(0),
  clips: z.number().int().min(0).max(1000).default(0),

  finish: z.enum(FINISHES).default("carpet_tile"),
  /** A finish added to the materials list, named here and worked out as `finish`. */
  material: text(60),
  materialName: text(120),
  productId: z.string().max(60).nullable().default(null),
  product: text(250),
  rate: amount,
  wastePct: z.number().min(0).max(200).default(5),
  wasteManual: flag,
  /** Stairways: the waste was worked out from whole units, so it is measured on the bare treads, risers and landings. */
  wasteOnBare: flag,
  underlay: flag,
  underlayId: z.string().max(60).nullable().default(null),
  underlayName: text(200),
  underlayRate: amount,
  carpetFix: z.enum(["gripper", "stick", "double"]).default("gripper"),
  tackifier: flag,
  /** Replaces the finish's own adhesive. */
  specialistAdhesive: flag,
  specialistAdhesiveTask: text(200),
  matWell: flag,
  matWellCost: amount,
  /** Warehouse stock used instead of the product chosen. */
  stock: z.object({ item: text(120), name: text(300), from: text(200), proxy: flag, product: text(250), rate: amount, productId: z.string().max(60).nullable().default(null) }).nullable().default(null),
  stockSeen: text(120),

  existing: z.enum(["", "none", "carpet", "vinyl", "lvt", "timber", "ceramic", "other"]).default(""),
  existingOther: text(200),
  subfloorType: z.enum(["", "timber", "metal", "concrete", "quarry", "ceramic", "other"]).default(""),
  subfloorTypeOther: text(200),
  subfloor: z.enum(["", "sound", "latex", "ply", "screed"]).default(""),
  moisture: z.number().min(0).max(100).nullable().default(null),
  repairPct: z.number().min(0).max(100).nullable().default(null),
  uplift: flag,
  upliftStuck: flag,
  asbestos: z.enum(["", "clear", "post2000", "acm"]).default(""),
  wasteDisposal: flag,
  wasteDisposalCost: amount,
  latex: flag,
  latexDepthPct: z.number().min(10).max(400).default(100),
  /** Another latex screed than the finish's standard one. */
  latexTask: text(200),
  /** Ticked by the condition chosen, not by the surveyor: unticked again when the condition changes. */
  autoPrep: z.array(z.enum(["dpm", "latex", "ply"])).max(3).default([]),
  ply: flag,
  plyRate: amount,
  dpm: flag,
  cove: flag,
  sitOn: flag,
  setIn: flag,

  furnitureUnits: z.number().int().min(0).max(5000).default(0),
  furniturePeople: z.number().int().min(1).max(50).default(1),
  furnitureFixed: amount,
  obstacles: z.partialRecord(z.enum(OBSTACLES), z.number().int().min(0).max(1000)).default({}),
  rampWidth: amount,
  wcCost: amount,
  obstacleOther: text(300),
  obstacleOtherCost: amount,
  extras: z.array(extraTaskSchema).max(100).default([]),
  stairs: stairsSchema.prefault({}),
  notes: text(4000),
  /** Client price list jobs: the code of the item chosen for the floor finish. */
  priceItem: z.string().max(60).nullable().default(null),
  /** Client price list jobs: the surveyor's own price per unit for lines that are not on the list, by line key. */
  priceOverrides: z.record(z.string().max(700), cost).default({}),
  /** Fixed price jobs: the surveyor's own agreed prices for this room, instead of the template's. */
  fixedOwn: fixedPricesSchema.extend({ reason: text(500), by: text(120), at: z.number().nullable().default(null) }).nullable().default(null),
});
export type RoomInput = z.input<typeof roomSchema>;
export type RoomData = z.output<typeof roomSchema>;
export type Room = RoomData & { id: string };
export const newRoom = (data: RoomInput): RoomData => roomSchema.parse(data);

export const rateSchema = z.object({
  task: z.string().trim().min(1).max(200),
  unit: z.string().max(40).default("m2"),
  category: z.enum(CATEGORIES),
  /** null = priced per job by the surveyor. */
  cost: z.number().min(0).max(1_000_000).nullable(),
  /** "sell": the figure is the price charged to the client and the cost is worked back from the margin. */
  basis: z.enum(["cost", "sell"]).default("cost"),
  group: text(200),
  note: text(1000),
});
export type Rate = z.output<typeof rateSchema>;

const pct = (max = 100) => z.number().min(0).max(max);
export const marginsSchema = z.object({ Materials: pct(95), Labour: pct(95), Consumables: pct(95), Other: pct(95) });
export const settingsSchema = z.object({
  margins: marginsSchema,
  vat: pct(),
  fitterDay: z.number().positive().max(10000),
  van: z.number().min(0).max(10000),
  otherFitter: z.number().min(0).max(10000),
  employerNi: pct(),
  pension: pct(),
  holiday: pct(90),
  target: pct(),
  approval: pct(),
  surveyDays: z.number().int().min(1).max(60),
  quoteHours: z.number().int().min(1).max(720),
});
export type Settings = z.output<typeof settingsSchema>;
export const DEFAULT_SETTINGS: Settings = {
  margins: { Materials: 35, Labour: 35, Consumables: 35, Other: 35 },
  vat: 20, fitterDay: 150, van: 40, otherFitter: 5, employerNi: 13.5, pension: 3, holiday: 13,
  target: 20, approval: 15, surveyDays: 3, quoteHours: 24,
};

export const externalSchema = z.object({
  lines: z.array(z.object({
    id: z.string().max(60),
    description: text(1000),
    category: z.enum(CATEGORIES).default("Materials"),
    price: cost,
  })).max(200).default([]),
  budget: z.object({ labour: cost, stock: cost, floor: cost, oneOff: cost, subcontract: cost }).prefault({}),
  /** Total floor area in m2 (optional). */
  area: amount,
});

/** The pricing choices kept on a job, apart from its rooms. */
export const pricingSchema = z.object({
  basis: z.enum(["standard", "fixed", "external", "pricelist"]).default("standard"),
  templateId: z.string().max(60).nullable().default(null),
  /** With basis "pricelist": the client price list (library document "pricelists"). */
  priceListId: z.string().max(60).nullable().default(null),
  marginOverride: marginsSchema.partial().default({}),
  marginReason: text(500),
  reverseCharge: flag,
  days: z.number().positive().max(1000).nullable().default(null),
  fitters: z.number().int().min(1).max(100).default(2),
  hotels: cost, parking: cost, hire: cost, skips: cost, otherCosts: cost,
  rebatePct: pct().default(0),
  /** Minimum order and box size in m2, by product name. */
  orderRules: z.record(z.string().max(250), z.object({ min: cost, box: cost })).default({}),
  /** The surveyor's own cost per unit, by line key. Cost + margin jobs only. */
  costOwn: z.record(z.string().max(700), z.object({ rate: cost, note: text(1000), by: text(120), at: z.number().nullable().default(null) })).default({}),
  external: externalSchema.prefault({}),
  showRoomPrices: flag,
  quoteText: text(4000),
});
export type Pricing = z.output<typeof pricingSchema>;

export type FixedPrices = z.output<typeof fixedPricesSchema>;
export interface RoomTemplate { id: string; name: string; client: string; room: FixedPrices; stairs: FixedPrices | null }

/** A client price list, as kept in the library document "pricelists". Blank material cost or waste = not stated. */
const stated = z.union([z.number(), z.literal(""), z.null()]).default("");
export const PRICE_USES = {
  floor: "Floor finish (supply and fit)",
  uplift: "Uplift",
  latex: "Latex / screed",
  dpm: "DPM",
  ply: "Ply",
  cove: "Cove skirting",
  siton: "Sit-on skirting",
  setin: "Set-in skirting",
  threshold: "Threshold strip",
  trim: "Door trimming",
  clip: "Clip-top",
  nosing: "Nosing",
  furn: "Furniture or appliance move",
} as const;
export type PriceUse = keyof typeof PRICE_USES;
export const PRICE_UNITS = { m2: "m²", m: "m", each: "each", step: "step" } as const;
export const priceListItemSchema = z.object({
  code: z.string().max(60),
  desc: text(1000),
  unit: z.enum(["m2", "m", "each", "step"]),
  price: z.number().min(0).max(1_000_000),
  mat: stated,
  waste: stated,
  use: z.enum([...(Object.keys(PRICE_USES) as PriceUse[]), "task"]),
  task: text(200),
  ftype: text(60),
});
export const priceListSchema = z.object({
  id: z.string().max(60),
  name: text(200),
  client: text(200),
  rebate: z.number().min(0).max(100).default(0),
  items: z.array(priceListItemSchema).max(2000).default([]),
  /** No longer in the uploaded workbook, kept for the jobs already priced from it: not offered on other jobs. */
  retired: z.boolean().optional(),
});
export type PriceListItem = z.output<typeof priceListItemSchema>;
export type PriceList = z.output<typeof priceListSchema>;
