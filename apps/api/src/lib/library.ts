import { eq, inArray, notInArray, and, isNull } from "drizzle-orm";
import { z } from "zod";
import { BUILT_IN_MATERIALS, DEFAULT_MATERIALS, materialsSchema, priceListSchema, type Material, type PriceList } from "@surveypad/engine";
import { jobs, library, products, quoteRevisions, rooms } from "../db/schema.js";
import type { Db, Tx } from "../db/client.js";
import type { AppUser } from "../types.js";
import { writeAudit } from "./audit.js";
import { getRates } from "./domain.js";
import { badRequest, conflict, notFound } from "./errors.js";

export const stockSchema = z.object({
  /** The list that comes with SurveyPad, before anyone uploaded one. */
  sample: z.boolean().default(false),
  items: z.array(z.object({
    id: z.string().max(60),
    name: z.string().trim().min(1).max(250),
    ftype: z.string().max(60),
    /** Square metres in stock. */
    qty: z.number().positive().max(1_000_000),
    /** Cost per m2, when known. */
    price: z.number().positive().max(1_000_000).nullable(),
    warehouse: z.string().max(120).default(""),
    notes: z.string().max(500).default(""),
  })).max(5000),
});
export type Stock = z.output<typeof stockSchema>;
export const priceListsSchema = z.object({ lists: z.array(priceListSchema).max(200) });

export const LIBRARY_KINDS = ["materials", "stock", "pricelists", "ra", "ms", "coshh"] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];
const SCHEMAS: Record<LibraryKind, z.ZodType> = {
  materials: materialsSchema, stock: stockSchema, pricelists: priceListsSchema,
  ra: z.looseObject({}), ms: z.looseObject({}), coshh: z.looseObject({}),
};
export const librarySchema = (kind: LibraryKind) => SCHEMAS[kind];

/** "fixed" is kept here too: the fixed price templates of the last workbook, so that an upload can be undone. */
export type StoredKind = LibraryKind | "fixed";
type Row = typeof library.$inferSelect;
interface Previous { data: unknown; fileName: string; updatedByName: string; updatedAt: string }
type Executor = Db | Tx;

export async function getLibrary(db: Executor, kind: StoredKind): Promise<Row | null> {
  return (await db.select().from(library).where(eq(library.kind, kind)).limit(1))[0] ?? null;
}
export const libraryDto = (r: Row) => ({
  kind: r.kind, data: r.data, fileName: r.fileName, updatedByName: r.updatedByName, updatedAt: r.updatedAt, hasPrevious: r.previous !== null,
});

/** Replaces a document and keeps the one before it. */
export async function saveLibrary(tx: Tx, user: AppUser, kind: StoredKind, data: unknown, fileName: string, now: Date): Promise<Row> {
  const [old] = await tx.select().from(library).where(eq(library.kind, kind)).for("update");
  const previous: Previous | null = old ? { data: old.data, fileName: old.fileName, updatedByName: old.updatedByName, updatedAt: old.updatedAt.toISOString() } : null;
  const set = { data, fileName, updatedByName: user.name, updatedAt: now, previous };
  const [row] = await tx.insert(library).values({ kind, ...set }).onConflictDoUpdate({ target: library.kind, set }).returning();
  await writeAudit(tx, user, "library.updated", "library", kind, null, { fileName });
  return row!;
}

/** Puts the document before the last change back. */
export async function undoLibrary(tx: Tx, user: AppUser, kind: StoredKind): Promise<Row> {
  const [row] = await tx.select().from(library).where(eq(library.kind, kind)).for("update");
  const p = row?.previous as Previous | null | undefined;
  if (!row || !p) throw conflict("nothing_to_undo", "There is no upload to undo");
  const [back] = await tx.update(library)
    .set({ data: p.data, fileName: p.fileName, updatedByName: p.updatedByName, updatedAt: new Date(p.updatedAt), previous: null })
    .where(eq(library.kind, kind)).returning();
  await writeAudit(tx, user, "library.undone", "library", kind, null, { fileName: row.fileName });
  return back!;
}

export async function getMaterials(db: Executor): Promise<Material[]> {
  const row = await getLibrary(db, "materials");
  return row ? materialsSchema.parse(row.data).items : DEFAULT_MATERIALS;
}
export async function getPriceLists(db: Executor): Promise<PriceList[]> {
  const row = await getLibrary(db, "pricelists");
  return row ? priceListsSchema.parse(row.data).lists : [];
}

/** Rooms of the jobs whose quote has not left yet: the only ones a change of rates or materials still touches. */
export async function unsentRooms(db: Executor) {
  const sent = db.select({ id: quoteRevisions.jobId }).from(quoteRevisions).where(inArray(quoteRevisions.status, ["sent", "accepted"]));
  return db.select({ jobId: rooms.jobId, data: rooms.data }).from(rooms).innerJoin(jobs, eq(jobs.id, rooms.jobId))
    .where(and(isNull(jobs.archivedAt), notInArray(jobs.status, ["sent", "accepted", "closed", "cancelled"]), notInArray(jobs.id, sent)));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The demo's rules: built-in materials stay, names are unique, an added one leaves only when nothing uses it. */
export async function checkMaterials(db: Executor, next: Material[]) {
  const before = await getMaterials(db), keys = new Set(next.map((m) => m.key));
  if (keys.size !== next.length) throw badRequest("duplicate_key", "Two materials have the same key");
  if (BUILT_IN_MATERIALS.some((k) => !keys.has(k))) throw conflict("built_in", "Built-in materials can be renamed but not removed");
  const builtIn = new Set<string>(BUILT_IN_MATERIALS);
  for (const m of next) if (!builtIn.has(m.key) && !m.like) throw badRequest("fitted_like", `Choose what ${m.name} is fitted like.`);
  const names = new Set<string>(), tasks = new Set((await getRates(db as Db)).map((r) => r.task.toLowerCase()));
  for (const m of next) {
    const name = m.name.toLowerCase(), same = before.some((b) => b.key === m.key && b.name.toLowerCase() === name);
    if (names.has(name)) throw conflict("duplicate_name", `There is already a material called ${m.name}.`);
    if (!same && tasks.has(name)) throw conflict("task_name", `${m.name} is already a task or material in the task rates workbook. Choose another name.`);
    names.add(name);
  }
  const gone = before.filter((b) => !keys.has(b.key));
  if (!gone.length) return;
  const used = await db.select({ finish: products.finish }).from(products).where(inArray(products.finish, gone.map((g) => g.key)));
  const rows = await unsentRooms(db);
  for (const m of gone) {
    const np = used.filter((p) => p.finish === m.key).length, nr = rows.filter((r) => (r.data as { material?: string | null }).material === m.key).length;
    const why = [np && `${plural(np, "product from price sources uses", "products from price sources use")} it`, nr && `${plural(nr, "room on an unsent quote uses", "rooms on unsent quotes use")} it`].filter(Boolean);
    if (why.length) throw conflict("material_in_use", `${m.name} can't be removed: ${why.join(" and ")}.`);
  }
}
export const libraryMissing = () => notFound("Nothing has been uploaded yet");
