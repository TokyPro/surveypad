import { z } from "zod";
import { FINISH } from "./finishes.js";
import { roomSize, stairSizes } from "./geometry.js";
import { docAddress, docProject, docSite, furnitureMoves, lineTitle, plainDay, sheetNo, yesNo, type DocJob, type SheetsData } from "./sheets.js";
import type { Costing, Line } from "./pricing.js";
import type { Room } from "./schema.js";

/* Risk assessments and method statement: what comes from Crown's workbooks, and the rules that draft them for a job. */

const text = (max: number) => z.string().max(max), level = z.number().int().min(0).max(5);
/** Activity or hazard, risk factors, likelihood, severity, control measures, residual likelihood and severity, who applies the controls. */
export const hazardSchema = z.tuple([text(1000), text(2000), level, level, text(8000), level, level, text(300)]);
export type Hazard = z.output<typeof hazardSchema>;
const gradeSchema = z.object({ score: level, rating: text(60), def: text(1000), guide: text(1000) });
export const raLibrarySchema = z.object({
  /** Said beside the file name wherever the assessments are named. */
  version: text(120).default(""),
  ras: z.array(z.object({ no: text(20).min(1), title: text(200), hz: z.array(hazardSchema).min(1).max(200) })).min(1).max(200),
  company: z.object({
    name: text(200).default(""), assessor: text(200).default(""), approver: text(200).default(""), review: text(200).default(""), refFormat: text(500).default(""), waste: text(120).default(""),
    contacts: z.array(z.object({ name: text(200), phone: text(120) })).max(20).default([]),
    accreditations: z.array(z.object({ name: text(200), expiry: text(10), notes: text(500).default("") })).max(50).default([]),
  }).optional(),
  matrix: z.object({
    likelihood: z.array(gradeSchema).max(5), severity: z.array(gradeSchema).max(5),
    bands: z.array(z.object({ band: text(60), min: z.number().int(), max: z.number().int(), action: text(1000) })).min(1).max(10),
    notes: z.array(text(2000)).max(20).default([]),
  }).optional(),
  asbestos: z.array(z.object({ a: text(2000), b: text(1000), c: text(4000) })).max(300).optional(),
});
export type RaLibrary = z.output<typeof raLibrarySchema>;

const optionSchema = z.object({ key: text(60).min(1), label: text(300), text: text(8000).default("") });
export const MS_LISTS = { prep: "Preparation", uplift: "Uplift", inst: "Installation", plant: "Plant", ppe: "PPE", public: "Public", permits: "Permits" } as const;
export type MsList = keyof typeof MS_LISTS;
const options = z.array(optionSchema).max(200).default([]);
export const msLibrarySchema = z.object({
  name: text(200), version: text(120).default(""),
  sections: z.array(z.object({ key: text(60).min(1), no: text(20).default(""), heading: text(300), text: text(12_000).default(""), def: z.boolean().default(true) })).min(1).max(100),
  prep: options, uplift: options, inst: options, plant: options, ppe: options, public: options, permits: options,
});
export type MsLibrary = z.output<typeof msLibrarySchema>;

export const coshhLibrarySchema = z.object({
  version: text(120).default(""),
  items: z.array(z.object({
    ref: text(20).min(1), name: text(300).min(1), cat: text(200).default(""),
    coshhDate: text(60).default(""), coshhVer: text(60).default(""), coshhChecked: text(60).default(""),
    sdsDate: text(60).default(""), sdsVer: text(60).default(""), sdsChecked: text(60).default(""),
    by: text(120).default(""), use: z.array(text(300)).max(100).default([]),
  })).min(1).max(3000),
});
export type CoshhLibrary = z.output<typeof coshhLibrarySchema>;
export type CoshhItem = CoshhLibrary["items"][number];
export interface RamsLibrary { ra: RaLibrary; raSource: string; ms: MsLibrary; coshh: CoshhLibrary; coshhSource: string }

/* ---- what the job involves ---- */

export const raKey = (no: string) => `RA-${no.replace(/\D/g, "").padStart(2, "0")}`;
const OCCUPIED = ["School", "Care home", "Hospital or clinic"], HOUSING = ["Social housing", "Student accommodation"];

/** What the work involves, from the rooms, the stairways and the priced lines. */
export function ramsFacts(j: DocJob, rooms: Room[], lines: Line[]) {
  const has = (re: RegExp) => lines.some((l) => re.test(l.task)), any = (test: (r: Room) => unknown) => rooms.some((r) => !!test(r));
  const finish = (...f: Room["finish"][]) => any((r) => f.includes(r.finish)), welds = (r: Room) => !!FINISH[r.finish].weld, stair = (r: Room) => r.kind === "stairs";
  return {
    uplift: any((r) => r.uplift), stripper: any((r) => r.uplift && r.upliftStuck), manual: any((r) => r.uplift && !r.upliftStuck), chisel: any((r) => r.uplift && r.existing === "ceramic"),
    acm: any((r) => r.asbestos === "acm"), latex: any((r) => r.latex), ply: any((r) => r.ply), dpm: any((r) => r.dpm),
    sheet: finish("sheet_vinyl", "safety_vinyl", "linoleum"), vinyl: finish("sheet_vinyl", "safety_vinyl"), lino: finish("linoleum"),
    anyCove: any((r) => r.cove), vinylFlat: any((r) => !r.cove && (r.finish === "sheet_vinyl" || r.finish === "safety_vinyl")), coveSheet: any((r) => r.cove && welds(r)),
    live: j.liveSite === "yes", adhesive: has(/adhesive|tackifier/i), stairs: any(stair), epoxy: has(/epoxy|resin/i),
    occupied: j.liveSite === "yes" || OCCUPIED.includes(j.siteType), secure: j.secureSite, housing: HOUSING.includes(j.siteType),
    weld: any(welds), broadloom: finish("broadloom"), carpetTile: finish("carpet_tile"), lvt: finish("lvt"), loose: finish("loose_lay"),
    rubber: finish("rubber"), matting: finish("matting"), timber: finish("timber"), nosings: any((r) => stair(r) && r.stairs.nosings),
    thresholds: has(/threshold|door bar|cover strip|edge profile|ramp/i), matWell: any((r) => r.matWell),
    concrete: any((r) => r.latex && r.subfloorType === "concrete"), sand: any((r) => r.latex && r.subfloor === "screed"), grind: has(/grind|epoxy|shot ?blast|scabbl/i),
    furniture: any(furnitureMoves), washroom: any((r) => /\b(wc|toilet|washroom|bathroom|shower|cloakroom)s?\b/i.test(r.name)) || has(/\bwc|toilet|sanitary/i),
  };
}
export type RamsFacts = ReturnType<typeof ramsFacts>;
type Rule = (f: RamsFacts) => boolean;

/** Which risk assessments a job needs. Lone working (RA-14) and Working at height (RA-15) have no rule: the survey can't tell. */
const always: Rule = () => true;
export const RA_RULES: Record<string, [string, Rule]> = {
  "RA-01": ["Every job (the survey visit)", always],
  ...Object.fromEntries(["02", "03", "04", "05", "06", "07", "08", "09"].map((n): [string, [string, Rule]] => [`RA-${n}`, ["Every job", always]])),
  "RA-10": ["Any uplift, or ACMs present or suspected", (f) => f.uplift || f.acm],
  "RA-11": ["Live site, or a school, care home or hospital", (f) => f.occupied],
  "RA-12": ["Prison or secure site", (f) => f.secure],
  "RA-13": ["Social housing or student accommodation", (f) => f.housing],
  "RA-16": ["Furniture or appliances to move on any room", (f) => f.furniture],
  "RA-17": ["Any room or stairway with uplift of the existing floor", (f) => f.uplift],
  "RA-18": ["Uplift of a stuck-down floor (floor stripper)", (f) => f.stripper],
  "RA-19": ["Uplift of ceramic or stone tiles", (f) => f.chisel],
  "RA-20": ["Grinding or shot blasting on the quote, or resin / epoxy DPM", (f) => f.grind || f.epoxy],
  "RA-21": ["Prime and latex smooth on any room", (f) => f.latex],
  "RA-22": ["Surface DPM on any room", (f) => f.dpm],
  "RA-23": ["Resin or epoxy DPM on the quote", (f) => f.epoxy],
  "RA-24": ["6mm ply overlay on any room", (f) => f.ply],
  "RA-25": ["Ply overlay or timber / laminate (boards cut with a circular saw)", (f) => f.ply || f.timber],
  "RA-26": ["Sheet vinyl or safety vinyl", (f) => f.vinyl],
  "RA-27": ["A finish with welded seams (sheet vinyl, safety vinyl, linoleum)", (f) => f.weld],
  "RA-28": ["A finish with welded seams or heat-formed cove (hot air gun)", (f) => f.weld || f.anyCove],
  "RA-29": ["Linoleum", (f) => f.lino],
  "RA-30": ["Vinyl tiles laid with adhesive", (f) => f.lvt],
  "RA-31": ["Loose laid tiles", (f) => f.loose],
  "RA-32": ["Broadloom carpet", (f) => f.broadloom],
  "RA-33": ["Carpet tiles", (f) => f.carpetTile],
  "RA-34": ["Rubber or sports flooring", (f) => f.rubber],
  "RA-35": ["Entrance matting or a mat well", (f) => f.matting || f.matWell],
  "RA-36": ["Timber or laminate", (f) => f.timber],
  "RA-37": ["Coved skirting on any room", (f) => f.anyCove],
  "RA-38": ["Any stairway (coverings and nosings)", (f) => f.stairs],
  "RA-39": ["Threshold strips or door bars on the quote", (f) => f.thresholds],
  "RA-40": ["A WC, toilet or washroom in the rooms, or WC work on the quote", (f) => f.washroom],
};

/** Sections of the method statement that only go in when they apply. */
export const MS_SECTION_RULES: Record<string, Rule> = { occupied: (f) => f.occupied, secure: (f) => f.secure };
const MS_RULES: Record<Exclude<MsList, "ppe">, Record<string, Rule>> = {
  prep: { sand: (f) => f.sand, concrete: (f) => f.concrete || (f.latex && !f.sand), wood: (f) => f.ply, dpm: (f) => f.dpm, grind: (f) => f.grind || f.epoxy },
  uplift: { manual: (f) => f.manual, stripper: (f) => f.stripper, chisel: (f) => f.chisel, none: (f) => !f.uplift },
  inst: {
    flat: (f) => f.vinylFlat, preformed: (f) => f.coveSheet, lino: (f) => f.lino, lvt: (f) => f.lvt, tiles: (f) => f.carpetTile, loose: (f) => f.loose, carpet: (f) => f.broadloom,
    rubber: (f) => f.rubber, matting: (f) => f.matting || f.matWell, timber: (f) => f.timber, stairs: (f) => f.stairs, nosings: (f) => f.nosings, thresholds: (f) => f.thresholds,
  },
  plant: {
    whisk: (f) => f.latex, nailgun: (f) => f.ply, weldgun: (f) => f.weld || f.anyCove, drill: (f) => f.nosings || f.thresholds || f.matWell, stripper: (f) => f.stripper,
    grinder: (f) => f.grind || f.epoxy, chisel: (f) => f.chisel, saw: (f) => f.timber || f.thresholds || f.nosings, roller: (f) => f.sheet || f.lvt || f.rubber,
    stretcher: (f) => f.broadloom, hoover: always, knife: always, skeleton: (f) => f.anyCove || f.nosings || f.thresholds,
  },
  public: { signage: always, soft: always, hard: (f) => f.occupied, phased: (f) => f.occupied, routes: (f) => f.stairs || f.matting || f.matWell || f.live, escort: (f) => f.secure },
  permits: { hot: (f) => f.weld || f.anyCove },
};
interface Worn { site: boolean; area: boolean }
/** Where each item is worn: all over the site, or in the working area. */
const PPE_RULES: Record<string, (f: RamsFacts) => Partial<Worn>> = {
  boots: () => ({ site: true, area: true }), hivis: (f) => ({ site: f.live }), eye: () => ({ area: true }), goggles: (f) => ({ area: f.latex || f.grind || f.chisel || f.epoxy }),
  handC: () => ({ area: true }), handF: () => ({ area: true }), handChem: (f) => ({ area: f.latex || f.dpm || f.epoxy || f.adhesive }), heat: (f) => ({ area: f.weld || f.anyCove }),
  knee: () => ({ area: true }), mask: (f) => ({ area: f.latex || f.stripper || f.grind || f.chisel || f.dpm || f.timber }), vapour: (f) => ({ area: f.epoxy }),
  ears: (f) => ({ area: f.stripper || f.grind || f.chisel || f.ply || f.timber || f.thresholds }),
};

/* ---- COSHH ---- */

export const COSHH_LINES = /adhesive|latex|primer|dpm|membrane|tackifier|compound|epoxy|sealer|resin|solvent|smoothing/i;
const isDay = (t: string) => /^\d{4}-\d\d-\d\d$/.test(t);
export const coshhDay = (t: string) => (isDay(t) ? plainDay(t) : t);
/** Register products used for a quote line, by their "SurveyPad use". */
export const coshhFor = (items: CoshhItem[], task: string) => items.filter((i) => i.use.some((u) => u.toLowerCase() === task.toLowerCase()));
/** What is wrong with the assessment of a product, or nothing. */
export function coshhProblem(i: CoshhItem, today: string): string {
  if (!i.coshhDate) return "No COSHH assessment on the register";
  const checked = isDay(i.coshhChecked) ? i.coshhChecked : isDay(i.coshhDate) ? i.coshhDate : "", yearAgo = new Date(new Date(`${today}T12:00:00Z`).getTime() - 365 * 864e5).toISOString().slice(0, 10);
  return checked && checked < yearAgo ? `COSHH assessment last checked ${plainDay(checked)} (over 12 months)` : "";
}
const NOT_LISTED = " (not on the COSHH register)";
/** "REF Product" for each register product used by the job's quote lines. */
function coshhLines(items: CoshhItem[], tasks: string[]): string[] {
  const all = items.filter((i) => i.use.some((u) => /^all jobs$/i.test(u)));
  return [...new Set([...all.map((i) => `${i.ref} ${i.name}`), ...tasks.flatMap((t) => { const own = coshhFor(items, t); return own.length ? own.map((i) => `${i.ref} ${i.name}`) : [t + NOT_LISTED]; })])];
}
/** The lines typed under COSHH, each with the register entry its first word refers to. */
export function coshhEntries(items: CoshhItem[], typed: string): { line: string; item: CoshhItem | null }[] {
  return typed.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const ref = l.split(/\s+/)[0]!.toLowerCase();
    return { line: l.replace(NOT_LISTED, ""), item: items.find((i) => i.ref.toLowerCase() === ref) ?? null };
  });
}
export const coshhWarnings = (items: CoshhItem[], typed: string, today: string) => coshhEntries(items, typed).flatMap(({ line, item }) => {
  if (!item) return [`${line}: not on Crown's COSHH register, so a COSHH assessment and safety data sheet are needed before use`];
  const problem = coshhProblem(item, today);
  return problem ? [`${item.ref} ${item.name}: ${problem}`] : [];
});

/* ---- the draft ---- */

export interface RamsDraft {
  version: number;
  made: string; by: string; rev: number; edited: string | null;
  /** The workbooks it was drafted from. */
  tplRa: string; tplMs: string;
  site: string; client: string;
  ra: { exposed: string; assessor: string; approver: string };
  ras: { no: string; title: string; inc: boolean; why: string; comment: string; hz: { h: Hazard; inc: boolean }[] }[];
  ms: { inc: Record<string, boolean>; comment: Record<string, string>; f: Record<MsField, string>; ppe: Record<string, Worn> } & Record<Exclude<MsList, "ppe">, Record<string, boolean>>;
}
const MS_FIELDS = [
  "docRef", "revision", "preparedBy", "position", "approvedBy", "date", "review", "distribution", "contract", "address", "client", "clientContact", "principal", "cdm", "start", "duration", "hours",
  "description", "materials", "team", "asbestosRef", "coshh", "storage", "access", "publicOther",
] as const;
export type MsField = (typeof MS_FIELDS)[number];

const ticks = z.record(text(60), z.boolean()), long = text(20_000);
/** What can be changed on a draft. The wording of the assessments stays the one of Crown's workbook. */
export const ramsEditSchema = z.object({
  site: long, client: long,
  ra: z.object({ exposed: text(500), assessor: text(200), approver: text(200) }),
  ras: z.array(z.object({ no: text(20), inc: z.boolean(), comment: text(4000), hz: z.array(z.boolean()).max(200) })).max(200),
  ms: z.object({
    inc: ticks, comment: z.record(text(60), text(4000)), f: z.partialRecord(z.enum(MS_FIELDS), long), ppe: z.record(text(60), z.object({ site: z.boolean(), area: z.boolean() })),
    prep: ticks, uplift: ticks, inst: ticks, plant: ticks, public: ticks, permits: ticks,
  }),
});
export type RamsEdit = z.output<typeof ramsEditSchema>;
export const ramsEdit = (d: RamsDraft): RamsEdit => ({
  site: d.site, client: d.client, ra: d.ra, ras: d.ras.map((a) => ({ no: a.no, inc: a.inc, comment: a.comment, hz: a.hz.map((h) => h.inc) })), ms: d.ms,
});
export function applyRamsEdit(d: RamsDraft, e: RamsEdit): RamsDraft {
  return {
    ...d, site: e.site, client: e.client, ra: e.ra, ms: { ...e.ms, f: { ...d.ms.f, ...e.ms.f } },
    ras: d.ras.map((a) => {
      const own = e.ras.find((x) => x.no === a.no);
      return own ? { ...a, inc: own.inc, comment: own.comment, hz: a.hz.map((h, i) => ({ ...h, inc: own.hz[i] ?? h.inc })) } : a;
    }),
  };
}

export const msName = (t: MsLibrary) => `${t.name}${t.version ? ` (${t.version})` : ""}`;
const isPlaceholder = (t: string) => !t || /^\[.*\]$/.test(t.trim());
export const wasteLicence = (ra: RaLibrary) => { const w = ra.company?.waste ?? ""; return isPlaceholder(w) ? "" : w; };
export const accreditations = (ra: RaLibrary, today: string, expired = false) => (ra.company?.accreditations ?? []).filter((a) => (!!a.expiry && a.expiry < today) === expired);
export const accreditationLine = (ra: RaLibrary, today: string) => accreditations(ra, today).map((a) => `${a.name}${a.expiry ? ` (to ${plainDay(a.expiry)})` : ""}`).join("; ");
export const BAND_COLOURS: Record<string, string> = { low: "92D050", moderate: "FFFF00", high: "FFC000", extreme: "FF0000" };
/** The colour of a risk score on Crown's matrix. */
export function bandColour(ra: RaLibrary, score: number): string {
  const bands = ra.matrix?.bands ?? [], b = bands.find((x) => score >= x.min && score <= x.max) ?? bands.filter((x) => score > x.max).at(-1);
  return (b && BAND_COLOURS[b.band.toLowerCase()]) || "FFFFFF";
}

/** "Classroom 1 (70.7 m²): Carpet Tiles, Heckmondwike…; uplift existing floor, prime and latex smooth" */
function describe(r: Room): string {
  const area = r.kind === "stairs" ? (stairSizes(r)?.area ?? 0) : roomSize(r).area;
  const work = [
    r.uplift && (r.upliftStuck ? "uplift stuck-down floor" : "uplift existing floor"), r.latex && "prime and latex smooth", r.ply && "6mm ply overlay", r.dpm && "surface DPM", r.cove && "coved skirting",
    r.kind === "stairs" && r.stairs.nosings && "new nosings",
  ].filter(Boolean).join(", ");
  return `${r.name}${area ? ` (${area.toFixed(1)} m²)` : ""}: ${r.materialName || FINISH[r.finish].label}${r.product ? `, ${r.product}` : ""}${work ? `; ${work}` : ""}`;
}
const some = (lines: (string | false)[]) => lines.filter(Boolean).join("\n");

export interface RamsJob { job: DocJob; rooms: Room[]; lines: Line[]; costing: Costing; sheets: SheetsData; revisionNo: number; user: string; now: Date; today: string }
/** A fresh draft from the job and the workbooks in use. */
export function draftRams({ job: j, rooms, lines, costing, sheets: s, revisionNo, user, now, today }: RamsJob, lib: RamsLibrary): RamsDraft {
  const f = ramsFacts(j, rooms, lines), co = lib.ra.company, stock = [...new Set(lines.filter((l) => l.category === "Materials" || l.category === "Consumables").map(lineTitle))];
  const tick = (list: Exclude<MsList, "ppe">) => Object.fromEntries(lib.ms[list].map((x) => [x.key, MS_RULES[list][x.key]?.(f) ?? false]));
  const access = s.access && `Access: ${s.access}`, parking = s.parking && `Parking: ${s.parking}`;
  return {
    version: 1, made: now.toISOString(), by: user, rev: revisionNo, edited: null, tplRa: lib.raSource, tplMs: msName(lib.ms),
    site: some([
      j.notes && `Enquiry: ${j.notes}`, j.liveSite === "yes" && "Live site: occupied during the works.",
      j.secureSite && "Prison or secure site: no phones or cameras; escorted access; tools declared at the gate.", access, parking,
      s.facilities && `Welfare facilities on site: ${yesNo(s.facilities)}`, s.power && `Power on site: ${yesNo(s.power)}`,
      ...rooms.map((r) => r.notes.trim() && `${r.name}: ${r.notes.trim()}`),
    ]),
    client: "",
    ra: {
      exposed: f.occupied ? "Fitting staff, building users and the public, client's staff" : "Fitting staff, client's staff",
      assessor: co?.assessor || j.surveyorName || user, approver: co?.approver ?? "",
    },
    ras: lib.ra.ras.map((a) => {
      const rule = RA_RULES[raKey(a.no)], inc = !!rule?.[1](f);
      return { no: a.no, title: a.title, inc, why: rule ? (inc ? rule[0] : "") : "No rule for this one: tick it if it applies", comment: "", hz: a.hz.map((h) => ({ h, inc: true })) };
    }),
    ms: {
      inc: Object.fromEntries(lib.ms.sections.map((x) => [x.key, MS_SECTION_RULES[x.key]?.(f) ?? x.def])), comment: {},
      f: {
        docRef: `MS:${sheetNo(j, s)}`, revision: "1", preparedBy: j.surveyorName || user, position: "Surveyor", approvedBy: co?.approver ?? "", date: today, review: co?.review ?? "",
        distribution: "Client / principal contractor; site supervisor; Crown contracts manager",
        contract: docProject(j), address: docAddress(j, s), client: j.clientName, clientContact: [j.clientContact, [j.contactPhone, j.clientEmail].filter(Boolean).join(" · ")].filter(Boolean).join(", "),
        principal: "", cdm: "Contractor", start: s.fitDate,
        duration: costing.days ? `${costing.days} day${costing.days === 1 ? "" : "s"}${costing.fitters > 1 ? ` with ${costing.fitters} fitters` : ""} (estimated)` : "",
        hours: s.hours, description: rooms.map(describe).join("\n"), materials: stock.join("\n"),
        team: some([s.leadFitter && `Lead fitter / supervisor: ${s.leadFitter}`, s.team && `Fitting team: ${s.team}`]),
        asbestosRef: "", coshh: coshhLines(lib.coshh.items, stock.filter((n) => COSHH_LINES.test(n))).join("\n"),
        storage: "No adhesives or chemicals stored on site; all tools and equipment taken away at the end of each shift unless agreed with the client.",
        access: some([access, parking, s.hours && `Site working hours: ${s.hours}`]), publicOther: "",
      },
      prep: tick("prep"), uplift: tick("uplift"), inst: tick("inst"), plant: tick("plant"), public: tick("public"), permits: tick("permits"),
      ppe: Object.fromEntries(lib.ms.ppe.map((x) => { const w = PPE_RULES[x.key]?.(f); return [x.key, { site: !!w?.site, area: !!w?.area }]; })),
    },
  };
}

/** As ticked on the draft; a section added to the template since then follows the template. */
export const msIncluded = (d: RamsDraft, x: MsLibrary["sections"][number]) => d.ms.inc[x.key] ?? x.def;
/** Fills the {placeholders} of the template's wording. */
export function msFill(wording: string, j: DocJob, d: RamsDraft, sheets: SheetsData, company: string): string {
  const values: Record<string, string> = {
    company, client: j.clientName, site: docProject(j), address: d.ms.f.address || docSite(j), job: sheetNo(j, sheets), surveyor: d.ms.f.preparedBy || (j.surveyorName ?? ""), date: plainDay(d.ms.f.date),
  };
  return wording.replace(/\{(\w+)\}/g, (a, k: string) => values[k] ?? a);
}
export interface TextBlock { kind: "p" | "ul" | "ol"; lines: string[] }
/** "- " lines are bullets, "1. " lines a numbered list, other lines paragraphs. */
export function textBlocks(wording: string): TextBlock[] {
  const out: TextBlock[] = [];
  for (const line of wording.split("\n").map((x) => x.trim()).filter(Boolean)) {
    const bullet = /^[-•]\s+(.*)$/.exec(line), item = bullet ?? /^\d+[.)]\s+(.*)$/.exec(line), kind = bullet ? "ul" : item ? "ol" : "p", last = out.at(-1);
    if (item && last?.kind === kind) last.lines.push(item[1]!);
    else out.push({ kind, lines: [item ? item[1]! : line] });
  }
  return out;
}
