import { z } from "zod";

/** A blank box is null, never zero: "not measured yet" and "0" mean different things on a survey. */
const amount = z.number().min(0).max(1_000_000).nullable().default(null);
const flag = z.boolean().default(false);
const text = (max: number) => z.string().max(max).default("");

export const FINISHES = [
  "carpet_tile", "broadloom", "safety_vinyl", "sheet_vinyl", "linoleum", "lvt", "timber", "matting", "rubber", "loose_lay",
] as const;
export const CATEGORIES = ["Materials", "Labour", "Consumables", "Other"] as const;
export const OBSTACLES = ["radiator", "pipework", "wc", "furniture", "floorbox", "ramp", "access"] as const;

export type Finish = (typeof FINISHES)[number];
export type Category = (typeof CATEGORIES)[number];
export type Obstacle = (typeof OBSTACLES)[number];

export const openingSchema = z.object({
  id: z.string().max(60),
  wall: z.number().int().min(0).max(60).default(0),
  width: z.number().positive().max(50).default(0.9),
  threshold: z.boolean().default(true),
  trim: flag,
  clip: flag,
});

export const extraTaskSchema = z.object({
  id: z.string().max(60),
  /** A task name from the rate book, or null for a custom item described in `description`. */
  task: z.string().max(200).nullable().default(null),
  description: text(300),
  quantity: z.number().min(0).max(1_000_000).default(1),
  rate: amount,
  category: z.enum(CATEGORIES).default("Labour"),
});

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
});

export const roomSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["room", "stairs"]).default("room"),
  /** Identical rooms: one is surveyed, `count` are quoted. */
  count: z.number().int().min(1).max(500).default(1),
  /** Corners of the sketch on the drawing grid. Empty = a plain width x length rectangle. */
  outline: z.array(z.tuple([z.number(), z.number()])).max(60).default([]),
  walls: z.array(z.number().positive().max(1000).nullable()).max(60).default([]),
  width: amount,
  length: amount,
  openings: z.array(openingSchema).max(60).default([]),

  finish: z.enum(FINISHES).default("carpet_tile"),
  productId: z.string().max(60).nullable().default(null),
  product: text(250),
  rate: amount,
  wastePct: z.number().min(0).max(200).default(5),
  wasteManual: flag,
  underlay: flag,
  underlayName: text(200),
  underlayRate: amount,
  carpetFix: z.enum(["gripper", "stick", "double"]).default("gripper"),
  tackifier: flag,

  existing: z.enum(["", "none", "carpet", "vinyl", "lvt", "timber", "ceramic", "other"]).default(""),
  subfloorType: z.enum(["", "timber", "metal", "concrete", "quarry", "ceramic", "other"]).default(""),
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
  extras: z.array(extraTaskSchema).max(100).default([]),
  stairs: stairsSchema.prefault({}),
  notes: text(4000),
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

const cost = z.number().min(0).max(1_000_000).default(0);
export const fixedPricesSchema = z.object({ Materials: cost, Labour: cost, Consumables: cost, Other: cost });
export const externalSchema = z.object({
  lines: z.array(z.object({
    id: z.string().max(60),
    description: text(1000),
    category: z.enum(CATEGORIES).default("Materials"),
    price: cost,
  })).max(200).default([]),
  budget: z.object({ labour: cost, stock: cost, floor: cost, oneOff: cost, subcontract: cost }).prefault({}),
});

/** The pricing choices kept on a job, apart from its rooms. */
export const pricingSchema = z.object({
  basis: z.enum(["standard", "fixed", "external"]).default("standard"),
  templateId: z.string().max(60).nullable().default(null),
  marginOverride: marginsSchema.partial().default({}),
  marginReason: text(500),
  reverseCharge: flag,
  days: z.number().positive().max(1000).nullable().default(null),
  fitters: z.number().int().min(1).max(100).default(2),
  hotels: cost, parking: cost, hire: cost, skips: cost, otherCosts: cost,
  rebatePct: pct().default(0),
  /** Minimum order and box size in m2, by product name. */
  orderRules: z.record(z.string().max(250), z.object({ min: cost, box: cost })).default({}),
  external: externalSchema.prefault({}),
  showRoomPrices: flag,
  quoteText: text(4000),
});
export type Pricing = z.output<typeof pricingSchema>;

export type FixedPrices = z.output<typeof fixedPricesSchema>;
export interface RoomTemplate { id: string; name: string; client: string; room: FixedPrices; stairs: FixedPrices | null }
