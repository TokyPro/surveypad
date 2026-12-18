import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, getTableColumns, inArray, isNull } from "drizzle-orm";
import { roomMissing, externalMissing, type Costing, type PriceList, type Room, type RoomTemplate } from "@surveypad/engine";
import { auditLog, branches, files, jobStatusHistory, jobs, quoteRevisions, rooms as roomsTable, users } from "../db/schema.js";
import { canDeleteJob, canEditJob, canViewJob } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { archiveSchema, jobPatchSchema, jobCreateSchema, roomWriteSchema, surveyCompleteSchema } from "../lib/dto.js";
import { badRequest, conflict,forbidden, idSchema, notFound, parse } from "../lib/errors.js";
import {
  currentRevision, isSending, getHolidaySets, getRates, getPriceList, getSettings, getTemplate, jobSla, listPhotos, listRevisions, loadRooms, loadVersionedRooms, parsePricing, priceRooms, revisionDto,
  type JobRow, type Region,
} from "../lib/domain.js";
import type { Deps } from "../lib/deps.js";
import type { AppUser } from "../types.js";

export type { JobRow };

/** The lists leave out the two documents only the job's own pages read. */
type JobHead = Omit<JobRow, "sheets" | "rams">;
const { sheets: _sheets, rams: _rams, ...headColumns } = getTableColumns(jobs);

export interface QuoteFollow {
  contactEmail?: string; acuProject?: string; archivedBy?: string; recordAt?: string;
  chases?: { at: string; by: string }[];
}
const follow = (job: Pick<JobRow, "quoteFollow">) => (job.quoteFollow ?? {}) as QuoteFollow;

const STATE_LABEL: Record<string, string> = {
  active: "Active", complete: "Job complete", on_hold: "On hold", cancelled_client: "Cancelled by client", cancelled_crown: "Cancelled by Crown", lost: "Lost", duplicate: "Duplicate",
};
/** Jobs closed or cancelled before job states existed say so too. */
const stateOf = (job: Pick<JobRow, "jobState" | "status">) =>
  job.jobState !== "active" ? job.jobState : job.status === "closed" ? "complete" : job.status === "cancelled" ? "cancelled_client" : "active";

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) (out.get(key(r)) ?? out.set(key(r), []).get(key(r))!).push(r);
  return out;
}
const isPrison = (siteType: string) => /^prison/i.test(siteType);
const shortDate = (d: Date | null) =>
  d ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }) : "blank";

export function jobBase(job: JobHead) {
  return {
    id: job.id, number: job.number, clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail,
    clientRef: job.clientRef, framework: job.framework, acumaticaQuote: job.acumaticaQuote,
    contactPhone: job.contactPhone, siteType: job.siteType, liveSite: job.liveSite, cameInBy: job.cameInBy, jobState: stateOf(job), sample: job.sample, archivedAt: job.archivedAt, quoteFollow: job.quoteFollow,
    siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode,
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
  if (mode === "edit" && job.archivedAt) throw conflict("job_archived", "This job is archived: an admin can reopen it from the Archive");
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
  const [rooms, photos, revisions, settings, hols, history, [surveyor], [branch]] = await Promise.all([
    loadVersionedRooms(deps.db, job.id),
    listPhotos(deps.db, job.id),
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
    photos,
    revisions: revisions.map(revisionDto),
    currentRevision: cur ? revisionDto(cur) : null,
    history,
    sla: jobSla(job, settings, hols.get(job.region as Region) ?? new Set(), deps.now()),
    surveyorName: surveyor?.name ?? null,
    branchName: branch?.name ?? null,
    sheets: job.sheets,
    rams: job.rams,
  };
}

export function registerJobRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/jobs", auth, async (req) => {
    const user = req.user!;
    const scope = user.role === "admin" ? undefined : user.role === "manager" ? eq(jobs.branchId, user.branchId!) : eq(jobs.surveyorId, user.id);
    const rows = await db.select(headColumns).from(jobs).where(scope).orderBy(desc(jobs.updatedAt));
    if (!rows.length) return { jobs: [] };

    const ids = rows.map((j) => j.id);
    const [settings, revisionRows, roomCounts, hols, surveyors] = await Promise.all([
      getSettings(db),
      // Not the lines, the rates or the frozen survey: a revision can weigh a megabyte.
      db.select({
        id: quoteRevisions.id, jobId: quoteRevisions.jobId, revisionNo: quoteRevisions.revisionNo, status: quoteRevisions.status, totals: quoteRevisions.totals,
        costing: quoteRevisions.costing, missing: quoteRevisions.missing, approvedAt: quoteRevisions.approvedAt, approvedTotal: quoteRevisions.approvedTotal, sentAt: quoteRevisions.sentAt,
      }).from(quoteRevisions).where(inArray(quoteRevisions.jobId, ids)).orderBy(asc(quoteRevisions.revisionNo)),
      db.select({ jobId: roomsTable.jobId, n: count() }).from(roomsTable).where(inArray(roomsTable.jobId, ids)).groupBy(roomsTable.jobId),
      getHolidaySets(db, [...new Set(rows.map((r) => r.region as Region))]),
      db.select({ id: users.id, name: users.name }).from(users),
    ]);
    const surveyorName = new Map(surveyors.map((x) => [x.id, x.name])), roomCount = new Map(roomCounts.map((r) => [r.jobId, Number(r.n)]));
    const revsByJob = groupBy(revisionRows, (r) => r.jobId);
    const current = (id: string) => revsByJob.get(id)?.at(-1) ?? null;

    /** What a quote not sent yet comes to, and what still stands in its way. */
    const checks = new Map<string, { sell: number; missing: number; unfinished: number; added: boolean; contributionPct: number; approval: "" | "needed" | "given" }>();
    const unsent = rows.filter((j) => (roomCount.get(j.id) || parsePricing(j.pricing).basis === "external") && (current(j.id)?.status ?? "draft") === "draft");
    if (unsent.length) {
      const unsentIds = unsent.map((j) => j.id), templates = new Map<string, RoomTemplate | null>(), lists = new Map<string, PriceList | null>();
      const [rates, all] = await Promise.all([getRates(db), db.select().from(roomsTable).where(inArray(roomsTable.jobId, unsentIds)).orderBy(roomsTable.position)]);
      const roomsByJob = groupBy(all, (r) => r.jobId), late: string[] = [];
      for (const job of unsent) {
        const pricing = parsePricing(job.pricing), own = (roomsByJob.get(job.id) ?? []).map((r) => r.data as Room), draft = current(job.id);
        let costing: Costing, sell: number, missing: number;
        if (draft) {
          costing = draft.costing as Costing;
          sell = (draft.totals as { subtotal: number }).subtotal;
          missing = (draft.missing as string[]).length;
        } else {
          if (pricing.templateId && !templates.has(pricing.templateId)) templates.set(pricing.templateId, await getTemplate(db, pricing.templateId));
          if (pricing.priceListId && !lists.has(pricing.priceListId)) lists.set(pricing.priceListId, await getPriceList(db, pricing.priceListId));
          const p = priceRooms(own, {
            settings, rates, pricing, template: templates.get(pricing.templateId ?? "") ?? null, priceList: lists.get(pricing.priceListId ?? "") ?? null, pinnedRates: {},
          });
          costing = p.costing;
          sell = p.subtotal;
          missing = p.missing.length;
        }
        const unfinished = job.surveyedAt && pricing.basis !== "external" ? own.filter((r) => roomMissing(r).length).length : 0;
        if (unfinished) late.push(job.id);
        const given = !!draft?.approvedAt && Number(draft.approvedTotal) === (draft.totals as { total: number }).total;
        checks.set(job.id, { sell, missing, unfinished, added: false, contributionPct: costing.contributionPct, approval: costing.status !== "approval_required" ? "" : given ? "given" : "needed" });
      }
      if (late.length) {
        const added = await db.select({ jobId: auditLog.jobId, roomId: auditLog.entityId, at: auditLog.at }).from(auditLog)
          .where(and(inArray(auditLog.jobId, late), eq(auditLog.action, "room.added")));
        for (const id of late) {
          const surveyed = rows.find((j) => j.id === id)!.surveyedAt!, after = new Set(added.filter((a) => a.jobId === id && a.at > surveyed).map((a) => a.roomId));
          checks.get(id)!.added = roomsByJob.get(id)!.filter((r) => roomMissing(r.data as Room).length).every((r) => after.has(r.id));
        }
      }
    }

    return {
      jobs: rows.map((job) => {
        const cur = current(job.id), check = checks.get(job.id) ?? null;
        return {
          ...jobBase(job),
          surveyorName: job.surveyorId ? surveyorName.get(job.surveyorId) ?? null : null,
          roomCount: roomCount.get(job.id) ?? 0,
          sla: jobSla(job, settings, hols.get(job.region as Region) ?? new Set(), deps.now()),
          revision: cur ? { id: cur.id, revisionNo: cur.revisionNo, status: cur.status, totals: cur.totals, sentAt: cur.sentAt } : null,
          revisionCount: revsByJob.get(job.id)?.length ?? 0,
          soFar: cur ? null : check?.sell ?? null,
          check,
        };
      }),
    };
  });

  app.post("/api/jobs", auth, async (req, reply) => {
    const user = req.user!;
    const body = parse(jobCreateSchema, req.body);
    let surveyorId = body.surveyorId;
    if (user.role === "surveyor") {
      if (surveyorId && surveyorId !== user.id) throw forbidden("A surveyor can only create their own jobs");
      surveyorId = user.id;
    }
    let branchId = user.role === "admin" ? null : user.branchId;
    if (surveyorId) {
      const [s] = await db.select().from(users).where(eq(users.id, surveyorId)).limit(1);
      if (!s) throw notFound("Surveyor not found");
      branchId = s.branchId;
    }
    const requestedAt = body.requestedAt ? new Date(body.requestedAt) : deps.now();
    if (requestedAt.getTime() > deps.now().getTime() + 60_000) throw badRequest("date_in_future", "The received time can't be in the future.");
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(jobs).values({
        id,
        clientName: body.clientName, clientContact: body.clientContact, clientEmail: body.clientEmail, clientRef: body.clientRef, framework: body.framework,
        siteName: body.siteName, siteAddress: body.siteAddress, sitePostcode: body.sitePostcode, region: body.region,
        contactPhone: body.contactPhone, siteType: body.siteType, liveSite: body.liveSite, cameInBy: body.cameInBy, requestedAt,
        secureSite: body.siteType ? isPrison(body.siteType) : body.secureSite, surveyorId, branchId, accessNotes: body.accessNotes, notes: body.notes, createdBy: user.id,
      });
      await tx.insert(jobStatusHistory).values({ jobId: id, status: "requested", byId: user.id, byName: user.name, note: "Request logged" });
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
      throw conflict("version_conflict", "Someone changed this job since you opened it", { currentVersion: job.version });
    }
    if (body.surveyorId !== undefined && body.surveyorId !== job.surveyorId) {
      if (user.role === "surveyor") throw forbidden("Only a manager or an administrator can reassign a job");
      if (body.surveyorId) {
        const [s] = await db.select().from(users).where(eq(users.id, body.surveyorId)).limit(1);
        if (!s) throw notFound("Surveyor not found");
        if (user.role === "manager" && s.branchId !== user.branchId) throw forbidden("That surveyor belongs to another branch");
      }
    }
    const { version: _v, pricing, contactEmail, acuProject, jobState, requestedAt, surveyedAt, firstSentAt, acceptedAt, ...rest } = body;
    const legacy = job.status === "closed" || job.status === "cancelled";
    if (legacy && Object.keys(body).some((k) => k !== "jobState" && k !== "version")) throw conflict("job_locked", "This job is closed");
    const now = deps.now(), changes: string[] = [];
    const update: Partial<typeof jobs.$inferInsert> = { ...rest, updatedAt: new Date(), version: job.version + 1 };

    const dates = {
      requestedAt: requestedAt === undefined ? job.requestedAt : new Date(requestedAt),
      surveyedAt: surveyedAt === undefined ? job.surveyedAt : surveyedAt && new Date(surveyedAt),
      firstSentAt: firstSentAt === undefined ? job.firstSentAt : firstSentAt && new Date(firstSentAt),
      acceptedAt: acceptedAt === undefined ? job.acceptedAt : acceptedAt && new Date(acceptedAt),
    };
    const moved = (Object.keys(dates) as (keyof typeof dates)[]).filter((k) => (dates[k] || null)?.getTime() !== job[k]?.getTime());
    if (moved.length) {
      if (user.role !== "admin") throw forbidden("Only an admin can change the owner or the SLA dates.");
      const { requestedAt: req_, surveyedAt: surv, firstSentAt: sent, acceptedAt: acc } = dates;
      if ([req_, surv, sent, acc].some((d) => d && d.getTime() > now.getTime() + 60_000)) throw badRequest("date_in_future", "Dates can't be in the future.");
      // These three steps have their own checks: this form corrects when they happened, it never makes them happen or undoes them.
      if (surv && !job.surveyedAt) throw conflict("survey_not_completed", "Press Survey completed on the Site survey tab first: the date can be corrected afterwards.");
      if (!sent !== !job.firstSentAt) throw conflict("quote_not_sent", job.firstSentAt ? "A quote that was sent stays sent: its date can be corrected, not removed." : "Send the quote from the Customer quote tab first: the date can be corrected afterwards.");
      if (!acc !== !job.acceptedAt) throw conflict("quote_not_accepted", job.acceptedAt ? "Use Clear acceptance on the Customer quote tab to remove an acceptance." : "Record the acceptance with Quote accepted first: the date can be corrected afterwards.");
      if (!surv && job.surveyedAt && job.firstSentAt) throw badRequest("date_order", "Enter when the survey was completed before the quote sent date.");
      if (surv && surv < req_) throw badRequest("date_order", "The survey can't be completed before the request was received.");
      if (sent && surv && sent < surv) throw badRequest("date_order", "The quote can't be sent before the survey was completed.");
      if (acc && sent && acc < sent) throw badRequest("date_order", "The quote can't be accepted before it was sent.");
      Object.assign(update, Object.fromEntries(moved.map((k) => [k, dates[k]])));
      const label = { requestedAt: "request received", surveyedAt: "survey date", firstSentAt: "quote sent date", acceptedAt: "accepted date" };
      for (const k of moved) changes.push(`${label[k]} ${shortDate(job[k])} to ${shortDate(dates[k] || null)}`);
      if (!surv && job.surveyedAt) {
        update.surveyDirty = false;
        if (job.status === "surveyed") update.status = "requested";
      }
    }

    if (jobState !== undefined && jobState !== stateOf(job)) {
      changes.push(`status from ${STATE_LABEL[stateOf(job)]} to ${STATE_LABEL[jobState]}`);
      update.jobState = jobState;
      update.closedAt = jobState === "complete" ? now : null;
      if (legacy) update.status = await statusBefore(job);
    }
    if (rest.siteType !== undefined && rest.siteType !== job.siteType) {
      update.secureSite = isPrison(rest.siteType);
      if (update.secureSite && !job.secureSite) changes.push("site type to prison or secure site");
    }
    if (rest.liveSite !== undefined && rest.liveSite !== job.liveSite) changes.push(`live site to ${{ yes: "Yes", no: "No", "": "not known" }[rest.liveSite]}`);
    if (contactEmail !== undefined || acuProject !== undefined) {
      update.quoteFollow = { ...follow(job), ...(contactEmail !== undefined && { contactEmail }), ...(acuProject !== undefined && { acuProject }) };
    }
    if (pricing) {
      const merged = parsePricing({ ...parsePricing(job.pricing), ...pricing });
      update.pricing = merged;
    }
    if (rest.surveyorId !== undefined && rest.surveyorId && rest.surveyorId !== job.surveyorId) {
      const [s] = await db.select().from(users).where(eq(users.id, rest.surveyorId)).limit(1);
      const [was] = job.surveyorId ? await db.select({ name: users.name }).from(users).where(eq(users.id, job.surveyorId)) : [];
      update.branchId = s?.branchId ?? job.branchId;
      changes.push(`owner ${was?.name ?? "nobody"} to ${s?.name}`);
    }
    await db.transaction(async (tx) => {
      await tx.update(jobs).set(update).where(eq(jobs.id, id));
      if (update.status && update.status !== job.status) await recordStatus(tx, id, update.status, user, legacy ? "Reinstated" : "Survey date removed");
      // The customer's answer and a sending noted by hand are dates someone typed: their revision follows. An e-mail keeps the time it left.
      if (moved.includes("acceptedAt")) await tx.update(quoteRevisions).set({ acceptedAt: dates.acceptedAt || null }).where(and(eq(quoteRevisions.jobId, id), eq(quoteRevisions.status, "accepted")));
      if (moved.includes("firstSentAt")) {
        const [first] = await tx.select({ id: quoteRevisions.id, delivery: quoteRevisions.delivery }).from(quoteRevisions).where(eq(quoteRevisions.jobId, id)).orderBy(asc(quoteRevisions.revisionNo)).limit(1);
        if (first && (first.delivery as { provider?: string } | null)?.provider === "by-hand") await tx.update(quoteRevisions).set({ sentAt: dates.firstSentAt || null }).where(eq(quoteRevisions.id, first.id));
      }
      await writeAudit(tx, user, "job.updated", "job", id, id, { fields: Object.keys(body), changes });
    });
    const [fresh] = await db.select().from(jobs).where(eq(jobs.id, id));
    return jobDetail(deps, fresh!);
  });

  app.delete("/api/jobs/:id", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (!canDeleteJob(user, job)) throw forbidden("A job that has been sent cannot be deleted");
    if (job.archivedAt) throw conflict("job_archived", "Reopen this job from the Archive before deleting it");
    await writeAudit(db, user, "job.deleted", "job", id, null, { number: job.number, clientName: job.clientName });
    const stored = [
      ...(await db.select({ key: files.storageKey }).from(files).where(eq(files.jobId, id))),
      ...(await db.select({ key: quoteRevisions.pdfKey }).from(quoteRevisions).where(eq(quoteRevisions.jobId, id))),
    ].filter((f) => f.key);
    await db.delete(jobs).where(eq(jobs.id, id));
    const dropped = await Promise.allSettled(stored.map((f) => deps.storage.drop(f.key)));
    for (const d of dropped) if (d.status === "rejected") req.log.error({ err: d.reason }, "a stored file could not be removed");
    return { ok: true };
  });

  // ---- lifecycle ----

  app.post("/api/jobs/:id/schedule", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status !== "requested") throw conflict("invalid_status", `A ${job.status} job cannot be scheduled`);
    await setJobStatus(db, job, "scheduled", user, "Visit scheduled");
    await writeAudit(db, user, "job.scheduled", "job", id, id);
    return jobDetail(deps, { ...job, status: "scheduled" });
  });

  app.post("/api/jobs/:id/cancel", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status === "accepted" || job.status === "closed") throw conflict("invalid_status", "An accepted job cannot be cancelled");
    await setJobStatus(db, job, "cancelled", user, "Cancelled");
    await writeAudit(db, user, "job.cancelled", "job", id, id);
    return jobDetail(deps, { ...job, status: "cancelled" });
  });

  app.post("/api/jobs/:id/close", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status !== "accepted") throw conflict("invalid_status", "Only an accepted job can be closed");
    await setJobStatus(db, job, "closed", user, "Closed", { closedAt: new Date() });
    await writeAudit(db, user, "job.closed", "job", id, id);
    return jobDetail(deps, { ...job, status: "closed", closedAt: new Date() });
  });

  /** Where a job closed before job states existed goes back to. */
  async function statusBefore(job: JobRow): Promise<JobRow["status"]> {
    if (job.acceptedAt) return "accepted";
    const cur = currentRevision(await listRevisions(db, job.id));
    return cur ? (cur.status === "sent" ? "sent" : "quoted") : job.surveyedAt ? "surveyed" : "requested";
  }

  // ---- finished jobs ----

  const admin = (user: AppUser) => { if (user.role !== "admin") throw forbidden("Only an administrator can archive or reopen a job"); };

  app.post("/api/jobs/:id/archive", auth, async (req) => {
    const user = req.user!, { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    admin(user);
    if (!job.acceptedAt) throw conflict("not_accepted", "Only a won job can be archived");
    const { acuProject } = parse(archiveSchema, req.body), now = deps.now();
    const values = { archivedAt: now, quoteFollow: { ...follow(job), acuProject, archivedBy: user.name }, updatedAt: now, version: job.version + 1 };
    await db.update(jobs).set(values).where(and(eq(jobs.id, id), isNull(jobs.archivedAt)));
    await writeAudit(db, user, "job.archived", "job", id, id, { acuProject });
    return jobDetail(deps, { ...job, ...values });
  });

  app.delete("/api/jobs/:id/archive", auth, async (req) => {
    const user = req.user!, { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id);
    admin(user);
    if (!job.archivedAt) throw conflict("not_archived", "This job is not in the archive");
    const values = { archivedAt: null, updatedAt: deps.now(), version: job.version + 1 };
    await db.update(jobs).set(values).where(eq(jobs.id, id));
    await writeAudit(db, user, "job.unarchived", "job", id, id);
    return jobDetail(deps, { ...job, ...values });
  });

  /** The record is put together on the device: this notes that someone saved it. */
  app.post("/api/jobs/:id/record-saved", auth, async (req) => {
    const user = req.user!, { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id), recordAt = deps.now().toISOString();
    if (!job.archivedAt) await db.update(jobs).set({ quoteFollow: { ...follow(job), recordAt } }).where(eq(jobs.id, id));
    await writeAudit(db, user, "job.record_saved", "job", id, id);
    return { recordAt };
  });

  // ---- quote follow-up ----

  app.post("/api/jobs/:id/chase", auth, async (req) => {
    const user = req.user!, { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (job.status !== "sent") throw conflict("no_sent_quote", "There is no sent quote waiting for an answer");
    const at = deps.now().toISOString(), quoteFollow = { ...follow(job), chases: [...(follow(job).chases ?? []), { at, by: user.name }].slice(-50) };
    await db.update(jobs).set({ quoteFollow, updatedAt: deps.now() }).where(eq(jobs.id, id));
    await writeAudit(db, user, "quote.chased", "job", id, id);
    return jobDetail(deps, { ...job, quoteFollow });
  });

  app.delete("/api/jobs/:id/chase", auth, async (req) => {
    const user = req.user!, { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit"), quoteFollow = { ...follow(job), chases: (follow(job).chases ?? []).slice(0, -1) };
    await db.update(jobs).set({ quoteFollow, updatedAt: deps.now() }).where(eq(jobs.id, id));
    await writeAudit(db, user, "quote.chase_removed", "job", id, id);
    return jobDetail(deps, { ...job, quoteFollow });
  });

  // ---- rooms ----

  const assertRoomsEditable = async (job: JobRow) => {
    if (job.status === "accepted" || job.status === "closed" || job.status === "cancelled") {
      throw conflict("job_locked", "This job is locked");
    }
    const cur = currentRevision(await listRevisions(db, job.id));
    if (cur && isSending(cur, deps.now())) throw conflict("send_in_progress", "The quote is being sent: wait a moment");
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
    const data: Room = { ...body.data, id: roomId };
    if (!row) {
      if (body.version !== 0) throw notFound("Room not found");
      const [existing] = await db.select({ n: count() }).from(roomsTable).where(eq(roomsTable.jobId, id));
      await db.insert(roomsTable).values({ id: parse(idSchema, roomId), jobId: id, position: Number(existing?.n ?? 0), data, updatedBy: user.id });
      await markSurveyDirty(job);
      await writeAudit(db, user, "room.added", "room", roomId, id, { name: data.name });
      return { room: data, version: 1 };
    }
    if (body.version !== undefined && body.version !== row.version) {
      // The same content sent again: the first answer was lost on the way back to the tablet.
      if (isDeepStrictEqual(JSON.parse(JSON.stringify(data)), row.data)) return { room: data, version: row.version };
      throw conflict("version_conflict", "This room was changed on another device", { current: { version: row.version, data: row.data } });
    }
    const saved = await db.update(roomsTable).set({ data, version: row.version + 1, updatedBy: user.id, updatedAt: new Date() })
      .where(and(eq(roomsTable.id, roomId), eq(roomsTable.version, row.version))).returning({ id: roomsTable.id });
    if (!saved.length) throw conflict("version_busy", "This room is being changed on another device, try again");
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
    if (job.status === "accepted" || job.status === "closed" || job.status === "cancelled") throw conflict("job_locked", "This job is locked");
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
    const { visitedAt } = parse(surveyCompleteSchema, req.body ?? {});
    // Completing again after changes: the visit date and the quote clock stay as they were.
    const surveyedAt = job.surveyedAt ?? (visitedAt ? new Date(visitedAt) : now);
    if (!job.surveyedAt && visitedAt) {
      if (surveyedAt.getTime() > now.getTime() + 60_000) throw badRequest("visit_in_future", "The site visit can't be in the future.");
      if (surveyedAt < job.requestedAt) {
        const received = job.requestedAt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
        throw badRequest("visit_before_request", `The site visit can't be before the request was received (${received}).`);
      }
    }
    const status = ["requested", "scheduled", "surveyed"].includes(job.status) ? "surveyed" : job.status;
    await db.transaction(async (tx) => {
      await tx.update(jobs).set({ surveyedAt,surveyDirty: false, status, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
      if (status !== job.status) await recordStatus(tx, id, status, user, "Survey completed");
      await writeAudit(tx, user, "survey.completed", "job", id, id, { rooms: rooms.length, revalidated: !!job.surveyedAt, visitedAt: surveyedAt.toISOString() });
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
