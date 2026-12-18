import type { FastifyInstance, FastifyRequest } from "fastify";
import { asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AUTOMATIC_TASKS, type Rate } from "@surveypad/engine";
import { products, rateBooks, rateItems } from "../db/schema.js";
import { canManageRates } from "../lib/access.js";
import { rateImportSchema } from "../lib/dto.js";
import { conflict, forbidden, idSchema, notFound, parse } from "../lib/errors.js";
import { getActiveRateBook, getRates } from "../lib/domain.js";
import { activate, addVersion, assertNoDuplicates, neededTasks, previousBook, undoVersion } from "../lib/rate-books.js";
import { uploadedFile } from "../lib/upload.js";
import { ratesWorkbook, readWorkbook } from "../lib/workbook.js";
import { attachment, XLSX_TYPE } from "../lib/xlsx.js";
import type { Deps } from "../lib/deps.js";
import { registerPriceSourceRoutes } from "./price-sources.js";

function rateRow(i: typeof rateItems.$inferSelect): Rate {
  return {
    task: i.task, unit: i.unit, category: i.category as Rate["category"],
    cost: i.cost === null ? null : Number(i.cost), basis: i.basis === "sell" ? "sell" : "cost", group: i.groupName, note: i.note,
  };
}

function bookDto(b: typeof rateBooks.$inferSelect) {
  return { id: b.id, name: b.name, version: b.version, status: b.status, source: b.source, createdAt: b.createdAt, activatedAt: b.activatedAt, createdBy: b.createdBy };
}
/** Up to 2,000 rows with their notes. */
const ROWS = { bodyLimit: 5 * 1024 * 1024 };

export function registerRateRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };
  const admin = (req: FastifyRequest, what = "import rates") => {
    if (!canManageRates(req.user!)) throw forbidden(`Only an administrator can ${what}`);
    return req.user!;
  };
  registerPriceSourceRoutes(app, deps);

  app.get("/api/products", auth, async () => {
    const rows = await db.select().from(products).orderBy(asc(products.source), asc(products.name));
    return { products: rows.map((p) => ({ ...p, cost: Number(p.cost) })) };
  });

  app.get("/api/rate-books", auth, async () => {
    const books = await db.select().from(rateBooks).orderBy(desc(rateBooks.version));
    const counts = await db.select({ bookId: rateItems.rateBookId, n: count() }).from(rateItems).groupBy(rateItems.rateBookId);
    const map = new Map(counts.map((c) => [c.bookId, Number(c.n)]));
    return { books: books.map((b) => ({ ...bookDto(b), itemCount: map.get(b.id) ?? 0 })), previousId: (await previousBook(db))?.id ?? null };
  });

  /** The active rates, in the layout an upload reads. */
  app.get("/api/rate-books/active/workbook", auth, async (req, reply) => {
    admin(req, "download the rates");
    return reply.type(XLSX_TYPE).header("Content-Disposition", attachment("surveypad-rates-template.xlsx")).send(ratesWorkbook(await getRates(db)));
  });

  app.get("/api/rate-books/:id", auth, async (req) => {
    const { id } = req.params as { id: string };
    const [book] = await db.select().from(rateBooks).where(eq(rateBooks.id, id)).limit(1);
    if (!book) throw notFound("Rate book not found");
    const items = await db.select().from(rateItems).where(eq(rateItems.rateBookId, id)).orderBy(asc(rateItems.task));
    return { book: bookDto(book), items: items.map(rateRow) };
  });

  /** Reads Crown's Excel workbook into import rows. Nothing is saved: the rows go through the preview first. */
  app.post("/api/rate-books/import/workbook", auth, async (req) => {
    admin(req);
    const { data, name } = await uploadedFile(req, { csv: true });
    return { fileName: name, ...(await readWorkbook(data, name)) };
  });

  app.post("/api/rate-books/import/preview", { ...auth, ...ROWS }, async (req) => {
    admin(req);
    const body = parse(rateImportSchema, req.body);
    assertNoDuplicates(body.rows);
    const active = await getActiveRateBook(db);
    const before = new Map((active?.rates ?? []).map((r) => [r.task, r]));
    const rows = new Map(body.rows.map((r) => [r.task, r]));
    const added = [...rows.keys()].filter((t) => !before.has(t)).sort();
    const removed = [...before.keys()].filter((t) => !rows.has(t)).sort();
    const changed = [...rows.values()].flatMap((r) => {
      const old = before.get(r.task);
      if (!old) return [];
      const fields = (["cost", "category", "basis", "unit", "group", "note"] as const).filter((k) => old[k] !== r[k]);
      return fields.length ? [{ task: r.task, from: old.cost, to: r.cost, changes: fields.map((field) => ({ field, from: old[field], to: r[field] })) }] : [];
    });
    return {
      name: body.name,
      activeBook: active ? bookDto(active.book) : null,
      counts: { rows: body.rows.length, added: added.length, changed: changed.length, removed: removed.length, same: body.rows.length - added.length - changed.length },
      added, removed, changed, missingAutomatic: AUTOMATIC_TASKS.filter((t) => !rows.has(t)), needed: await neededTasks(db, body.rows),
    };
  });

  app.post("/api/rate-books/import/commit", { ...auth, ...ROWS }, async (req, reply) => {
    const user = admin(req);
    const body = parse(rateImportSchema, req.body);
    assertNoDuplicates(body.rows);
    const book = await db.transaction((tx) => addVersion(tx, user, body.name, body.source, body.rows));
    reply.code(201);
    return { book: bookDto(book) };
  });

  /** After the preview: the rates become exactly the workbook's rows, as a new version in use at once. */
  app.post("/api/rate-books/import/apply", { ...auth, ...ROWS }, async (req, reply) => {
    const user = admin(req);
    const body = parse(rateImportSchema, req.body);
    assertNoDuplicates(body.rows);
    const needed = await neededTasks(db, body.rows);
    if (needed.length) throw conflict("tasks_needed", `This workbook leaves out tasks that are still needed: ${needed.slice(0, 5).join(", ")}${needed.length > 5 ? "…" : ""}`, { needed });
    const book = await db.transaction(async (tx) => activate(tx, user, await addVersion(tx, user, body.name, body.source, body.rows), deps.now()));
    reply.code(201);
    return { book: bookDto(book) };
  });

  /** `book` names the version to undo: nothing happens when another one is in use by now. */
  app.post("/api/rate-books/undo", auth, async (req) => {
    const user = admin(req, "undo an upload"), { book: only } = parse(z.object({ book: idSchema.optional() }), req.body ?? {});
    const { book, undone } = await db.transaction((tx) => undoVersion(tx, user, only));
    return { book: bookDto(book), undone: bookDto(undone) };
  });

  app.post("/api/rate-books/:id/activate", auth, async (req) => {
    const user = admin(req, "activate a rate book");
    const { id } = req.params as { id: string };
    const [book] = await db.select().from(rateBooks).where(eq(rateBooks.id, id)).limit(1);
    if (!book) throw notFound("Rate book not found");
    return { book: bookDto(await db.transaction((tx) => activate(tx, user, book, deps.now()))) };
  });
}
