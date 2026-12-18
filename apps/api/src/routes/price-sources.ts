import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { baseMaterial, materialName, type Material } from "@surveypad/engine";
import { priceSources, products } from "../db/schema.js";
import type { Tx } from "../db/client.js";
import { canManageRates } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { getRates } from "../lib/domain.js";
import { rateImportRowSchema } from "../lib/dto.js";
import { badRequest, conflict, forbidden, idSchema, notFound, parse } from "../lib/errors.js";
import { getMaterials } from "../lib/library.js";
import { activate, addVersion, assertNoDuplicates, lockRates } from "../lib/rate-books.js";
import { uploadedBook } from "../lib/upload.js";
import { productsOf, productsWorkbook, productUnit, ratesOf, ratesWorkbook, type ProductRow } from "../lib/workbook.js";
import { attachment, XLSX_TYPE } from "../lib/xlsx.js";
import type { Deps } from "../lib/deps.js";

type Source = typeof priceSources.$inferSelect;
type ProductRecord = typeof products.$inferSelect;
export interface SourceUpdate { at: string; by: string; file: string; changed: number; added: number; removed: number }
/** What has no column of its own is kept next to the products of before the last upload. */
export interface SourceKept { owner: string; login: string; history: SourceUpdate[]; products: ProductRecord[] | null }
const kept = (s: Source): SourceKept => ({ owner: "", login: "", history: [], products: null, ...((s.previous ?? {}) as Partial<SourceKept>) });

const line = (max: number) => z.string().trim().max(max).default("");
const sourceSchema = z.object({
  name: z.string().trim().min(1, "Give the source a name.").max(200),
  supplier: line(200),
  type: z.enum(["excel", "pdf", "portal"]).default("excel"),
  covers: z.enum(["products", "rates"]).default("products"),
  schedule: z.enum(["daily", "weekly", "monthly", "manual"]).default("manual"),
  link: line(500), notes: line(1000), owner: line(200), login: line(300),
});
const productRowSchema = z.object({
  name: z.string().trim().min(1).max(200), finish: z.string().max(60), cost: z.number().min(0).max(1_000_000), unit: line(40), supplier: line(200), maker: line(200),
});
const rowsSchema = z.object({ rows: z.array(z.unknown()).min(1).max(20_000) });
const applySchema = rowsSchema.extend({ fileName: z.string().trim().min(1).max(200) });

/** When a source should be updated next: null when only asked for, 0 when it never was. */
function nextDue(s: Source): number | null {
  if (s.schedule === "manual") return null;
  if (!s.lastAt) return 0;
  const d = new Date(s.lastAt);
  if (s.schedule === "daily") d.setDate(d.getDate() + 1);
  else if (s.schedule === "weekly") d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

const key = (name: string) => name.trim().toLowerCase();
const money = (v: number | null) => (v === null ? "per job" : `£${v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export interface SourceDiff { added: string[]; changed: { name: string; change: string }[]; same: number; removed: string[] }

/** What an upload changes, row by row. `differences` says it in words, and nothing when the row is the same. */
function compare<A, B>(before: A[], rows: B[], nameOf: (x: A | B) => string, differences: (a: A, b: B) => (string | false)[]): SourceDiff {
  const old = new Map(before.map((x) => [key(nameOf(x)), x])), names = new Set(rows.map((r) => key(nameOf(r))));
  const added: string[] = [], changed: SourceDiff["changed"] = [];
  for (const r of rows) {
    const o = old.get(key(nameOf(r)));
    if (!o) { added.push(nameOf(r)); continue; }
    const parts = differences(o, r).filter((p): p is string => !!p);
    if (parts.length) changed.push({ name: nameOf(r), change: parts.join(", ") });
  }
  return { added, changed, same: rows.length - added.length - changed.length, removed: before.filter((x) => !names.has(key(nameOf(x)))).map(nameOf) };
}
const compareProducts = (before: ProductRecord[], rows: ProductRow[], materials: Material[]) => compare(before, rows, (p) => p.name, (p, r) => [
  Number(p.cost) !== r.cost && `Cost ${money(Number(p.cost))} → ${money(r.cost)}`,
  p.finish !== r.finish && `Finish ${materialName(materials, p.finish)} → ${materialName(materials, r.finish)}`,
  p.unit !== r.unit && baseMaterial(materials, r.finish) === "nosing" && `Unit ${p.unit} → ${r.unit}`,
]);

export function registerPriceSourceRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] }, big = { ...auth, bodyLimit: 8 * 1024 * 1024 };
  const admin = (req: FastifyRequest) => {
    if (!canManageRates(req.user!)) throw forbidden("Only an administrator can change price sources");
    return req.user!;
  };
  const find = async (params: unknown): Promise<Source> => {
    const [row] = await db.select().from(priceSources).where(eq(priceSources.id, parse(idSchema, (params as { id: string }).id))).limit(1);
    if (!row) throw notFound("Price source not found");
    return row;
  };
  const lock = async (tx: Tx, id: string): Promise<Source> => {
    const [row] = await tx.select().from(priceSources).where(eq(priceSources.id, id)).for("update");
    if (!row) throw notFound("Price source not found");
    return row;
  };
  const dto = (s: Source, productCount: number, all: boolean) => {
    const k = kept(s), next = nextDue(s);
    return {
      id: s.id, name: s.name, supplier: s.supplier, type: s.type, covers: s.covers, schedule: s.schedule, builtIn: s.builtIn, productCount,
      lastAt: s.lastAt, lastByName: s.lastByName, lastFile: s.lastFile, nextDue: next ? new Date(next) : null, due: next !== null && next <= deps.now().getTime(),
      hasPrevious: k.products !== null,
      // Where the supplier's log-in is kept only concerns those who fetch the lists.
      ...(all ? { link: s.link, notes: s.notes, owner: k.owner, login: k.login, history: k.history } : {}),
    };
  };
  const one = async (id: string) => {
    const [s] = await db.select().from(priceSources).where(eq(priceSources.id, id));
    const [c] = await db.select({ n: count() }).from(products).where(eq(products.source, s!.name));
    return dto(s!, Number(c!.n), true);
  };

  app.get("/api/price-sources", auth, async (req) => {
    const rows = await db.select().from(priceSources).orderBy(asc(priceSources.createdAt), asc(priceSources.name));
    const counts = new Map((await db.select({ source: products.source, n: count() }).from(products).groupBy(products.source)).map((c) => [c.source, Number(c.n)]));
    rows.sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
    return { sources: rows.map((s) => dto(s, counts.get(s.name) ?? 0, canManageRates(req.user!))) };
  });

  const checked = async (body: unknown, id?: string) => {
    const { owner, login, ...d } = parse(sourceSchema, body);
    if (/pass(word)?\s*[:=]|pwd\s*[:=]/i.test(`${login} ${d.notes}`))
      throw badRequest("looks_like_password", "That looks like a password. Say where the log-in is kept instead, not the log-in itself.");
    if (d.type === "pdf" && d.covers === "rates") throw badRequest("rates_from_pdf", "Task rates come from the rates workbook (Excel). Choose Products for a PDF price list.");
    const others = await db.select({ id: priceSources.id, name: priceSources.name }).from(priceSources);
    if (others.some((s) => s.id !== id && key(s.name) === key(d.name))) throw conflict("duplicate_name", `There is already a price source called ${d.name}.`);
    return { d, owner, login };
  };

  app.post("/api/price-sources", auth, async (req, reply) => {
    const user = admin(req), { d, owner, login } = await checked(req.body);
    const previous: SourceKept = { owner, login, history: [], products: null };
    const id = await db.transaction(async (tx) => {
      const [row] = await tx.insert(priceSources).values({ ...d, previous }).returning();
      await writeAudit(tx, user, "price_source.created", "price_source", row!.id, null, { name: d.name });
      return row!.id;
    });
    reply.code(201);
    return { source: await one(id) };
  });

  app.put("/api/price-sources/:id", auth, async (req) => {
    const user = admin(req), { id } = await find(req.params), { d, owner, login } = await checked(req.body, id);
    await db.transaction(async (tx) => {
      const s = await lock(tx, id);
      await tx.update(priceSources).set({ ...d, previous: { ...kept(s), owner, login } }).where(eq(priceSources.id, id));
      if (d.name !== s.name) await tx.update(products).set({ source: d.name }).where(eq(products.source, s.name));
      await writeAudit(tx, user, "price_source.updated", "price_source", id, null, { name: d.name });
    });
    return { source: await one(id) };
  });

  /** Its products go with it. Rooms already priced keep the product name and rate they copied. */
  app.delete("/api/price-sources/:id", auth, async (req) => {
    const user = admin(req), { id } = await find(req.params);
    const removed = await db.transaction(async (tx) => {
      const s = await lock(tx, id);
      if (s.builtIn) throw conflict("built_in", "Crown's own product list can't be removed");
      const gone = await tx.delete(products).where(eq(products.source, s.name)).returning({ id: products.id });
      await tx.delete(priceSources).where(eq(priceSources.id, id));
      await writeAudit(tx, user, "price_source.removed", "price_source", id, null, { name: s.name, products: gone.length });
      return gone.length;
    });
    return { ok: true, removed };
  });

  app.get("/api/price-sources/:id/workbook", auth, async (req, reply) => {
    admin(req);
    const s = await find(req.params);
    const file = s.covers === "rates" ? ratesWorkbook(await getRates(db)) : productsWorkbook(
      (await db.select().from(products).where(eq(products.source, s.name)).orderBy(asc(products.name))).map((p) => ({ ...p, cost: Number(p.cost) })), await getMaterials(db),
    );
    return reply.type(XLSX_TYPE).header("Content-Disposition", attachment(`${s.name.replace(/[^\w\- ]+/g, "").trim() || "products"} template.xlsx`)).send(file);
  });

  const productRows = (rows: unknown[], materials: Material[]): ProductRow[] => {
    const seen = new Set<string>();
    return parse(z.array(productRowSchema), rows).map((r) => {
      if (!baseMaterial(materials, r.finish)) throw badRequest("unknown_finish", `${r.name}: choose a finish from the Materials table.`);
      if (seen.has(key(r.name))) throw conflict("duplicate_product", `The product "${r.name}" appears more than once`);
      seen.add(key(r.name));
      return { ...r, cost: Math.round(r.cost * 100) / 100, unit: productUnit(materials, r.finish, r.unit) };
    });
  };
  /** A task rates source changes and adds tasks: those it leaves out stay. */
  const mergeRates = async (rows: unknown[]) => {
    const list = parse(z.array(rateImportRowSchema), rows), now = await getRates(db);
    assertNoDuplicates(list);
    const incoming = new Map(list.map((r) => [key(r.task), r])), had = new Set(now.map((r) => key(r.task)));
    const diff = compare(now, list, (r) => r.task, (o, r) => [
      o.cost !== r.cost && `Cost ${money(o.cost)} → ${money(r.cost)}`, o.category !== r.category && `Category ${o.category} → ${r.category}`,
      o.basis !== r.basis && `Entered as ${o.basis} → ${r.basis}`, o.unit !== r.unit && `Unit ${o.unit} → ${r.unit}`,
    ]);
    const merged = [...now.map((r) => ({ ...(incoming.get(key(r.task)) ?? r), task: r.task })), ...list.filter((r) => !had.has(key(r.task)))];
    return { merged, diff: { ...diff, removed: [] } };
  };
  const preview = async (s: Source, rows: unknown[]): Promise<SourceDiff> => {
    if (s.covers === "rates") return (await mergeRates(rows)).diff;
    const materials = await getMaterials(db);
    return compareProducts(await db.select().from(products).where(eq(products.source, s.name)), productRows(rows, materials), materials);
  };

  /** Reads the file and says what would change. Nothing is saved. */
  app.post("/api/price-sources/:id/upload", auth, async (req) => {
    admin(req);
    const s = await find(req.params), { book, name } = await uploadedBook(req, { csv: true });
    const read = s.covers === "rates" ? ratesOf(book) : productsOf(book, await getMaterials(db), s.supplier);
    return { fileName: name, sheet: read.sheet, rows: read.rows, skipped: read.skipped, diff: await preview(s, read.rows) };
  });
  /** The same, after rows that were skipped were put right by hand. */
  app.post("/api/price-sources/:id/preview", big, async (req) => {
    admin(req);
    return { diff: await preview(await find(req.params), parse(rowsSchema, req.body).rows) };
  });

  app.post("/api/price-sources/:id/apply", big, async (req) => {
    const user = admin(req), { id } = await find(req.params), body = parse(applySchema, req.body), now = deps.now();
    const update = await db.transaction(async (tx) => {
      const s = await lock(tx, id), k = kept(s);
      let diff: SourceDiff, before: ProductRecord[] | null = null;
      if (s.covers === "rates") {
        await lockRates(tx);
        const r = await mergeRates(body.rows);
        diff = r.diff;
        await activate(tx, user, await addVersion(tx, user, body.fileName, s.name, r.merged), now);
      } else {
        const materials = await getMaterials(tx), rows = productRows(body.rows, materials);
        before = await tx.select().from(products).where(eq(products.source, s.name));
        diff = compareProducts(before, rows, materials);
        // Products keep their identifier: rooms on unsent quotes point to it.
        const ids = new Map(before.map((p) => [key(p.name), p.id]));
        await replaceProducts(tx, s.name, rows.map((r) => ({ ...r, supplier: r.supplier || s.supplier, id: ids.get(key(r.name)) ?? randomUUID(), source: s.name, cost: r.cost.toFixed(2) })));
      }
      const done: SourceUpdate = { at: now.toISOString(), by: user.name, file: body.fileName, changed: diff.changed.length, added: diff.added.length, removed: diff.removed.length };
      const previous: SourceKept = { ...k, history: [done, ...k.history].slice(0, 50), products: before };
      await tx.update(priceSources).set({ lastAt: now, lastByName: user.name, lastFile: body.fileName, previous }).where(eq(priceSources.id, id));
      await writeAudit(tx, user, "price_source.applied", "price_source", id, null, { name: s.name, file: done.file, changed: done.changed, added: done.added, removed: done.removed });
      return done;
    });
    return { update, source: await one(id) };
  });

  app.post("/api/price-sources/:id/undo", auth, async (req) => {
    const user = admin(req), { id } = await find(req.params);
    await db.transaction(async (tx) => {
      const s = await lock(tx, id), k = kept(s);
      if (!k.products) throw conflict("nothing_to_undo", "There is no update to undo");
      const materials = await getMaterials(tx), lost = k.products.find((p) => !baseMaterial(materials, p.finish));
      if (lost) throw conflict("material_removed", `The last update can't be undone: ${lost.name} uses a material that has been removed since.`);
      await replaceProducts(tx, s.name, k.products.map((p) => ({ ...p, source: s.name })));
      const history = k.history.slice(1), last = history[0], previous: SourceKept = { ...k, history, products: null };
      await tx.update(priceSources).set({ lastAt: last ? new Date(last.at) : null, lastByName: last?.by ?? "", lastFile: last?.file ?? "", previous }).where(eq(priceSources.id, id));
      await writeAudit(tx, user, "price_source.undone", "price_source", id, null, { name: s.name });
    });
    return { source: await one(id) };
  });
}

async function replaceProducts(tx: Tx, source: string, rows: ProductRecord[]) {
  await tx.delete(products).where(eq(products.source, source));
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(products).values(rows.slice(i, i + 1000));
}
