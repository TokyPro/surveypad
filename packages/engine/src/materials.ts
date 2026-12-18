import { z } from "zod";
import { FINISHES, type Finish } from "./schema.js";

/**
 * The materials that products are matched to and the floor finishes surveyors choose. The twelve built-in ones can be
 * renamed but not removed. An added one is "fitted like" a built-in one, which sets its labour, adhesive, latex, waste
 * and RAMS. Keys never change, so renaming keeps products and rooms attached.
 */
export const BUILT_IN_MATERIALS = [...FINISHES, "underlay", "nosing"] as const;
export type BuiltInMaterial = (typeof BUILT_IN_MATERIALS)[number];
const isBuiltIn = (key: string): key is BuiltInMaterial => (BUILT_IN_MATERIALS as readonly string[]).includes(key);

export const materialSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,60}$/i),
  name: z.string().trim().min(1, "A material needs a name.").max(120),
  unit: z.string().trim().max(40).default("m2"),
  group: z.string().trim().max(200).default(""),
  /** Only on added materials. */
  like: z.enum(BUILT_IN_MATERIALS).optional(),
});
export type Material = z.output<typeof materialSchema>;
/** The library document "materials". */
export const materialsSchema = z.object({ items: z.array(materialSchema).min(BUILT_IN_MATERIALS.length).max(200) });

const NAMES: Record<BuiltInMaterial, string> = {
  carpet_tile: "Carpet Tiles", broadloom: "Broadloom Carpet", safety_vinyl: "Safety Vinyl", sheet_vinyl: "Sheet Vinyl", linoleum: "Linoleum",
  lvt: "Vinyl Tiles", timber: "Timber / Laminate", matting: "Entrance Matting", rubber: "Rubber / Sports", loose_lay: "Loose Lay Tiles",
  underlay: "Underlay", nosing: "Stair Nosings",
};
export const DEFAULT_MATERIALS: Material[] = BUILT_IN_MATERIALS.map((key) => ({
  key, name: NAMES[key], unit: key === "nosing" ? "strip(s)" : "m2", group: key === "nosing" ? "INSTALLATION MATERIALS" : "FLOORCOVERING MATERIALS",
}));
/** Other ways the finishes are written in price lists. */
const OLD_NAMES: Partial<Record<BuiltInMaterial, string[]>> = { carpet_tile: ["carpet tile"], lvt: ["lvt", "vinyl tile"], loose_lay: ["loose lay tile"], nosing: ["nosing", "nosings", "stair nosing"] };

/** The built-in material one is fitted like: itself for the twelve built in. */
export function baseMaterial(items: readonly Material[], key: string): BuiltInMaterial | null {
  if (isBuiltIn(key)) return key;
  return items.find((m) => m.key === key)?.like ?? null;
}
/** The finish whose rules apply, or null for underlays and nosings. */
export function baseFinish(items: readonly Material[], key: string): Finish | null {
  const base = baseMaterial(items, key);
  return base && base !== "underlay" && base !== "nosing" ? base : null;
}
export function materialName(items: readonly Material[], key: string): string {
  return items.find((m) => m.key === key)?.name ?? (isBuiltIn(key) ? NAMES[key] : key);
}
/** The key for a finish written in a price list: its name, its key or an older name. */
export function materialFromText(items: readonly Material[], text: unknown): string | null {
  const t = String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return null;
  return items.find((m) => m.name.toLowerCase() === t || m.key === t || (isBuiltIn(m.key) && (NAMES[m.key].toLowerCase() === t || OLD_NAMES[m.key]?.includes(t))))?.key ?? null;
}
