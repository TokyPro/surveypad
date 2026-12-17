import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { roomMissing, externalMissing, type Room } from "@surveypad/engine";
import { auditLog, branches, jobStatusHistory, jobs, quoteRevisions, rooms as roomsTable, users } from "../db/schema.js";
import { canDeleteJob, canEditJob, canViewJob } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { jobPatchSchema, jobCreateSchema, roomWriteSchema } from "../lib/dto.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import {
  currentRevision, getHolidaySets, getSettings, jobSla, listRevisions, loadRooms, parsePricing, revisionDto,
  type JobRow, type Region,
} from "../lib/domain.js";
import type { Deps } from "../lib/deps.js";
import type { AppUser } from "../types.js";

export type { JobRow };

export function jobBase(job: JobRow) {
  return {
    id: job.id, number: job.number, clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail,
    clientRef: job.clientRef, siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode,
    region: job.region, secureSite: job.secureSite, surveyorId: job.surveyorId, branchId: job.branchId,
    status: job.status, pricing: parsePricing(job.pricing), requestedAt: job.requestedAt, surveyedAt: job.surveyedAt,
    surveyDirty: job.surveyDirty, firstSentAt: job.firstSentAt, acceptedAt: job.acceptedAt, closedAt: job.closedAt,
    accessNotes: job.accessNotes, notes: job.notes, version: job.version, createdBy: job.createdBy,
    createdAt: job.createdAt, updatedAt: job.updatedAt,
  };
}

/** Loads a job the user is allowed to see. Out-of-scope jobs answer 404 so their existence is not revealed. */
export async function jobForUser(deps: Deps, user: AppUser, id: string, mode: "view" | "edit" = "view"): Promise<JobRow> {
  const [job] = await deps.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) throw notFound("Job not found");
  const ok = mode === "view" ? canViewJob(user, job) : canEditJob(user, job);
  if (!ok) throw notFound("Job not found");
  return job;
}

export async function setJobStatus(
  db: Deps["db"], job: JobRow, status: JobRow["status"], user: AppUser | null, note = "", extra: Partial<typeof jobs.$inferInsert> = {},
) {
  await db.update(jobs).set({ status, updatedAt: new Date(), ...extra }).where(eq(jobs.id, job.id));
  await db.insert(jobStatusHistory).values({ jobId: job.id, status, byId: user?.id ?? null, byName: user?.name ?? "system", note });
}

export async function recordStatus(db: Pick<Deps["db"], "insert">, jobId: string, status: JobRow["status"], user: AppUser | null, note = "") {
  await db.insert(jobStatusHistory).values({ jobId, status, byId: user?.id ?? null, byName: user?.name ?? "system", note });
}

async function jobDetail(deps: Deps, job: JobRow) {
  const [rooms, revisions, settings, hols, history, [surveyor], [branch]] = await Promise.all([
    loadRooms(deps.db, job.id),
    listRevisions(deps.db, job.id),
    getSettings(deps.db),
    getHolidaySets(deps.db, [job.region as Region]),
    deps.db.select().from(jobStatusHistory).where(eq(jobStatusHistory.jobId, job.id)).orderBy(desc(jobStatusHistory.at)),
    job.surveyorId ? deps.db.select().from(users).where(eq(users.id, job.surveyorId)).limit(1) : Promise.resolve([]),
    job.branchId ? deps.db.select().from(branches).where(eq(branches.id, job.branchId)).limit(1) : Promise.resolve([]),
  ]);
  const cur = currentRevision(revisions);
  return {
    ...jobBase(job),
    rooms,
    revisions: revisions.map(revisionDto),
    currentRevision: cur ? revisionDto(cur) : null,
    history,
    sla: jobSla(job, settings, hols.get(job.region as Region) ?? new Set(), deps.now()),
    surveyorName: surveyor?.name ?? null,
    branchName: branch?.name ?? null,
  };
}

export function registerJobRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/jobs", auth, async (req) => {
    const user = req.user!;
    const scope = user.role === "admin" ? undefined : user.role === "manager" ? eq(jobs.branchId, user.branchId!) : eq(jobs.surveyorId, user.id);
    const rows = await db.select().from(jobs).where(scope).orderBy(desc(jobs.updatedAt));
    if (!rows.length) return { jobs: [] };

    const ids = rows.map((j) => j.id);
    const [settings, revisionRows, roomCounts, hols, surveyors] = await Promise.all([
      getSettings(db),
      db.select().from(quoteRevisions).where(inArray(quoteRevisions.jobId, ids)),
      db.select({ jobId: roomsTable.jobId, n: count() }).from(roomsTable).where(inArray(roomsTable.jobId, ids)).groupBy(roomsTable.jobId),
      getHolidaySets(db, [...new Set(rows.map((r) => r.region as Region))]),
      db.select({ id: users.id, name: users.name }).from(users),
    ]);
    const surveyorName = new Map(surveyors.map((s) => [s.id, s.name]));
    const roomCount = new Map(roomCounts.map((r) => [r.jobId, Number(r.n)]));
    const revsByJob = new Map<string, typeof revisionRows>();
    for (const r of revisionRows) (revsByJob.get(r.jobId) ?? revsByJob.set(r.jobId, []).get(r.jobId)!).push(r);

    return {
      jobs: rows.map((job) => {
        const revs = revsByJob.get(job.id) ?? [];
        const cur = revs.sort((a, b) => a.revisionNo - b.revisionNo).at(-1) ?? null;
        return {
          ...jobBase(job),
          surveyorName: job.surveyorId ? surveyorName.get(job.surveyorId) ?? null : null,
          roomCount: roomCount.get(job.id) ?? 0,
          sla: jobSla(job, settings, hols.get(job.region as Region) ?? new Set(), deps.now()),
          revision: cur ? { id: cur.id, revisionNo: cur.revisionNo, status: cur.status, totals: cur.totals } : null,
          revisionCount: revs.length,
        };
      }),
    };
  });

  app.post("/api/jobs", auth, async (req, reply) => {
    const user = req.user!;
    const body = parse(jobCreateSchema, req.body);
    let surveyorId = body.surveyorId;
    if (user.role === "surveyor") {
      if (surveyorId && surveyorId !== user.id) throw forbidden("A surveyor can only create their own dossiers");
      surveyorId = user.id;
    }
    let branchId = user.role === "admin" ? null : user.branchId;
    if (surveyorId) {
      const [s] = await db.select().from(users).where(eq(users.id, surveyorId)).limit(1);
      if (!s) throw notFound("Surveyor not found");
      branchId = s.branchId;
    }
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(jobs).values({
        id,
        clientName: body.clientName, clientContact: body.clientContact, clientEmail: body.clientEmail, clientRef: body.clientRef,
        siteName: body.siteName, siteAddress: body.siteAddress, sitePostcode: body.sitePostcode, region: body.region,
        secureSite: body.secureSite, surveyorId, branchId, accessNotes: body.accessNotes, notes: body.notes, createdBy: user.id,
      });
      await tx.insert(jobStatusHistory).values({ jobId: id, status: "requested", byId: user.id, byName: user.name, note: "Dossier created" });
      await writeAudit(tx, user, "job.created", "job", id, id, { clientName: body.clientName });
    });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
    reply.code(201);
    return jobDetail(deps, job!);
  });

  app.get("/api/jobs/:id", auth, async (req) => {
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, req.user!, id);
    return jobDetail(deps, job);
  });

  app.patch("/api/jobs/:id", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    const body = parse(jobPatchSchema, req.body);
    if (body.version !== undefined && body.version !== job.version) {
      throw conflict("version_conflict", "Someone changed this dossier since you opened it", { currentVersion: job.version });
    }
    if (body.surveyorId !== undefined && body.surveyorId !== job.surveyorId) {
      if (user.role === "surveyor") throw forbidden("Only a manager or an administrator can reassign a dossier");
      if (body.surveyorId) {
        const [s] = await db.select().from(users).where(eq(users.id, body.surveyorId)).limit(1);
        if (!s) throw notFound("Surveyor not found");
        if (user.role === "manager" && s.branchId !== user.branchId) throw forbidden("That surveyor belongs to another branch");
      }
    }
    if (job.status === "closed" || job.status === "cancelled") throw conflict("job_locked", "This dossier is closed");
    const { version: _v, pricing, ...rest } = body;
    const update: Partial<typeof jobs.$inferInsert> = { ...rest, updatedAt: new Date(), version: job.version + 1 };
    if (pricing) {
      const merged = parsePricing({ ...parsePricing(job.pricing), ...pricing });
      update.pricing = merged;
    }
    if (rest.surveyorId !== undefined && rest.surveyorId && rest.surveyorId !== job.surveyorId) {
      const [s] = await db.select().from(users).where(eq(users.id, rest.surveyorId)).limit(1);
      update.branchId = s?.branchId ?? job.branchId;
    }
    await db.update(jobs).set(update).where(eq(jobs.id, id));
    await writeAudit(db, user, "job.updated", "job", id, id, { fields: Object.keys(body) });
    const [fresh] = await db.select().from(jobs).where(eq(jobs.id, id));
    return jobDetail(deps, fresh!);
  });

  app.delete("/api/jobs/:id", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (!canDeleteJob(user, job)) throw forbidden("A dossier that has been sent cannot be deleted");
    await writeAudit(db, user, "job.deleted", "job", id, null, { number: job.number, clientName: job.clientName });
    await db.delete(jobs).where(eq(jobs.id, id));
    return { ok: true };
  });

  // ---- lifecycle ----

  app.post("/api/jobs/:id/schedule", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status !== "requested") throw conflict("invalid_status", `A ${job.status} dossier cannot be scheduled`);
    await setJobStatus(db, job, "scheduled", user, "Visit scheduled");
    await writeAudit(db, user, "job.scheduled", "job", id, id);
    return jobDetail(deps, { ...job, status: "scheduled" });
  });

  app.post("/api/jobs/:id/cancel", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status === "accepted" || job.status === "closed") throw conflict("invalid_status", "An accepted dossier cannot be cancelled");
    await setJobStatus(db, job, "cancelled", user, "Cancelled");
    await writeAudit(db, user, "job.cancelled", "job", id, id);
    return jobDetail(deps, { ...job, status: "cancelled" });
  });

  app.post("/api/jobs/:id/close", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status !== "accepted") throw conflict("invalid_status", "Only an accepted dossier can be closed");
    await setJobStatus(db, job, "closed", user, "Closed", { closedAt: new Date() });
    await writeAudit(db, user, "job.closed", "job", id, id);
    return jobDetail(deps, { ...job, status: "closed", closedAt: new Date() });
  });

  // ---- rooms ----

  const assertRoomsEditable = async (job: JobRow) => {
    if (job.status === "accepted" || job.status === "closed" || job.status === "cancelled") {
      throw conflict("job_locked", "This dossier is locked");
    }
    const cur = currentRevision(await listRevisions(db, job.id));
    if (cur && (cur.status === "sent" || cur.status === "accepted")) {
      throw conflict("use_amend", "The quote has already been sent: create a revision before changing the survey");
    }
  };

  const markSurveyDirty = async (job: JobRow) => {
    if (job.surveyedAt && !job.surveyDirty) {
      await db.update(jobs).set({ surveyDirty: true, updatedAt: new Date(), version: job.version + 1 }).where(eq(jobs.id, job.id));
    } else {
      await db.update(jobs).set({ updatedAt: new Date() }).where(eq(jobs.id, job.id));
    }
  };

  app.post("/api/jobs/:id/rooms", auth, async (req, reply) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    await assertRoomsEditable(job);
    const body = parse(roomWriteSchema, req.body);
    const roomId = randomUUID();
    const [existing] = await db.select({ n: count() }).from(roomsTable).where(eq(roomsTable.jobId, id));
    const data: Room = { ...body.data, id: roomId };
    await db.insert(roomsTable).values({ id: roomId, jobId: id, position: Number(existing?.n ?? 0), data, updatedBy: user.id });
    await markSurveyDirty(job);
    await writeAudit(db, user, "room.added", "room", roomId, id, { name: data.name });
    reply.code(201);
    return { room: data, version: 1 };
  });

  app.put("/api/jobs/:id/rooms/:roomId", auth, async (req) => {
    const user = req.user!;
    const { id, roomId } = req.params as { id: string; roomId: string };
    const job = await jobForUser(deps, user, id, "edit");
    await assertRoomsEditable(job);
    const body = parse(roomWriteSchema, req.body);
    const [row] = await db.select().from(roomsTable).where(and(eq(roomsTable.jobId, id), eq(roomsTable.id, roomId))).limit(1);
    if (!row) throw notFound("Room not found");
    if (body.version !== undefined && body.version !== row.version) {
      throw conflict("version_conflict", "This room was changed on another device", { current: { version: row.version, data: row.data } });
    }
    const data: Room = { ...body.data, id: roomId };
    await db.update(roomsTable).set({ data, version: row.version + 1, updatedBy: user.id, updatedAt: new Date() }).where(eq(roomsTable.id, roomId));
    await markSurveyDirty(job);
    await writeAudit(db, user, "room.updated", "room", roomId, id, { name: data.name });
    return { room: data, version: row.version + 1 };
  });

  app.delete("/api/jobs/:id/rooms/:roomId", auth, async (req) => {
    const user = req.user!;
    const { id, roomId } = req.params as { id: string; roomId: string };
    const job = await jobForUser(deps, user, id, "edit");
    await assertRoomsEditable(job);
    const [row] = await db.select().from(roomsTable).where(and(eq(roomsTable.jobId, id), eq(roomsTable.id, roomId))).limit(1);
    if (!row) throw notFound("Room not found");
    await db.delete(roomsTable).where(eq(roomsTable.id, roomId));
    await markSurveyDirty(job);
    await writeAudit(db, user, "room.removed", "room", roomId, id, { name: (row.data as Room).name });
    return { ok: true };
  });

  // ---- survey completion ----

  app.post("/api/jobs/:id/survey/complete", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status === "accepted" || job.status === "closed" || job.status === "cancelled") throw conflict("job_locked", "This dossier is locked");
    const rooms = await loadRooms(db, id);
    const pricing = parsePricing(job.pricing);
    const problems: { room: string; missing: string[] }[] = rooms
      .map((r) => ({ room: r.name, missing: roomMissing(r) }))
      .filter((p) => p.missing.length > 0);
    if (pricing.basis === "external") {
      const m = externalMissing(pricing);
      if (m.length) problems.push({ room: "Quote prepared in Excel", missing: m });
    } else if (!rooms.length) {
      problems.push({ room: "Survey", missing: ["at least one room"] });
    }
    if (problems.length) throw conflict("survey_incomplete", "Some items are still missing", { problems });

    const now = deps.now();
    const status = ["requested", "scheduled", "surveyed"].includes(job.status) ? "surveyed" : job.status;
    await db.transaction(async (tx) => {
      await tx.update(jobs).set({ surveyedAt: job.surveyedAt ?? now, surveyDirty: false, status, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
      if (status !== job.status) await recordStatus(tx, id, status, user, "Survey completed");
      await writeAudit(tx, user, "survey.completed", "job", id, id, { rooms: rooms.length, revalidated: !!job.surveyedAt });
    });
    const [fresh] = await db.select().from(jobs).where(eq(jobs.id, id));
    return jobDetail(deps, fresh!);
  });

  // ---- audit ----

  app.get("/api/jobs/:id/audit", auth, async (req) => {
    const { id } = req.params as { id: string };
    await jobForUser(deps, req.user!, id);
    const rows = await db.select().from(auditLog).where(eq(auditLog.jobId, id)).orderBy(desc(auditLog.at));
    return { entries: rows };
  });
}
