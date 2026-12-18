import type { FastifyInstance } from "fastify";
import { and, eq, inArray, isNull, ne, notInArray } from "drizzle-orm";
import {
  ACUMATICA_FORMATS, acumatica, externalMissing, priceJob, roomMissing, settingsSchema, toCsv,
  type AcumaticaFormat, type Costing, type Line, type Priced, type Pricing, type Rate, type Room,
} from "@surveypad/engine";
import { files, jobs, outbox, quoteRevisions, rooms as roomsTable, users } from "../db/schema.js";
import { canApprove } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { acceptSchema, amendSchema, approveSchema, sendSchema, surveyHash } from "../lib/dto.js";
import { badRequest, conflict, forbidden, HttpError, notFound, parse } from "../lib/errors.js";
import {
  currentRevision, isSending, notSending, getActiveRateBook, getPriceList, getSettings, getTemplate, listPhotos, listRevisions, loadPricingContext, loadRooms, parsePricing, priceRooms, revisionDto,
  type JobRow, type RevisionRow,
} from "../lib/domain.js";
import { pricingPdf, stamp } from "../lib/pricing-pdf.js";
import { jobRef, quoteEmail, quoteFileName, quotePdf, type QuoteDocument } from "../lib/quote-pdf.js";
import { company } from "../lib/pdf.js";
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

type JobText = Pick<JobRow, "number" | "clientName" | "clientContact" | "siteName" | "siteAddress" | "sitePostcode"> & Partial<Pick<JobRow, "clientEmail" | "acumaticaQuote">>;
/** The survey and the job as they were when the quote left. The last fields came later: older quotes don't have them. */
interface Snapshot { rooms: Room[]; job: JobText & { surveyorName?: string }; pricing?: Pricing; photos?: { id: string; roomId: string | null; kind: string }[] }

function quoteDocument(rev: RevisionRow, job: JobText, rooms: Room[], preparedBy: string, date: Date, draft: boolean): QuoteDocument {
  const site = [job.siteAddress, job.sitePostcode].filter(Boolean).join(", ");
  return {
    number: job.number, revisionNo: rev.revisionNo, acumaticaQuote: job.acumaticaQuote ?? "", draft, date,
    client: job.clientName, contact: job.clientContact, email: job.clientEmail ?? "", preparedBy, rooms,
    project: job.siteName.trim() || site || job.clientName, site,
    lines: rev.lines as Line[], roomPrices: rev.roomSummaries as Priced["rooms"], agreed: (rev.costing as Costing).agreed,
    pricing: parsePricing(rev.pricing), totals: rev.totals as Totals,
  };
}

/** What was priced and stored on a revision, in the shape the engine's exports read. */
function pricedOf(rev: RevisionRow): Priced {
  return {
    ...(rev.totals as Totals), engineVersion: rev.engineVersion, lines: rev.lines as Line[], rooms: rev.roomSummaries as Priced["rooms"],
    costing: rev.costing as Costing, missing: rev.missing as string[], warnings: rev.warnings as string[],
  };
}

const sendInProgress = () => conflict("send_in_progress", "The quote is being sent: wait a moment");

/** A contribution below the threshold needs an approval given for this exact total. */
const isApproved = (rev: RevisionRow) => (rev.costing as Costing).status !== "approval_required"
  || (rev.approvedAt !== null && Number(rev.approvedTotal) === (rev.totals as Totals).total);
function assertApproved(rev: RevisionRow) {
  const costing = rev.costing as Costing;
  if (isApproved(rev)) return;
  throw conflict("approval_required", "Contribution is below the approval threshold: a manager or administrator must approve this exact price", {
    contributionPct: costing.contributionPct, threshold: (rev.settings as { approval: number }).approval,
  });
}

export function registerQuoteRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/jobs/:id/quote", auth, async (req) => {
    const { id } = req.params as { id: string };
    await jobForUser(deps, req.user!, id);
    const revs = await listRevisions(db, id);
    return { revisions: revs.map(revisionDto), current: currentRevision(revs) ? revisionDto(currentRevision(revs)!) : null };
  });

  const findRevision = async (jobId: string, no?: string): Promise<RevisionRow> => {
    const revs = await listRevisions(db, jobId);
    const rev = no === undefined ? currentRevision(revs) : revs.find((r) => r.revisionNo === Number(no));
    if (!rev) throw notFound("Revision not found");
    return rev;
  };

  const assertCurrent = (rev: RevisionRow, job: JobRow, rooms: Room[]) => {
    if (rev.surveyHash !== surveyHash(rooms, parsePricing(job.pricing))) {
      throw conflict("quote_outdated", "The survey or pricing changed since this quote was priced: price it again");
    }
  };

  const preparedBy = async (job: JobRow, fallback: string): Promise<string> => {
    if (!job.surveyorId) return fallback;
    const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, job.surveyorId)).limit(1);
    return row?.name ?? fallback;
  };

  /** What still stops a draft from leaving. The document says it is a draft until nothing does. */
  const isReady = (rev: RevisionRow, job: JobRow, rooms: Room[]) => {
    const pricing = parsePricing(job.pricing), complete = pricing.basis === "external" ? !externalMissing(pricing).length : rooms.length > 0 && rooms.every((r) => !roomMissing(r).length);
    return !!job.surveyedAt && !job.surveyDirty && complete && (rev.lines as Line[]).length > 0 && !(rev.missing as string[]).length && isApproved(rev);
  };

  /** The Pricing tab on paper. Before a quote is sent it shows the survey as it stands now. */
  app.get("/api/jobs/:id/quote/pricing/pdf", auth, async (req, reply) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id);
    const cur = currentRevision(await listRevisions(db, id)), sent = cur && cur.status !== "draft" ? cur : null, now = deps.now();
    const ctx = await loadPricingContext(db, job, (cur?.pinnedRates ?? {}) as Record<string, Rate>);
    const priced = sent ? pricedOf(sent) : priceRooms(await loadRooms(db, id), ctx), name = await preparedBy(job, user.name);
    if (!priced.lines.length) throw conflict("empty_quote", "This job has nothing priced yet");
    const about = [
      `Prepared ${stamp(now)} by ${name}`, "internal, not for the customer",
      sent?.sentAt && `sent ${stamp(sent.sentAt)}${job.acumaticaQuote ? `, Acumatica ${job.acumaticaQuote}` : ""}`, sent?.acceptedAt && `accepted ${stamp(sent.acceptedAt)}`,
    ].filter(Boolean).join(" · ");
    const pdf = await pricingPdf({
      reference: jobRef(job.number), client: job.clientName, place: [job.siteName, job.siteAddress, job.sitePostcode].filter(Boolean).join(", "), about, date: now,
      priced, pricing: sent ? parsePricing(sent.pricing) : ctx.pricing, settings: sent ? settingsSchema.parse(sent.settings) : ctx.settings,
      approved: !!cur && cur.approvedAt !== null && Number(cur.approvedTotal) === priced.total,
    });
    return reply.type("application/pdf").header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename="${company.name} Pricing ${jobRef(job.number)}${cur && cur.revisionNo > 1 ? `-R${cur.revisionNo}` : ""}.pdf"`).send(pdf);
  });

  /** A quote already sent always answers with the very file the client received. */
  app.get("/api/jobs/:id/quote/revisions/:no/pdf", auth, async (req, reply) => {
    const user = req.user!;
    const { id, no } = req.params as { id: string; no: string };
    const job = await jobForUser(deps, user, id);
    const rev = await findRevision(id, no);
    let pdf: Buffer;
    const snap = rev.surveySnapshot as Snapshot | null;
    if (rev.pdfKey) pdf = await deps.storage.get(rev.pdfKey);
    else if (rev.status === "draft") {
      const rooms = await loadRooms(db, id);
      assertCurrent(rev, job, rooms);
      pdf = await quotePdf(quoteDocument(rev, job, rooms, await preparedBy(job, user.name), deps.now(), !isReady(rev, job, rooms)));
    } else {
      // Sent before PDFs were kept: rebuilt from the copy of the survey frozen with the revision.
      pdf = await quotePdf(quoteDocument(rev, snap!.job, snap!.rooms, snap!.job.surveyorName ?? rev.sentByName, rev.sentAt ?? rev.updatedAt, false));
    }
    return reply.type("application/pdf").header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename="${quoteFileName(job.number, rev.revisionNo, (snap?.job ?? job).acumaticaQuote)}"`).send(pdf);
  });

  app.get("/api/jobs/:id/exports/acumatica", auth, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { format = "", revision } = req.query as { format?: string; revision?: string };
    const job = await jobForUser(deps, req.user!, id);
    if (!Object.hasOwn(ACUMATICA_FORMATS, format)) throw badRequest("unknown_format", `Format must be one of ${Object.keys(ACUMATICA_FORMATS).join(", ")}`);
    const rev = await findRevision(id, revision);
    if (rev.status === "draft") {
      assertCurrent(rev, job, await loadRooms(db, id));
      assertApproved(rev);
    }
    if ((rev.missing as string[]).length) throw conflict("missing_rates", "Some lines have no rate and cannot be exported", { missing: rev.missing });
    // The byte order mark makes Excel read the file as UTF-8.
    return reply.type("text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="Acumatica-${job.number}-R${rev.revisionNo}-${format}.csv"`)
      .send(`\uFEFF${toCsv(acumatica(pricedOf(rev), format as AcumaticaFormat))}`);
  });

  app.post("/api/jobs/:id/quote/price", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (["accepted", "closed", "cancelled"].includes(job.status)) throw conflict("job_locked", "This job is locked");

    const rooms = await loadRooms(db, id);
    const revs = await listRevisions(db, id);
    const cur = currentRevision(revs);
    const pricing = parsePricing(job.pricing);
    const [settings, active, template, priceList] = await Promise.all([
      getSettings(db), getActiveRateBook(db), getTemplate(db, pricing.templateId), getPriceList(db, pricing.priceListId),
    ]);
    if (!active) throw conflict("no_rate_book", "No rate book is active: import and activate one first");

    const activeMap = rateMap(active.rates);
    const existingDraft = cur && cur.status === "draft" ? cur : null;
    if (!existingDraft && revs.length >= 10) throw conflict("max_revisions", "A quote cannot have more than 10 revisions");

    const pins: Record<string, Rate> = existingDraft
      ? ((existingDraft.pinnedRates ?? {}) as Record<string, Rate>)
      : { ...activeMap, ...(cur ? pinsFromRevision(cur) : {}) };

    const priced = priceJob({ rooms, pricing, rates: active.rates, settings, template, priceList, pinnedRates: pins });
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
        }).where(and(eq(quoteRevisions.id, existingDraft.id), eq(quoteRevisions.status, "draft"), notSending(now))).returning();
        if (!row) throw sendInProgress();
        saved = row;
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
    }).where(and(eq(quoteRevisions.id, cur.id), eq(quoteRevisions.status, "draft"), eq(quoteRevisions.updatedAt, cur.updatedAt), notSending(now))).returning();
    if (!row) throw conflict("quote_changed", "The quote changed in the meantime: check the new price");
    await writeAudit(db, user, "quote.approved", "quote", cur.id, id, { revisionNo: cur.revisionNo, total: totals.total, contributionPct: costing.contributionPct });
    void job;
    return { revision: revisionDto(row!) };
  });

  /** Sent by e-mail from here, or recorded as sent by hand: the same checks, the same PDF and the same frozen copy. */
  app.post("/api/jobs/:id/quote/send", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const row = await jobForUser(deps, user, id, "edit");
    const body = parse(sendSchema, req.body ?? {}), hand = body.by === "hand";
    const job = { ...row, acumaticaQuote: body.acumaticaQuote ?? row.acumaticaQuote };
    const cur = currentRevision(await listRevisions(db, id));
    if (!cur || cur.status !== "draft") throw conflict("no_draft", "There is no draft quote to send");
    if (!job.surveyedAt) throw conflict("survey_not_validated", "The survey must be completed before the quote is sent");
    if (job.surveyDirty) throw conflict("survey_changed", "The survey changed after it was validated: validate it again");
    const rooms = await loadRooms(db, id);
    assertCurrent(cur, job, rooms);
    const missing = (cur.missing ?? []) as string[];
    if (missing.length) throw conflict("missing_rates", "Some lines have no rate and cannot be sent", { missing });
    const lines = (cur.lines ?? []) as Line[];
    if (!lines.length) throw conflict("empty_quote", "This quote has no lines");
    const totals = cur.totals as Totals;
    assertApproved(cur);
    if (!hand && !job.clientEmail.trim()) throw conflict("client_email_missing", "The client e-mail address is missing");
    const now = deps.now(), sentAt = hand && body.sentAt ? new Date(body.sentAt) : now, fileName = quoteFileName(job.number, cur.revisionNo, job.acumaticaQuote);
    if (sentAt.getTime() > now.getTime() + 60_000) throw badRequest("sent_in_future", "The sent time can't be in the future.");
    // The time is typed to the minute.
    if (sentAt.getTime() < Math.floor(job.surveyedAt.getTime() / 60_000) * 60_000) {
      throw badRequest("sent_before_survey", `The quote can't be sent before the survey was completed (${stamp(job.surveyedAt)}).`);
    }
    const surveyorName = await preparedBy(job, user.name), document = quoteDocument(cur, job, rooms, surveyorName, sentAt, false);
    const mail = quoteEmail(document), to = hand ? "" : job.clientEmail;
    const pdf = await quotePdf(document);
    const pdfKey = await deps.storage.put("quotes", "pdf", pdf);
    // Taken only if the draft is still the one checked above: one e-mail leaves, for this price.
    const claimed = await db.update(quoteRevisions).set({ sendingAt: now })
      .where(and(eq(quoteRevisions.id, cur.id), eq(quoteRevisions.status, "draft"), eq(quoteRevisions.updatedAt, cur.updatedAt), notSending(now)))
      .returning({ id: quoteRevisions.id });
    if (!claimed.length) {
      await deps.storage.drop(pdfKey);
      throw sendInProgress();
    }
    let delivery: Awaited<ReturnType<typeof deps.mailer.send>> | { provider: "by-hand"; recordedAt: string };
    try {
      delivery = hand
        ? { provider: "by-hand", recordedAt: now.toISOString() }
        : await deps.mailer.send({ to, ...mail, replyTo: user.email, attachments: [{ filename: fileName, content: pdf }] });
    } catch (err) {
      req.log.error({ err }, "the quote e-mail was refused");
      await db.update(quoteRevisions).set({ sendingAt: null }).where(eq(quoteRevisions.id, cur.id));
      await deps.storage.drop(pdfKey);
      throw new HttpError(502, "mail_failed", "The mail server did not accept the message: the quote is not marked as sent");
    }

    const snapshot = {
      capturedAt: now, rooms, photos: await listPhotos(db, id), pricing: parsePricing(job.pricing),
      job: {
        number: job.number, clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail,
        siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode, region: job.region,
        secureSite: job.secureSite, accessNotes: job.accessNotes, notes: job.notes, surveyorId: job.surveyorId, surveyorName, acumaticaQuote: job.acumaticaQuote,
      },
    };
    await db.transaction(async (tx) => {
      await tx.update(quoteRevisions).set({ status: "superseded", updatedAt: now })
        .where(and(eq(quoteRevisions.jobId, id), eq(quoteRevisions.status, "sent"), ne(quoteRevisions.id, cur.id)));
      await tx.update(quoteRevisions).set({
        status: "sent", sendingAt: null, sentAt, sentByName: user.name, deliveredTo: to, delivery, pdfKey, surveySnapshot: snapshot, updatedAt: now,
      }).where(eq(quoteRevisions.id, cur.id));
      await tx.update(jobs).set({
        status: "sent", firstSentAt: job.firstSentAt ?? sentAt, acumaticaQuote: job.acumaticaQuote, updatedAt: now, version: job.version + 1,
      }).where(eq(jobs.id, id));
      if (!hand) await tx.insert(outbox).values({
        jobId: id, revisionId: cur.id, toEmail: to, ...mail,
        status: delivery.provider === "dev-outbox" ? "recorded" : "sent", sentAt: now,
      });
      await recordStatus(tx, id, "sent", user, hand ? `Quote revision ${cur.revisionNo} marked as sent outside SurveyPad` : `Quote revision ${cur.revisionNo} sent to ${to}`);
      await writeAudit(tx, user, "quote.sent", "quote", cur.id, id, { revisionNo: cur.revisionNo, total: totals.total, to, delivery, sentAt });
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
      [row] = await tx.update(quoteRevisions).set({
        status: "accepted", acceptedAt: now, acceptedByName: by, updatedAt: now,
        delivery: { ...(cur.delivery as object | null), acceptance: { method: body.method, poReceived: body.poReceived, recordedBy: user.name } },
      }).where(and(eq(quoteRevisions.id, cur.id), eq(quoteRevisions.status, "sent"))).returning();
      if (!row) throw conflict("no_sent_quote", "There is no sent quote waiting for acceptance");
      await tx.update(jobs).set({ status: "accepted", acceptedAt: now, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
      await recordStatus(tx, id, "accepted", user, `Quote accepted by ${by}`);
      await writeAudit(tx, user, "quote.accepted", "quote", cur.id, id, { revisionNo: cur.revisionNo, acceptedBy: by, method: body.method, poReceived: body.poReceived });
    });
    return { revision: revisionDto(row!) };
  });

  /** An acceptance recorded by mistake: the quote is waiting for an answer again. */
  app.post("/api/jobs/:id/quote/accept/clear", auth, async (req) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const job = await jobForUser(deps, user, id, "edit");
    if (user.role !== "admin") throw forbidden("Only an administrator can clear an acceptance");
    const cur = currentRevision(await listRevisions(db, id));
    if (!cur || cur.status !== "accepted" || job.status !== "accepted") throw conflict("not_accepted", "There is no acceptance to clear");
    const now = deps.now(), { acceptance: _a, ...delivery } = (cur.delivery ?? {}) as Record<string, unknown>;
    let row: RevisionRow | undefined;
    await db.transaction(async (tx) => {
      [row] = await tx.update(quoteRevisions).set({ status: "sent", acceptedAt: null, acceptedByName: "", delivery, updatedAt: now })
        .where(eq(quoteRevisions.id, cur.id)).returning();
      await tx.update(jobs).set({ status: "sent", acceptedAt: null, updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
      await recordStatus(tx, id, "sent", user, "Acceptance cleared");
      await writeAudit(tx, user, "quote.acceptance_cleared", "quote", cur.id, id, { revisionNo: cur.revisionNo, acceptedBy: cur.acceptedByName });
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
    // The new revision gets its own Acumatica number when it is sent; the earlier one keeps its copy.
    if (job.acumaticaQuote) await db.update(jobs).set({ acumaticaQuote: "", updatedAt: now, version: job.version + 1 }).where(eq(jobs.id, id));
    await writeAudit(db, user, "quote.amended", "quote", row!.id, id, { revisionNo: row!.revisionNo, reason: body.reason });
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
    if (isSending(cur, deps.now())) throw sendInProgress();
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
      const gone = await tx.delete(quoteRevisions)
        .where(and(eq(quoteRevisions.id, cur.id), eq(quoteRevisions.status, "draft"), notSending(now))).returning({ id: quoteRevisions.id });
      if (!gone.length) throw sendInProgress();
      const snap = prev?.surveySnapshot as Snapshot | null | undefined;
      if (snap) {
        // Back to the quote the customer has: its survey, its pricing and its photos.
        const kept = snap.rooms.map((r) => r.id), shown = (snap.photos ?? []).filter((p) => p.kind === "photo");
        await tx.delete(roomsTable).where(and(eq(roomsTable.jobId, id), kept.length ? notInArray(roomsTable.id, kept) : undefined));
        const current = new Map((await tx.select().from(roomsTable).where(eq(roomsTable.jobId, id))).map((r) => [r.id, r]));
        for (const [position, room] of snap.rooms.entries()) {
          const old = current.get(room.id);
          if (old) await tx.update(roomsTable).set({ data: room, position, version: old.version + 1, updatedBy: user.id, updatedAt: now }).where(eq(roomsTable.id, room.id));
          else await tx.insert(roomsTable).values({ id: room.id, jobId: id, position, data: room, updatedBy: user.id });
        }
        await tx.update(files).set({ removedAt: now }).where(and(
          eq(files.jobId, id), eq(files.kind, "photo"), isNull(files.removedAt), shown.length ? notInArray(files.id, shown.map((p) => p.id)) : undefined,
        ));
        for (const roomId of new Set(shown.map((p) => p.roomId))) {
          await tx.update(files).set({ roomId, removedAt: null })
            .where(and(eq(files.jobId, id), inArray(files.id, shown.filter((p) => p.roomId === roomId).map((p) => p.id))));
        }
        await tx.update(jobs).set({
          status, pricing: snap.pricing ?? job.pricing, acumaticaQuote: snap.job.acumaticaQuote ?? job.acumaticaQuote, surveyDirty: false, updatedAt: now, version: job.version + 1,
        }).where(eq(jobs.id, id));
        if (status !== job.status) await recordStatus(tx, id, status, user, `Draft revision ${cur.revisionNo} discarded`);
      } else if (status !== job.status) {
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
