import { and, asc, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import {
  DEFAULT_SETTINGS, priceJob, priceListSchema, pricingSchema, settingsSchema, slaOf,
  type Category, type FixedPrices, type PriceList, type Priced, type Pricing, type Rate, type Room, type RoomTemplate, type Settings, type Sla,
} from "@surveypad/engine";
import { bankHolidays, files, library, quoteRevisions, rateBooks, rateItems, roomTemplates, rooms as roomsTable, settings as settingsTable } from "../db/schema.js";
import type { Db } from "../db/client.js";

export type Region = "england_wales" | "scotland" | "northern_ireland";

export type RevisionRow = typeof quoteRevisions.$inferSelect;
export type JobRow = typeof import("../db/schema.js").jobs.$inferSelect;

/** Settings are versioned rows; the current one is the latest that has taken effect. */
export async function getSettings(db: Db): Promise<Settings> {
  const [row] = await db.select().from(settingsTable).orderBy(desc(settingsTable.effectiveFrom), desc(settingsTable.createdAt)).limit(1);
  return row ? settingsSchema.parse(row.data) : DEFAULT_SETTINGS;
}

export async function getActiveRateBook(db: Db) {
  const [book] = await db.select().from(rateBooks).where(eq(rateBooks.status, "active")).limit(1);
  if (!book) return null;
  const items = await db.select().from(rateItems).where(eq(rateItems.rateBookId, book.id)).orderBy(asc(rateItems.task));
  return {
    book,
    rates: items.map((i): Rate => ({
      task: i.task, unit: i.unit, category: i.category as Category,
      cost: i.cost === null ? null : Number(i.cost), basis: i.basis === "sell" ? "sell" : "cost", group: i.groupName, note: i.note,
    })),
  };
}

export async function getRates(db: Db): Promise<Rate[]> {
  return (await getActiveRateBook(db))?.rates ?? [];
}

export async function getHolidaySets(db: Db, regions: Region[]): Promise<Map<Region, Set<string>>> {
  const out = new Map<Region, Set<string>>(regions.map((r) => [r, new Set<string>()]));
  const rows = await db.select().from(bankHolidays).where(inArray(bankHolidays.region, regions));
  for (const row of rows) out.get(row.region as Region)?.add(row.day);
  return out;
}

export async function getHolidays(db: Db, region: Region): Promise<Set<string>> {
  return (await getHolidaySets(db, [region])).get(region)!;
}

export function parsePricing(data: unknown): Pricing {
  return pricingSchema.parse(data ?? {});
}

export async function getTemplate(db: Db, id: string | null): Promise<RoomTemplate | null> {
  if (!id) return null;
  const [row] = await db.select().from(roomTemplates).where(eq(roomTemplates.id, id)).limit(1);
  if (!row) return null;
  return {
    id: row.id, name: row.name, client: row.client,
    room: row.room as FixedPrices, stairs: (row.stairs as FixedPrices | null) ?? null,
  };
}

/** A client price list, from the library document "pricelists". */
export async function getPriceList(db: Db, id: string | null): Promise<PriceList | null> {
  if (!id) return null;
  const [row] = await db.select({ data: library.data }).from(library).where(eq(library.kind, "pricelists")).limit(1);
  const found = (row?.data as { lists?: { id?: string }[] } | undefined)?.lists?.find((l) => l.id === id);
  return found ? priceListSchema.parse(found) : null;
}

/** The version travels with each room so a tablet can tell the server which copy it changed. */
export async function loadVersionedRooms(db: Db, jobId: string): Promise<(Room & { version: number })[]> {
  const rows = await db.select().from(roomsTable).where(eq(roomsTable.jobId, jobId)).orderBy(asc(roomsTable.position), asc(roomsTable.updatedAt));
  return rows.map((r) => ({ ...(r.data as Omit<Room, "id">), id: r.id, version: r.version }));
}

/** Rooms as they are priced and fingerprinted: without their version number. */
export async function loadRooms(db: Db, jobId: string): Promise<Room[]> {
  return (await loadVersionedRooms(db, jobId)).map(({ version: _v, ...room }) => room);
}

export async function listPhotos(db: Db, jobId: string) {
  return db.select({ id: files.id, roomId: files.roomId, kind: files.kind, caption: files.caption, meta: files.meta, createdByName: files.createdByName, createdAt: files.createdAt })
    .from(files).where(and(eq(files.jobId, jobId), isNull(files.removedAt))).orderBy(asc(files.createdAt));
}

export interface PricingContext {
  settings: Settings;
  rates: Rate[];
  pricing: Pricing;
  template: RoomTemplate | null;
  priceList?: PriceList | null;
  pinnedRates: Record<string, Rate>;
}

export async function loadPricingContext(db: Db, job: { pricing: unknown }, pinnedRates: Record<string, Rate> = {}): Promise<PricingContext> {
  const pricing = parsePricing(job.pricing);
  const [settings, rates, template, priceList] = await Promise.all([
    getSettings(db), getRates(db), getTemplate(db, pricing.templateId), getPriceList(db, pricing.priceListId),
  ]);
  return { settings, rates, pricing, template, priceList, pinnedRates };
}

export function priceRooms(rooms: Room[], ctx: PricingContext): Priced {
  return priceJob({
    rooms, pricing: ctx.pricing, rates: ctx.rates, settings: ctx.settings,
    template: ctx.template, priceList: ctx.priceList, pinnedRates: ctx.pinnedRates,
  });
}

export interface SlaJob {
  requestedAt: Date;
  surveyedAt: Date | null;
  firstSentAt: Date | null;
  status: string;
  jobState?: string;
}

export function jobSla(job: SlaJob, settings: Settings, hols: ReadonlySet<string>, now = new Date()): Sla {
  return slaOf(
    { requestedAt: job.requestedAt, surveyedAt: job.surveyedAt, firstSentAt: job.firstSentAt, closed: job.status === "closed" || job.status === "cancelled" || (job.jobState ?? "active") !== "active" },
    settings, hols, now,
  );
}

export async function listRevisions(db: Db, jobId: string): Promise<RevisionRow[]> {
  return db.select().from(quoteRevisions).where(eq(quoteRevisions.jobId, jobId)).orderBy(asc(quoteRevisions.revisionNo));
}

/** A send interrupted by a server crash frees the draft after this long. */
const SEND_LIMIT = 5 * 60_000;
export const isSending = (r: RevisionRow, now: Date) => r.sendingAt !== null && now.getTime() - r.sendingAt.getTime() < SEND_LIMIT;
export const notSending = (now: Date) => or(isNull(quoteRevisions.sendingAt), lt(quoteRevisions.sendingAt, new Date(now.getTime() - SEND_LIMIT)));

export function currentRevision(rows: RevisionRow[]): RevisionRow | null {
  return rows.length ? rows[rows.length - 1]! : null;
}

const nullableNumber = (v: string | null) => (v === null ? null : Number(v));

export function revisionDto(r: RevisionRow) {
  return {
    id: r.id,
    jobId: r.jobId,
    revisionNo: r.revisionNo,
    status: r.status,
    engineVersion: r.engineVersion,
    pricing: r.pricing,
    settings: r.settings,
    lines: r.lines,
    rooms: r.roomSummaries,
    costing: r.costing,
    totals: r.totals,
    missing: r.missing,
    warnings: r.warnings,
    pinnedRates: r.pinnedRates,
    surveySnapshot: r.surveySnapshot ?? null,
    approval: r.approvedAt
      ? { byId: r.approvedById, byName: r.approvedByName, at: r.approvedAt, contributionPct: nullableNumber(r.approvedContributionPct), total: nullableNumber(r.approvedTotal) }
      : null,
    amendmentReason: r.amendmentReason,
    sent: r.sentAt ? { at: r.sentAt, byName: r.sentByName, deliveredTo: r.deliveredTo, delivery: r.delivery } : null,
    sentAt: r.sentAt,
    accepted: r.acceptedAt
      ? { at: r.acceptedAt, byName: r.acceptedByName, ...((r.delivery as { acceptance?: { method?: string; poReceived?: boolean } } | null)?.acceptance ?? {}) }
      : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function getJobRow(db: Db, jobId: string) {
  const { jobs } = await import("../db/schema.js");
  const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return row ?? null;
}
