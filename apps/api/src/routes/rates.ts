import type { FastifyInstance } from "fastify";
import { asc, count, desc, eq, sql } from "drizzle-orm";
import { AUTOMATIC_TASKS, type Rate } from "@surveypad/engine";
import { rateBooks, rateItems } from "../db/schema.js";
import { canManageRates } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { rateImportSchema } from "../lib/dto.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import { getActiveRateBook } from "../lib/domain.js";
import type { Deps } from "../lib/deps.js";

function rateRow(i: typeof rateItems.$inferSelect): Rate {
  return {
    task: i.task, unit: i.unit, category: i.category as Rate["category"],
    cost: i.cost === null ? null : Number(i.cost), basis: i.basis === "sell" ? "sell" : "cost", group: i.groupName, note: i.note,
  };
}

function bookDto(b: typeof rateBooks.$inferSelect) {
  return { id: b.id, name: b.name, version: b.version, status: b.status, source: b.source, createdAt: b.createdAt, activatedAt: b.activatedAt };
}

export function registerRateRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/rate-books", auth, async () => {
    const books = await db.select().from(rateBooks).orderBy(desc(rateBooks.version));
    const counts = await db.select({ bookId: rateItems.rateBookId, n: count() }).from(rateItems).groupBy(rateItems.rateBookId);
    const map = new Map(counts.map((c) => [c.bookId, Number(c.n)]));
    return { books: books.map((b) => ({ ...bookDto(b), itemCount: map.get(b.id) ?? 0 })) };
  });

  app.get("/api/rate-books/:id", auth, async (req) => {
    const { id } = req.params as { id: string };
    const [book] = await db.select().from(rateBooks).where(eq(rateBooks.id, id)).limit(1);
    if (!book) throw notFound("Rate book not found");
    const items = await db.select().from(rateItems).where(eq(rateItems.rateBookId, id)).orderBy(asc(rateItems.task));
    return { book: bookDto(book), items: items.map(rateRow) };
  });

  app.post("/api/rate-books/import/preview", auth, async (req) => {
    const user = req.user!;
    if (!canManageRates(user)) throw forbidden("Only an administrator can import rates");
    const body = parse(rateImportSchema, req.body);
    const seen = new Set<string>();
    for (const r of body.rows) {
      if (seen.has(r.task)) throw conflict("duplicate_task", `The task "${r.task}" appears more than once`);
      seen.add(r.task);
    }
    const active = await getActiveRateBook(db);
    const before = new Map((active?.rates ?? []).map((r) => [r.task, r]));
    const rows = new Map(body.rows.map((r) => [r.task, r]));
    const added = [...rows.keys()].filter((t) => !before.has(t)).sort();
    const removed = [...before.keys()].filter((t) => !rows.has(t)).sort();
    const changed = [...rows.values()]
      .filter((r) => {
        const old = before.get(r.task);
        return old && (old.cost !== r.cost || old.basis !== r.basis || old.unit !== r.unit || old.category !== r.category);
      })
      .map((r) => ({ task: r.task, from: before.get(r.task)!.cost, to: r.cost }));
    const missingAutomatic = AUTOMATIC_TASKS.filter((t) => !rows.has(t));
    return {
      name: body.name,
      activeBook: active ? bookDto(active.book) : null,
      counts: { rows: body.rows.length, added: added.length, changed: changed.length, removed: removed.length },
      added, removed, changed, missingAutomatic,
    };
  });

  app.post("/api/rate-books/import/commit", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageRates(user)) throw forbidden("Only an administrator can import rates");
    const body = parse(rateImportSchema, req.body);
    const seen = new Set<string>();
    for (const r of body.rows) {
      if (seen.has(r.task)) throw conflict("duplicate_task", `The task "${r.task}" appears more than once`);
      seen.add(r.task);
    }
    const [{ max } = { max: 0 }] = await db.select({ max: sql<number>`coalesce(max(${rateBooks.version}), 0)` }).from(rateBooks);
    const version = Number(max) + 1;
    let bookId = "";
    await db.transaction(async (tx) => {
      const [book] = await tx.insert(rateBooks).values({ name: body.name, version, status: "draft", source: body.source, createdBy: user.id }).returning();
      bookId = book!.id;
      if (body.rows.length) {
        await tx.insert(rateItems).values(body.rows.map((r) => ({
          rateBookId: bookId, task: r.task, unit: r.unit, category: r.category,
          cost: r.cost === null ? null : r.cost.toFixed(2), basis: r.basis, groupName: r.group, note: r.note,
        })));
      }
      await writeAudit(tx, user, "rate_book.imported", "rate_book", bookId, null, { name: body.name, version, rows: body.rows.length });
    });
    const [book] = await db.select().from(rateBooks).where(eq(rateBooks.id, bookId));
    reply.code(201);
    return { book: bookDto(book!) };
  });

  app.post("/api/rate-books/:id/activate", auth, async (req) => {
    const user = req.user!;
    if (!canManageRates(user)) throw forbidden("Only an administrator can activate a rate book");
    const { id } = req.params as { id: string };
    const [book] = await db.select().from(rateBooks).where(eq(rateBooks.id, id)).limit(1);
    if (!book) throw notFound("Rate book not found");
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.update(rateBooks).set({ status: "archived" }).where(eq(rateBooks.status, "active"));
      await tx.update(rateBooks).set({ status: "active", activatedAt: now }).where(eq(rateBooks.id, id));
      await writeAudit(tx, user, "rate_book.activated", "rate_book", id, null, { name: book.name, version: book.version });
    });
    const [fresh] = await db.select().from(rateBooks).where(eq(rateBooks.id, id));
    return { book: bookDto(fresh!) };
  });
}
