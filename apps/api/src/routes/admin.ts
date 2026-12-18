import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import {
  auditLog, branches, files, jobs, jobStatusHistory, library, priceSources, products, quoteRevisions, rateBooks, rateItems, rooms, roomTemplates, settings, users,
} from "../db/schema.js";
import { refreshSamples } from "../db/demo.js";
import { canManageUsers } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { auditQuerySchema, branchSchema, userCreateSchema, userPatchSchema } from "../lib/dto.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import { hashPassword } from "../lib/password.js";
import type { Deps } from "../lib/deps.js";

const userDto = (u: typeof users.$inferSelect) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, branchId: u.branchId, active: u.active, createdAt: u.createdAt,
});

export function registerAdminRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/users", auth, async (req) => {
    const user = req.user!;
    const rows = user.role === "manager"
      ? await db.select().from(users).where(eq(users.branchId, user.branchId!)).orderBy(asc(users.name))
      : await db.select().from(users).orderBy(asc(users.name));
    return { users: rows.map(userDto) };
  });

  app.post("/api/users", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can create accounts");
    const body = parse(userCreateSchema, req.body);
    const [existing] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    if (existing) throw conflict("email_taken", "An account already exists with this e-mail");
    if (body.role === "manager" && !body.branchId) throw conflict("branch_needed", "Choose a branch first: a manager sees the jobs of their branch");
    if (body.branchId) {
      const [b] = await db.select().from(branches).where(eq(branches.id, body.branchId)).limit(1);
      if (!b) throw notFound("Branch not found");
    }
    const [row] = await db.insert(users).values({
      email: body.email, name: body.name, role: body.role, branchId: body.branchId, passwordHash: await hashPassword(body.password),
    }).returning();
    await writeAudit(db, user, "user.created", "user", row!.id, null, { name: body.name, email: body.email, role: body.role });
    reply.code(201);
    return { user: userDto(row!) };
  });

  app.patch("/api/users/:id", auth, async (req) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can change accounts");
    const { id } = req.params as { id: string };
    const body = parse(userPatchSchema, req.body);
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!row) throw notFound("User not found");
    const loses = row.active && row.role === "admin" && ((body.role !== undefined && body.role !== "admin") || body.active === false);
    if (loses && id === user.id) throw conflict("own_account", "You can't remove your own admin access: another admin has to do it");
    if (loses) {
      const [others] = await db.select({ n: count() }).from(users).where(and(eq(users.role, "admin"), eq(users.active, true), ne(users.id, id)));
      if (!Number(others!.n)) throw conflict("last_admin", "SurveyPad needs at least one active admin");
    }
    const role = body.role ?? row.role, branchId = body.branchId === undefined ? row.branchId : body.branchId;
    if (role === "manager" && !branchId) throw conflict("branch_needed", "Choose a branch first: a manager sees the jobs of their branch");
    if (body.branchId) {
      const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.id, body.branchId)).limit(1);
      if (!b) throw notFound("Branch not found");
    }
    const update: Partial<typeof users.$inferInsert> = {};
    if (body.name !== undefined) update.name = body.name;
    if (body.role !== undefined) update.role = body.role;
    if (body.branchId !== undefined) update.branchId = body.branchId;
    if (body.active !== undefined) update.active = body.active;
    if (body.password !== undefined) update.passwordHash = await hashPassword(body.password);
    await db.update(users).set(update).where(eq(users.id, id));
    const changes = [
      body.name !== undefined && body.name !== row.name && `renamed to ${body.name}`,
      body.role !== undefined && body.role !== row.role && `role ${row.role} to ${body.role}`,
      body.branchId !== undefined && body.branchId !== row.branchId && "branch changed",
      body.active !== undefined && body.active !== row.active && (body.active ? "reactivated" : "deactivated"),
      body.password !== undefined && "password set",
    ].filter(Boolean);
    await writeAudit(db, user, "user.updated", "user", id, null, { name: row.name, fields: Object.keys(body), changes });
    const [fresh] = await db.select().from(users).where(eq(users.id, id));
    return { user: userDto(fresh!) };
  });

  app.get("/api/branches", auth, async () => {
    const rows = await db.select().from(branches).orderBy(asc(branches.name));
    return { branches: rows };
  });

  app.post("/api/branches", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can create branches");
    const body = parse(branchSchema, req.body);
    const [existing] = await db.select().from(branches).where(eq(branches.name, body.name)).limit(1);
    if (existing) throw conflict("branch_exists", "A branch with this name already exists");
    const [row] = await db.insert(branches).values({ name: body.name }).returning();
    reply.code(201);
    return { branch: row };
  });

  // ---- activity ----

  app.get("/api/audit", auth, async (req) => {
    if (!canManageUsers(req.user!)) throw forbidden("Only an administrator can read the activity log");
    const { limit } = parse(auditQuerySchema, req.query);
    const [entries, [total]] = await Promise.all([
      db.select({
        id: auditLog.id, at: auditLog.at, userName: auditLog.userName, action: auditLog.action, entity: auditLog.entity, entityId: auditLog.entityId, detail: auditLog.detail, jobNumber: jobs.number,
      }).from(auditLog).leftJoin(jobs, eq(jobs.id, auditLog.jobId)).orderBy(desc(auditLog.id)).limit(limit),
      db.select({ n: count() }).from(auditLog),
    ]);
    return { entries, total: Number(total!.n) };
  });

  // ---- the data as a whole ----

  app.get("/api/data", auth, async (req) => {
    if (!canManageUsers(req.user!)) throw forbidden();
    const [counts, [last]] = await Promise.all([
      db.select({ sample: jobs.sample, n: count() }).from(jobs).groupBy(jobs.sample),
      db.select({ at: auditLog.at }).from(auditLog).where(eq(auditLog.action, "data.backed_up")).orderBy(desc(auditLog.id)).limit(1),
    ]);
    const of = (sample: boolean) => Number(counts.find((c) => c.sample === sample)?.n ?? 0);
    return { own: of(false), sample: of(true), lastBackupAt: last?.at ?? null };
  });

  /** Everything but the passwords and the picture files themselves. */
  app.get("/api/backup", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can back up the data");
    const now = deps.now();
    const [jobRows, roomRows, revisions, history, photos, settingsRows, books, items, productRows, sources, documents, templates, people, branchRows] = await Promise.all([
      db.select().from(jobs).orderBy(asc(jobs.number)), db.select().from(rooms).orderBy(asc(rooms.position)), db.select().from(quoteRevisions).orderBy(asc(quoteRevisions.revisionNo)),
      db.select().from(jobStatusHistory).orderBy(asc(jobStatusHistory.at)), db.select().from(files).orderBy(asc(files.createdAt)), db.select().from(settings).orderBy(asc(settings.effectiveFrom)),
      db.select().from(rateBooks).orderBy(asc(rateBooks.version)), db.select().from(rateItems), db.select().from(products), db.select().from(priceSources), db.select().from(library),
      db.select().from(roomTemplates), db.select().from(users), db.select().from(branches),
    ]);
    const group = <T extends { jobId: string }>(rows: T[]) => {
      const out = new Map<string, T[]>();
      for (const r of rows) (out.get(r.jobId) ?? out.set(r.jobId, []).get(r.jobId)!).push(r);
      return (id: string) => out.get(id) ?? [];
    };
    const roomsOf = group(roomRows), revisionsOf = group(revisions), historyOf = group(history), photosOf = group(photos);
    await writeAudit(db, user, "data.backed_up", "data", "all", null, { jobs: jobRows.length });
    return reply.type("application/json; charset=utf-8").header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename="surveypad-backup-${now.toISOString().slice(0, 10)}.json"`)
      .send(JSON.stringify({
        app: "SurveyPad", version: 2, exportedAt: now,
        jobs: jobRows.map((j) => ({ ...j, rooms: roomsOf(j.id), revisions: revisionsOf(j.id), history: historyOf(j.id), files: photosOf(j.id) })),
        settings: settingsRows, rateBooks: books.map((b) => ({ ...b, items: items.filter((i) => i.rateBookId === b.id) })), products: productRows, priceSources: sources, library: documents, roomTemplates: templates,
        users: people.map(userDto), branches: branchRows,
      }));
  });

  app.post("/api/samples/refresh", auth, async (req) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can replace the sample jobs");
    const keys = [
      ...(await db.select({ key: files.storageKey }).from(files).innerJoin(jobs, eq(jobs.id, files.jobId)).where(eq(jobs.sample, true))),
      ...(await db.select({ key: quoteRevisions.pdfKey }).from(quoteRevisions).innerJoin(jobs, eq(jobs.id, quoteRevisions.jobId)).where(eq(jobs.sample, true))),
    ].map((k) => k.key).filter(Boolean);
    await refreshSamples(db, deps.now());
    const kept = new Set(keys.length ? (await db.select({ key: files.storageKey }).from(files).where(inArray(files.storageKey, keys))).map((k) => k.key) : []);
    const dropped = await Promise.allSettled(keys.filter((k) => !kept.has(k)).map((k) => deps.storage.drop(k)));
    for (const d of dropped) if (d.status === "rejected") req.log.error({ err: d.reason }, "a stored file could not be removed");
    await writeAudit(db, user, "data.samples_refreshed", "data", "samples");
    return { ok: true };
  });
}
