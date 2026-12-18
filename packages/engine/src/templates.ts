import { z } from "zod";
import { PRICE_USES, type PriceUse } from "./schema.js";

/**
 * Fixed price room templates: the client's agreed answers, which fill in every room on the job, next to the agreed
 * prices. One field per row of the workbook: [label, key, type, where it applies, choices, note in the workbook].
 */
export type TemplateValue = string | number | boolean;
type FieldType = "num" | "yn" | "pick" | "text" | "finish" | "latex" | "spec";
export interface TemplateField { label: string; key: string; type: FieldType; on: "room" | "stair" | "both"; options?: Record<string, string>; note: string }

export const NO_UNDERLAY = "No underlay required";
const YN = "Yes or No";
const f = (label: string, key: string, type: FieldType, on: TemplateField["on"], note = "", options?: Record<string, string>): TemplateField => ({ label, key, type, on, note, options });

export const TEMPLATE_FIELDS: TemplateField[] = [
  f("Room width (m)", "dim.w", "num", "room", "Optional standard size: a plain rectangle with no doorways. The surveyor measures and changes it on site"),
  f("Room length (m)", "dim.l", "num", "room", "Give both width and length. Not used for rooms traced from a drawing or already drawn"),
  f("Fixed price – Materials (£)", "fix.Materials", "num", "both", "Required for rooms: the agreed price for the whole room, whatever its size. Stairway column optional"),
  f("Fixed price – Labour (£)", "fix.Labour", "num", "both", "Stairways with no fixed prices are priced at cost + margin"),
  f("Fixed price – Consumables (£)", "fix.Consumables", "num", "both", "Add-on works (steps 6 and 7) are priced on top in the standard way"),
  f("Fixed price – Other (£)", "fix.Other", "num", "both", "Optional: Other category items in the room, e.g. waste disposal"),
  f("Existing floor", "existing", "pick", "both", "", {
    none: "Bare subfloor, nothing to lift", carpet: "Carpet or carpet tiles", vinyl: "Vinyl or safety vinyl", lvt: "Vinyl tiles", timber: "Timber or laminate",
    ceramic: "Ceramic or stone tiles", other: "Other",
  }),
  f("Existing floor (if Other)", "existingOther", "text", "both", "Describe it"),
  f("Existing subfloor", "subtype", "pick", "both", "", { timber: "Timber", metal: "Metal", concrete: "Concrete", quarry: "Quarry tiles", ceramic: "Ceramic tiles", other: "Other" }),
  f("Existing subfloor (if Other)", "subtypeOther", "text", "both", "Describe it"),
  f("Subfloor condition", "subfloor", "pick", "both", "", {
    sound: "Sound, ready to lay", latex: "Minor defects, smooth with latex", ply: "Timber boards, ply overlay needed", screed: "Screed damaged, repair and latex",
  }),
  f("Subfloor area to repair (%)", "repairPct", "num", "room", "0 to 100. Latex and ply are priced on this share"),
  f("Uplift and recycle existing", "uplift", "yn", "both", YN),
  f("Existing floor stuck down (uplift +50%)", "upliftStuck", "yn", "both", YN),
  f("Asbestos check before uplift", "asb", "pick", "both", "The surveyor changes it when they check on site", {
    clear: "Asbestos register checked: no ACMs in this area", post2000: "Building constructed after 2000", acm: "ACMs present or suspected",
  }),
  f("Waste Disposal & Recycling", "wasteDisp", "yn", "both", "Yes or No. Only with uplift. Part of the fixed Other price"),
  f("Waste Disposal & Recycling cost (£)", "wasteCost", "num", "both", "Cost per room or stairway"),
  f("Prime and latex smooth", "latex", "yn", "both", YN),
  f("Latex product", "latexTask", "latex", "both", "From the Rates workbook. Blank: the standard latex for the finish"),
  f("Latex depth (% of standard 3 mm)", "latexAdj", "num", "both", "100 = standard 3 mm"),
  f("6mm ply overlay", "ply", "yn", "both", YN),
  f("Plywood cost per m² (£)", "plyRate", "num", "both", "Blank: the standard high-grade price"),
  f("Surface DPM", "dpm", "yn", "room", YN),
  f("New floor finish", "ftype", "finish", "both", "As on the Materials table"),
  f("Product name", "product", "text", "both", "Range and colour, as agreed with the client"),
  f("Product cost rate (£/m²)", "rate", "num", "both", "The agreed cost price. Kept on the job even if price lists change"),
  f("Waste (%)", "waste", "num", "both", "Blank: the standard waste for the finish"),
  f("Underlay", "underlay", "text", "both", `Product name, or "${NO_UNDERLAY}"`),
  f("Underlay cost rate (£/m²)", "underlayRate", "num", "both", "The agreed cost price"),
  f("Carpet fixing (broadloom)", "carpetFix", "pick", "both", "", {
    none: "No adhesive required (use grippers)", stick: "Stick down to subfloor", double: "Double-stick down with underlay",
  }),
  f("Tackifier adhesive (loose lay tiles)", "tackifier", "yn", "both", YN),
  f("Specialist adhesive", "specAdhTask", "spec", "both", "From the Rates workbook. Blank: none"),
  f("Cap and cove skirting", "cove", "yn", "room", "Yes or No. Safety vinyl, sheet vinyl and linoleum"),
  f("Sit-on skirting", "sitOn", "yn", "room", YN),
  f("Set-in skirting", "setIn", "yn", "room", YN),
  f("Doorways (rooms with no sketch)", "doors", "num", "room", "Rooms drawn on the sketch use the doorways placed on it"),
  f("Doorways need a threshold strip", "door.threshold", "yn", "room", "Yes or No. Each doorway, can be changed per doorway"),
  f("Doors need trimming", "door.trim", "yn", "room", YN),
  f("Clip-top door edges", "door.clip", "yn", "room", YN),
  f("Furniture or appliances to move (units)", "furnUnits", "num", "room", "Number of items. Priced on top of the fixed price as an add-on (step 7)"),
  f("People needed to move them", "furnMen", "num", "room", "Cost = the Rates workbook's cost per unit × units × people"),
  f("Fixed cost for moving (£)", "furnFixed", "num", "room", "Optional: a fixed cost instead of the calculation"),
  f("New nosings", "nosing", "yn", "stair", YN),
  f("Nosing product name", "nosingName", "text", "stair"),
  f("Nosing cost (£)", "nosingRate", "num", "stair", "The agreed cost price, as priced below"),
  f("Nosing priced", "nosingUnit", "pick", "stair", "", { each: "Per nosing", m: "Per metre, cut to length", len: "Per length supplied" }),
  f("Nosing length supplied (m)", "nosingLen", "num", "stair", "Only for Per length supplied"),
  f("Stair sides", "sides", "pick", "stair", "", { closed: "Walls both sides", one: "One open side (spindles or balustrade)", both: "Open both sides" }),
  f("Stair edge angles", "edgeAngles", "yn", "stair", YN),
  f("Bullnose or shaped bottom step", "bullnose", "yn", "stair", YN),
  f("Threshold strip at the bottom", "thBottom", "yn", "stair", YN),
  f("Threshold strip at the top", "thTop", "yn", "stair", YN),
  f("Surveyor notes", "notes", "text", "both", "Standard wording for the client's spec"),
];

const values = z.record(z.string().max(60), z.union([z.string().max(4000), z.number(), z.boolean()])).default({});
export const templateDetailsSchema = z.object({
  desc: z.string().max(1000).default(""),
  quoteText: z.string().max(4000).default(""),
  /** The answers given for rooms and for stairways, by `TEMPLATE_FIELDS` key. A field left blank in the workbook is absent. */
  room: values,
  stair: values,
  tasks: z.array(z.object({
    task: z.string().max(200),
    for: z.enum(["room", "stair", "both"]),
    /** `per` makes the quantity follow the room; otherwise `qty` is used. */
    qty: z.number().min(0).max(1_000_000),
    per: z.enum(["", "area", "perim"]),
    product: z.string().max(300).default(""),
    rate: z.number().min(0).max(1_000_000).nullable().default(null),
  })).max(100).default([]),
});
export type TemplateDetails = z.output<typeof templateDetailsSchema>;
export const TEMPLATE_PER = { area: "Floor area", perim: "Perimeter" } as const;

/** The units each use of a client price list can be priced in. */
export const PRICE_USE_UNITS: Record<PriceUse, readonly ("m2" | "m" | "each" | "step")[]> = {
  floor: ["m2"], uplift: ["m2"], latex: ["m2"], dpm: ["m2"], ply: ["m2"], furn: ["each"], cove: ["m"], siton: ["m"], setin: ["m"],
  threshold: ["m", "each"], trim: ["each"], clip: ["each"], nosing: ["step", "m"],
};
export const PRICE_USE_KEYS = Object.keys(PRICE_USES) as PriceUse[];
