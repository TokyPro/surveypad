import type { FastifyInstance } from "fastify";
import { and, eq, ne } from "drizzle-orm";
import { priceJob, type Costing, type Line, type Rate } from "@surveypad/engine";
import { jobs, outbox, quoteRevisions } from "../db/schema.js";
import { canApprove } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { acceptSchema, amendSchema, approveSchema, surveyHash } from "../lib/dto.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import {
  currentRevision, getActiveRateBook, getSettings, getTemplate, listRevisions, loadRooms, parsePricing, revisionDto,
  type RevisionRow,
} from "../lib/domain.js";
import type { Deps } from "../lib/deps.js";
import { jobForUser, recordStatus } from "./jobs.js";

const rateMap = (rates: Rate[]): Record<string, Rate> => Object.fromEntries(rates.map((r) => [r.task, r]));

/**
 * A later revision keeps the rates of the tasks it already priced; tasks added afterwards take today's rate.
 * Pinned rates are stored per revision, so this reads them back from the previous revision's own lines.
 */
function pinsFromRevision(rev: RevisionRow): Record<string, Rate> {
  const stored = (rev.pinnedRates ?? {}) as Record<string, Rate>;
  const lines = (rev.lines ?? []) as Line[];
  const out: Record<string, Rate> = {};
  for (const line of lines) {
    const rate = stored[line.task];
    if (rate) out[line.task] = rate;
  }
  return out;
}

interface Totals { subtotal: number; vat: number; vatPct: number; reverseCharge: boolean; total: number; area: number }

export function registerQuoteRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/jobs/:id/quote", auth, async (req) => {
    const { id } = req.params as { id: string };
    await jobForUser(deps, req.user!, id);
    const revs = await listRevisions(db, id);
    return { revisions: revs.map(revisionDto), current: currentRevision(revs) ? revisionDto(currentRevision(revs)!) : null };
  });

  app.post("/api/jobs/:id/quote/price", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (["accepted", "closed", "cancelled"].includes(job.status)) throw conflict("job_locked", "This dossier is locked");

    const rooms = await loadRooms(db, id);
    const revs = await listRevisions(db, id);
    const cur = currentRevision(revs);
    const pricing = parsePricing(job.pricing);
    const [settings, active, template] = await Promise.all([getSettings(db), getActiveRateBook(db), getTemplate(db, pricing.templateId)]);
    if (!active) throw conflict("no_rate_book", "No rate book is active: import and activate one first");

    const activeMap = rateMap(active.rates);
    const existingDraft = cur && cur.status === "draft" ? cur : null;
    if (!existingDraft && revs.length >= 10) throw conflict("max_revisions", "A quote cannot have more than 10 revisions");

    const pins: Record<string, Rate> = existingDraft
      ? ((existingDraft.pinnedRates ?? {}) as Record<string, Rate>)
      : { ...activeMap, ...(cur ? pinsFromRevision(cur) : {}) };

    const priced = priceJob({ rooms, pricing, rates: active.rates, settings, template, pinnedRates: pins });
    const totals: Totals = {
      subtotal: priced.subtotal, vat: priced.vat, vatPct: priced.vatPct, reverseCharge: priced.reverseCharge, total: priced.total, area: priced.area,
    };
    const now = deps.now();
    const hash = surveyHash(rooms, pricing);
    const base = {
      engineVersion: priced.engineVersion,
      pricing, settings,
      lines: priced.lines, roomSummaries: priced.rooms, costing: priced.costing, totals,
      missing: priced.missing, warnings: priced.warnings,
      pinnedRates: pins, surveyHash: hash, updatedAt: now,
    };

    let saved: RevisionRow | undefined;
    await db.transaction(async (tx) => {
      if (existingDraft) {
        // An approval is given for one exact price: any change to the price drops it.
        const sameTotal = existingDraft.approvedAt !== null && Number(existingDraft.approvedTotal) === totals.total && existingDraft.surveyHash === hash;
        const [row] = await tx.update(quoteRevisions).set({
          ...base,
          ...(sameTotal ? {} : { approvedById: null, approvedByName: "", approvedAt: null, approvedContributionPct: null, approvedTotal: null }),
        }).where(eq(quoteRevisions.id, existingDraft.id)).returning();
        saved = row!;
      } else {
        const [row] = await tx.insert(quoteRevisions).values({
          ...base, jobId: id, revisionNo: (cur?.revisionNo ?? 0) + 1, status: "draft", createdBy: user.id,
          amendmentReason: cur ? "Revised quote" : "",
        }).returning();
        saved = row!;
      }
      if (["requested", "scheduled", "surveyed"].includes(job.status)) {
        await tx.update(jobs).set({ status: "quoted", updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
        await recordStatus(tx, id, "quoted", user, "Quote priced");
      } else {
        await tx.update(jobs).set({ updatedAt: now }).where(eq(jobs.id, id));
      }
      await writeAudit(tx, user, existingDraft ? "quote.repriced" : "quote.priced", "quote", saved.id, id, {
        revisionNo: saved.revisionNo, total: totals.total, missing: priced.missing.length,
      });
    });
    return { revision: revisionDto(saved!), jobStatus: ["requested", "scheduled", "surveyed"].includes(job.status) ? "quoted" : job.status };
  });

  app.post("/api/jobs/:id/quote/approve", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (!canApprove(user)) throw forbidden("Only a manager or an administrator can approve a low contribution");
    parse(approveSchema, req.body ?? {});
    const cur = currentRevision(await listRevisions(db, id));
    if (!cur || cur.status !== "draft") throw conflict("no_draft", "There is no draft quote to approve");
    const costing = cur.costing as Costing;
    if (costing.status !== "approval_required") throw conflict("approval_not_required", "This quote is not below the approval threshold");
    const totals = cur.totals as Totals;
    const now = deps.now();
    const [row] = await db.update(quoteRevisions).set({
      approvedById: user.id, approvedByName: user.name, approvedAt: now,
      approvedContributionPct: String(Number(costing.contributionPct.toFixed(2))), approvedTotal: String(totals.total), updatedAt: now,
    }).where(eq(quoteRevisions.id, cur.id)).returning();
    await writeAudit(db, user, "quote.approved", "quote", cur.id, id, { revisionNo: cur.revisionNo, total: totals.total, contributionPct: costing.contributionPct });
    void job;
    return { revision: revisionDto(row!) };
  });

  app.post("/api/jobs/:id/quote/send", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    const cur = currentRevision(await listRevisions(db, id));
    if (!cur || cur.status !== "draft") throw conflict("no_draft", "There is no draft quote to send");
    if (!job.surveyedAt) throw conflict("survey_not_validated", "The survey must be completed before the quote is sent");
    if (job.surveyDirty) throw conflict("survey_changed", "The survey changed after it was validated: validate it again");
    const rooms = await loadRooms(db, id);
    if (cur.surveyHash !== surveyHash(rooms, parsePricing(job.pricing))) {
      throw conflict("quote_outdated", "The survey or pricing changed since this quote was priced: price it again");
    }
    const missing = (cur.missing ?? []) as string[];
    if (missing.length) throw conflict("missing_rates", "Some lines have no rate and cannot be sent", { missing });
    const lines = (cur.lines ?? []) as Line[];
    if (!lines.length) throw conflict("empty_quote", "This quote has no lines");
    const costing = cur.costing as Costing;
    const totals = cur.totals as Totals;
    if (costing.status === "approval_required") {
      const approved = cur.approvedAt !== null && Number(cur.approvedTotal) === totals.total;
      if (!approved) {
        throw conflict("approval_required", "Contribution is below the approval threshold: a manager or administrator must approve this exact price", {
          contributionPct: costing.contributionPct, threshold: (cur.settings as { approval: number }).approval,
        });
      }
    }
    if (!job.clientEmail.trim()) throw conflict("client_email_missing", "The client e-mail address is missing");
    const subject = `SurveyPad quote ${job.number} — ${job.clientName}`;
    const body = [
      `Dear ${job.clientContact || job.clientName},`, "",
      `Please find below the summary of quote ${job.number} for ${job.siteName || job.siteAddress || job.clientName}.`,
      `Subtotal: £${totals.subtotal.toFixed(2)}`, `${totals.reverseCharge ? "VAT (reverse charge)" : `VAT (${totals.vatPct}%)`}: £${totals.vat.toFixed(2)}`,
      `Total: £${totals.total.toFixed(2)}`, "", "Kind regards,", user.name,
    ].join("\n");
    const delivery = await deps.mailer.send({ to: job.clientEmail, subject, body });

    const now = deps.now();
    const snapshot = {
      capturedAt: now, rooms, pricing: parsePricing(job.pricing),
      job: {
        number: job.number, clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail,
        siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode, region: job.region,
        secureSite: job.secureSite, accessNotes: job.accessNotes, notes: job.notes, surveyorId: job.surveyorId,
      },
    };
    await db.transaction(async (tx) => {
      await tx.update(quoteRevisions).set({ status: "superseded", updatedAt: now })
        .where(and(eq(quoteRevisions.jobId, id), eq(quoteRevisions.status, "sent"), ne(quoteRevisions.id, cur.id)));
      await tx.update(quoteRevisions).set({
        status: "sent", sentAt: now, sentByName: user.name, deliveredTo: job.clientEmail, delivery, surveySnapshot: snapshot, updatedAt: now,
      }).where(eq(quoteRevisions.id, cur.id));
      await tx.update(jobs).set({
        status: "sent", firstSentAt: job.firstSentAt ?? now, updatedAt: now, version: job.version + 1,
      }).where(eq(jobs.id, id));
      await tx.insert(outbox).values({
        jobId: id, revisionId: cur.id, toEmail: job.clientEmail, subject, body,
        status: delivery.provider === "dev-outbox" ? "recorded" : "sent", sentAt: now,
      });
      await recordStatus(tx, id, "sent", user, `Quote revision ${cur.revisionNo} sent to ${job.clientEmail}`);
      await writeAudit(tx, user, "quote.sent", "quote", cur.id, id, { revisionNo: cur.revisionNo, total: totals.total, to: job.clientEmail, delivery });
    });
    const [fresh] = await db.select().from(quoteRevisions).where(eq(quoteRevisions.id, cur.id));
    return { revision: revisionDto(fresh!), delivery };
  });

  app.post("/api/jobs/:id/quote/accept", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    const body = parse(acceptSchema, req.body ?? {});
    const cur = currentRevision(await listRevisions(db, id));
    if (!cur || cur.status !== "sent") throw conflict("no_sent_quote", "There is no sent quote waiting for acceptance");
    const now = deps.now();
    const by = body.acceptedBy || job.clientName;
    let row: RevisionRow | undefined;
    await db.transaction(async (tx) => {
      [row] = await tx.update(quoteRevisions).set({ status: "accepted", acceptedAt: now, acceptedByName: by, updatedAt: now })
        .where(eq(quoteRevisions.id, cur.id)).returning();
      await tx.update(jobs).set({ status: "accepted", acceptedAt: now, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
      await recordStatus(tx, id, "accepted", user, `Quote accepted by ${by}`);
      await writeAudit(tx, user, "quote.accepted", "quote", cur.id, id, { revisionNo: cur.revisionNo, acceptedBy: by });
    });
    return { revision: revisionDto(row!) };
  });

  app.post("/api/jobs/:id/quote/amend", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    const body = parse(amendSchema, req.body ?? {});
    const revs = await listRevisions(db, id);
    const cur = currentRevision(revs);
    if (!cur) throw conflict("no_quote", "There is no quote to amend");
    if (cur.status === "draft") throw conflict("draft_exists", "A draft revision is already in progress");
    if (cur.status === "accepted") throw conflict("quote_accepted", "An accepted quote cannot be amended");
    if (revs.length >= 10) throw conflict("max_revisions", "A quote cannot have more than 10 revisions");
    const active = await getActiveRateBook(db);
    const pins = { ...rateMap(active?.rates ?? []), ...pinsFromRevision(cur) };
    const now = deps.now();
    const [row] = await db.insert(quoteRevisions).values({
      jobId: id, revisionNo: cur.revisionNo + 1, status: "draft", createdBy: user.id,
      engineVersion: cur.engineVersion, pricing: cur.pricing, settings: cur.settings,
      lines: cur.lines, roomSummaries: cur.roomSummaries, costing: cur.costing, totals: cur.totals,
      missing: cur.missing, warnings: cur.warnings, pinnedRates: pins, surveyHash: cur.surveyHash,
      amendmentReason: body.reason, updatedAt: now,
    }).returning();
    await writeAudit(db, user, "quote.amended", "quote", row!.id, id, { revisionNo: row!.revisionNo, reason: body.reason });
    void job;
    return { revision: revisionDto(row!) };
  });

  app.delete("/api/jobs/:id/quote/revisions/current", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    const revs = await listRevisions(db, id);
    const cur = currentRevision(revs);
    if (!cur) throw notFound("No revision to delete");
    if (cur.status !== "draft") throw conflict("not_draft", "Only a revision that has not been sent can be deleted");
    const prev = revs.length > 1 ? revs[revs.length - 2]! : null;
    const now = deps.now();
    let status: typeof job.status = job.status;
    if (prev) {
      status = prev.status === "accepted" ? "accepted" : prev.status === "sent" ? "sent" : job.status;
    } else if (job.surveyedAt) {
      status = "surveyed";
    } else if (job.status === "quoted") {
      status = "requested";
    }
    await db.transaction(async (tx) => {
      await tx.delete(quoteRevisions).where(eq(quoteRevisions.id, cur.id));
      if (status !== job.status) {
        await tx.update(jobs).set({ status, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
        await recordStatus(tx, id, status, user, `Draft revision ${cur.revisionNo} discarded`);
      } else {
        await tx.update(jobs).set({ updatedAt: now }).where(eq(jobs.id, id));
      }
      await writeAudit(tx, user, "quote.draft_discarded", "quote", cur.id, id, { revisionNo: cur.revisionNo });
    });
    const [fresh] = await db.select().from(jobs).where(eq(jobs.id, id));
    return { ok: true, jobStatus: fresh?.status ?? status };
  });
}
