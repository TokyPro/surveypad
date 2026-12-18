import { desc, eq, sql } from "drizzle-orm";
import { AUTOMATIC_TASKS, type Rate } from "@surveypad/engine";
import { files, jobs, quoteRevisions, rateBooks, rateItems } from "../db/schema.js";
import type { Db, Tx } from "../db/client.js";
import type { AppUser } from "../types.js";
import { writeAudit } from "./audit.js";
import { getActiveRateBook } from "./domain.js";
import { conflict } from "./errors.js";
import { unsentRooms } from "./library.js";
import { byName } from "./workbook.js";

type Book = typeof rateBooks.$inferSelect;
/** Two versions can't be made or activated at the same moment. */
export const lockRates = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('surveypad_rate_books'))`);

export function assertNoDuplicates(rows: Rate[]) {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.task)) throw conflict("duplicate_task", `The task "${r.task}" appears more than once`);
    seen.add(r.task);
  }
}

export async function addVersion(tx: Tx, user: AppUser, name: string, source: string, rows: Rate[]): Promise<Book> {
  await lockRates(tx);
  const [last] = await tx.select({ max: sql<number>`coalesce(max(${rateBooks.version}), 0)` }).from(rateBooks);
  const version = Number(last?.max ?? 0) + 1;
  const [book] = await tx.insert(rateBooks).values({ name, version, status: "draft", source, createdBy: user.id }).returning();
  if (rows.length) await tx.insert(rateItems).values(rows.map((r) => ({
    rateBookId: book!.id, task: r.task, unit: r.unit, category: r.category, cost: r.cost === null ? null : r.cost.toFixed(2), basis: r.basis, groupName: r.group, note: r.note,
  })));
  await writeAudit(tx, user, "rate_book.imported", "rate_book", book!.id, null, { name, version, rows: rows.length });
  return book!;
}

export async function activate(tx: Tx, user: AppUser, book: Book, now: Date): Promise<Book> {
  await lockRates(tx);
  await tx.update(rateBooks).set({ status: "archived" }).where(eq(rateBooks.status, "active"));
  const [fresh] = await tx.update(rateBooks).set({ status: "active", activatedAt: now }).where(eq(rateBooks.id, book.id)).returning();
  await writeAudit(tx, user, "rate_book.activated", "rate_book", book.id, null, { name: book.name, version: book.version });
  return fresh!;
}

/** The version in use before the active one. */
export async function previousBook(db: Pick<Db, "select">): Promise<Book | null> {
  const books = await db.select().from(rateBooks).orderBy(desc(rateBooks.activatedAt));
  const active = books.find((b) => b.status === "active")?.activatedAt;
  return (active && books.find((b) => b.status === "archived" && b.activatedAt && b.activatedAt < active)) || null;
}

/** Goes back to the version before. Its activation date is left as it was, so another undo goes one further back. */
export async function undoVersion(tx: Tx, user: AppUser, only?: string): Promise<{ book: Book; undone: Book }> {
  await lockRates(tx);
  const previous = await previousBook(tx), [active] = await tx.select().from(rateBooks).where(eq(rateBooks.status, "active"));
  if (!previous || !active || (only && active.id !== only)) throw conflict("nothing_to_undo", "There is no upload to undo");
  await tx.update(rateBooks).set({ status: "archived" }).where(eq(rateBooks.id, active.id));
  const [book] = await tx.update(rateBooks).set({ status: "active" }).where(eq(rateBooks.id, previous.id)).returning();
  await writeAudit(tx, user, "rate_book.undone", "rate_book", active.id, null, { name: active.name, version: active.version, backTo: previous.version });
  return { book: book!, undone: active };
}

/**
 * Tasks a workbook can't leave out: those SurveyPad adds to quotes by itself, and those a room on an unsent quote uses
 * (other tasks, photo lines, latex and specialist adhesive choices).
 */
export async function neededTasks(db: Db, rows: Rate[]): Promise<string[]> {
  const current = new Set(((await getActiveRateBook(db))?.rates ?? []).map((r) => r.task)), have = new Set(rows.map((r) => r.task.toLowerCase()));
  const need = new Set(AUTOMATIC_TASKS), rooms = await unsentRooms(db), open = new Set(rooms.map((r) => r.jobId));
  for (const { data } of rooms) {
    const room = data as { extras?: { task?: string | null }[]; [k: string]: unknown };
    for (const x of room.extras ?? []) if (x.task) need.add(x.task);
    // latexTask, specAdhTask...: a choice made from the rates, kept by name.
    for (const [key, v] of Object.entries(room)) if (/task$/i.test(key) && typeof v === "string") need.add(v);
  }
  if (open.size) {
    const photos = await db.select({ jobId: files.jobId, meta: files.meta }).from(files).where(sql`${files.removedAt} is null and ${files.meta} ->> 'task' is not null`);
    for (const p of photos) if (open.has(p.jobId)) need.add((p.meta as { task: string }).task);
  }
  return [...need].filter((t) => current.has(t) && !have.has(t.toLowerCase())).sort(byName);
}

/** The pricing choices held by every job and quote. */
export async function pricingChoices(db: Pick<Db, "select">) {
  const onJobs = await db.select({ pricing: jobs.pricing }).from(jobs), onQuotes = await db.select({ pricing: quoteRevisions.pricing }).from(quoteRevisions);
  return [...onJobs, ...onQuotes].map((r) => (r.pricing ?? {}) as { templateId?: string | null; priceListId?: string | null });
}
