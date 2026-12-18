import {
  CATEGORIES, FINISH, NO_UNDERLAY, TEMPLATE_FIELDS, TEMPLATE_PER, extraQuantity,
  type FixedPrices, type Material, type Opening, type Room, type TemplateDetails, type TemplateField, type TemplateValue,
} from "@surveypad/engine";
import type { Product } from "../../types";
import { finishKey, ofBase, ofFinish, productText, withFinish, withProduct } from "./products";

/** A fixed price room template as the server gives it: its prices, and the client's agreed answers for each room. */
export interface Template { id: string; name: string; client: string; room: FixedPrices; stairs: FixedPrices | null; ready?: boolean; details?: TemplateDetails }
export const templateLabel = (t: { client: string; name: string }) => `${t.client ? `${t.client} · ` : ""}${t.name}`;
export const isReady = (t: Template) => t.ready ?? CATEGORIES.some((c) => t.room[c] > 0);

const plain = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const part = (r: Room) => (r.kind === "stairs" ? "stair" as const : "room" as const);
const answers = (t: Template, r: Room): Record<string, TemplateValue> => t.details?.[part(r)] ?? {};
const tasksFor = (t: Template, r: Room) => t.details?.tasks.filter((x) => x.for === part(r) || x.for === "both") ?? [];

/** The doorway answers of the template, for doorways added later. */
export function doorDefaults(t: Template | null): Partial<Opening> {
  const v = t?.details?.room ?? {}, out: Partial<Opening> = {};
  for (const k of ["threshold", "trim", "clip"] as const) if (typeof v[`door.${k}`] === "boolean") out[k] = v[`door.${k}`] as boolean;
  return out;
}

/** Fills a room or stairway from its template: the template's answers replace the room's, and what it leaves blank stays. */
export function applyTemplate(r: Room, t: Template, items: Material[], products: Product[]): Room {
  const v = answers(t, r), tasks = tasksFor(t, r);
  let room: Room = { ...r, fixedOwn: null, extras: r.extras.filter((x) => !x.template) };
  if (!Object.keys(v).length && !tasks.length) return room;
  const n = (k: string) => Number(v[k]), yes = (k: string) => v[k] === true, has = (k: string) => k in v, words = (k: string, max: number) => String(v[k] ?? "").slice(0, max);
  if (has("ftype")) room = withFinish({ ...room, productId: null, product: "", rate: null, stock: null }, String(v.ftype), items, products).room;
  if (has("product")) {
    // An agreed rate makes it a custom product, so later price list changes don't touch it.
    const p = has("rate") ? undefined : ofFinish(products, finishKey(room)).find((x) => plain(x.name) === plain(v.product));
    room = p ? withProduct(room, p) : { ...room, productId: null, product: words("product", 250) };
  }
  if (has("rate")) room = { ...room, rate: n("rate"), productId: null };
  if (has("waste")) room = { ...room, wastePct: n("waste"), wasteManual: true, wasteOnBare: false };
  if (has("underlay")) {
    if (plain(v.underlay) === plain(NO_UNDERLAY)) room = { ...room, underlay: false, carpetFix: room.carpetFix === "double" ? "stick" : room.carpetFix };
    else {
      const p = ofBase(products, items, "underlay").find((x) => plain(x.name) === plain(v.underlay));
      room = { ...room, underlay: !!FINISH[room.finish].underlay, underlayName: (p?.name ?? words("underlay", 200)).slice(0, 200), underlayId: p && !has("underlayRate") ? p.id : null, ...(p ? { underlayRate: p.cost } : {}) };
    }
  }
  if (has("underlayRate")) room = { ...room, underlayRate: n("underlayRate"), underlayId: null };
  const put = <K extends keyof Room>(key: string, to: K, value: () => Room[K]) => { if (has(key)) room = { ...room, [to]: value() }; };
  put("existing", "existing", () => v.existing as Room["existing"]);
  put("existingOther", "existingOther", () => words("existingOther", 200));
  put("subtype", "subfloorType", () => v.subtype as Room["subfloorType"]);
  put("subtypeOther", "subfloorTypeOther", () => words("subtypeOther", 200));
  put("subfloor", "subfloor", () => v.subfloor as Room["subfloor"]);
  put("repairPct", "repairPct", () => n("repairPct"));
  put("uplift", "uplift", () => yes("uplift"));
  put("upliftStuck", "upliftStuck", () => yes("upliftStuck"));
  put("asb", "asbestos", () => v.asb as Room["asbestos"]);
  put("wasteDisp", "wasteDisposal", () => yes("wasteDisp"));
  put("wasteCost", "wasteDisposalCost", () => n("wasteCost"));
  put("latex", "latex", () => yes("latex"));
  put("latexTask", "latexTask", () => words("latexTask", 200));
  put("latexAdj", "latexDepthPct", () => n("latexAdj"));
  put("ply", "ply", () => yes("ply"));
  put("plyRate", "plyRate", () => n("plyRate"));
  put("dpm", "dpm", () => yes("dpm"));
  put("carpetFix", "carpetFix", () => (v.carpetFix === "none" ? "gripper" : v.carpetFix as Room["carpetFix"]));
  put("tackifier", "tackifier", () => yes("tackifier"));
  put("specAdhTask", "specialistAdhesive", () => true);
  put("specAdhTask", "specialistAdhesiveTask", () => words("specAdhTask", 200));
  put("cove", "cove", () => yes("cove"));
  put("sitOn", "sitOn", () => yes("sitOn"));
  put("setIn", "setIn", () => yes("setIn"));
  put("doors", "doors", () => n("doors"));
  put("furnUnits", "furnitureUnits", () => Math.round(n("furnUnits")));
  put("furnMen", "furniturePeople", () => Math.max(1, Math.round(n("furnMen"))));
  put("furnFixed", "furnitureFixed", () => n("furnFixed"));
  put("notes", "notes", () => words("notes", 4000));

  if (r.kind === "stairs") {
    const s = { ...room.stairs };
    if (has("nosing")) s.nosings = yes("nosing");
    if (["nosingName", "nosingRate", "nosingUnit", "nosingLen"].some(has)) s.nosingId = null;
    if (has("nosingName")) s.nosingName = words("nosingName", 200);
    if (has("nosingRate")) s.nosingRate = n("nosingRate");
    if (has("nosingUnit")) s.nosingUnit = v.nosingUnit as typeof s.nosingUnit;
    if (has("nosingLen")) s.nosingLength = n("nosingLen");
    if (has("sides")) s.sides = v.sides as typeof s.sides;
    if (has("bullnose")) s.bullnose = yes("bullnose");
    if (has("thBottom")) s.thresholdBottom = yes("thBottom");
    if (has("thTop")) s.thresholdTop = yes("thTop");
    s.thresholds = (s.thresholdTop ? 1 : 0) + (s.thresholdBottom ? 1 : 0);
    const angles = has("edgeAngles") ? yes("edgeAngles") : s.edgeAngleSides > 0;
    s.edgeAngleSides = angles ? (s.sides === "both" ? 2 : 1) : 0;
    room = { ...room, stairs: s };
  } else {
    const doors = doorDefaults(t), w = n("dim.w"), l = n("dim.l");
    if (Object.keys(doors).length) room = { ...room, openings: room.openings.map((o) => (o.kind === "door" ? { ...o, ...doors } : o)) };
    // The standard size is for a room nothing has been drawn or measured on yet.
    if (w > 0 && l > 0 && room.outlineOpen && !room.outline.length) {
      const k = Math.min(13 / w, 9 / l), a = Math.round(w * k * 1000) / 1000, b = Math.round(l * k * 1000) / 1000;
      room = { ...room, outlineOpen: false, outline: [[1, 1], [1 + a, 1], [1 + a, 1 + b], [1, 1 + b]], walls: [w, l, w, l], width: w, length: l, openings: [], dimNote: "" };
    }
    if (doors.trim !== undefined) room = { ...room, trims: doors.trim ? room.doors : 0 };
    if (doors.clip !== undefined) room = { ...room, clips: doors.clip ? room.doors : 0 };
  }
  return {
    ...room,
    extras: [...room.extras, ...tasks.map((x) => ({
      id: crypto.randomUUID(), task: x.task, description: x.product, quantity: x.per ? 0 : x.qty, per: x.per === "perim" ? "perimeter" as const : x.per || null, rate: x.rate, category: "Labour" as const, template: true,
    }))],
  };
}

/** The room's present answer to a template question. `null` = it doesn't apply, "mixed" = doorways differ. */
function answerOf(r: Room, k: string): TemplateValue | null {
  const s = r.stairs;
  switch (k) {
    case "existing": return r.existing;
    case "existingOther": return r.existingOther;
    case "subtype": return r.subfloorType;
    case "subtypeOther": return r.subfloorTypeOther;
    case "subfloor": return r.subfloor;
    case "repairPct": return r.repairPct ?? (r.subfloor === "sound" ? 0 : 100);
    case "uplift": return r.uplift;
    case "upliftStuck": return r.upliftStuck;
    case "asb": return r.asbestos;
    case "wasteDisp": return r.wasteDisposal;
    case "wasteCost": return r.wasteDisposalCost ?? 0;
    case "latex": return r.latex;
    case "latexTask": return r.latexTask || FINISH[r.finish].latex;
    case "latexAdj": return r.latexDepthPct;
    case "ply": return r.ply;
    case "plyRate": return r.plyRate ?? "";
    case "dpm": return r.dpm;
    case "ftype": return finishKey(r);
    case "product": return r.product;
    case "rate": return r.rate ?? "";
    case "waste": return r.wastePct;
    case "underlay": return FINISH[r.finish].underlay ? (r.underlay ? r.underlayName : NO_UNDERLAY) : null;
    case "underlayRate": return r.underlay ? r.underlayRate ?? "" : null;
    case "carpetFix": return r.finish === "broadloom" ? (r.carpetFix === "gripper" ? "none" : r.carpetFix) : null;
    case "tackifier": return r.tackifier;
    case "specAdhTask": return r.specialistAdhesive ? r.specialistAdhesiveTask : "";
    case "cove": return r.cove;
    case "sitOn": return r.sitOn;
    case "setIn": return r.setIn;
    case "doors": return r.outline.length ? null : r.doors;
    case "furnUnits": return r.furnitureUnits;
    case "furnMen": return r.furniturePeople;
    case "furnFixed": return r.furnitureFixed ?? "";
    case "nosing": return s.nosings;
    case "nosingName": return s.nosingName;
    case "nosingRate": return s.nosingRate ?? "";
    case "nosingUnit": return s.nosingUnit;
    case "nosingLen": return s.nosingLength ?? "";
    case "sides": return s.sides;
    case "edgeAngles": return s.edgeAngleSides > 0;
    case "bullnose": return s.bullnose;
    case "thBottom": return s.thresholdBottom;
    case "thTop": return s.thresholdTop;
    case "notes": return r.notes;
    default: return null;
  }
}
function doorAnswer(r: Room, k: "threshold" | "trim" | "clip"): TemplateValue | null {
  const all = r.openings.filter((o) => o.kind === "door").map((o) => o[k]);
  return !all.length ? null : all.every((x) => x === all[0]) ? all[0]! : "mixed";
}
const same = (f: TemplateField, a: TemplateValue | null, b: TemplateValue) =>
  a === null || (f.type === "yn" ? !!a === !!b : f.type === "num" ? Number(a) === Number(b) : String(a).trim() === String(b).trim());

/** What the surveyor changed from the template's answers, for the office check. */
export function templateChanges(r: Room, t: Template, items: Material[], products: Product[]): string[] {
  const v = answers(t, r), out: string[] = [];
  const show = (f: TemplateField, x: TemplateValue) => (x === "" ? "blank" : f.type === "yn" ? (x ? "Yes" : "No") : f.options?.[String(x)] ?? (f.type === "finish" ? items.find((m) => m.key === x)?.name ?? String(x) : String(x)));
  for (const f of TEMPLATE_FIELDS) {
    if (!(f.key in v) || /^(dim|fix)\./.test(f.key)) continue;
    const want = v[f.key]!, now = f.key.startsWith("door.") ? doorAnswer(r, f.key.slice(5) as "threshold" | "trim" | "clip") : answerOf(r, f.key);
    if (same(f, now, want)) continue;
    // A listed product is written on the room with its maker in front.
    if (f.key === "product" && products.some((p) => p.id === r.productId && plain(p.name) === plain(want) && productText(p) === r.product)) continue;
    out.push(`${f.label}: ${now === "mixed" ? "differs between doorways" : show(f, now!)} (template ${show(f, want)})`);
  }
  for (const x of tasksFor(t, r)) {
    const mine = r.extras.find((y) => y.template && y.task === x.task), per = x.per === "perim" ? "perimeter" : x.per || null;
    if (!mine) out.push(`${x.task} removed`);
    else if (mine.per !== per || (!per && mine.quantity !== x.qty)) out.push(`${x.task}: quantity ${extraQuantity(r, mine)} (template ${x.per ? TEMPLATE_PER[x.per].toLowerCase() : x.qty})`);
  }
  return out;
}
