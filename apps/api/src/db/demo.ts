import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray, max, sql } from "drizzle-orm";
import {
  DEFAULT_SETTINGS, FINISH, newRoom, pricingSchema, subWorkingDays, suggestWaste,
  type Finish, type FixedPrices, type Rate, type Room, type RoomInput,
} from "@surveypad/engine";
import { createDb, databaseUrl, type Db } from "./client.js";
import { runMigrations } from "./migrate.js";
import { seedBankHolidays } from "./seed.js";
import { seedRatesLibrary } from "./demo-rates.js";
import { seedRamsLibrary } from "./demo-rams.js";
import { seedSamplePhotos } from "./demo-photos.js";
import {
  branches, jobs, jobStatusHistory, products, quoteRevisions, rateBooks, rateItems, rooms as roomsTable, roomTemplates, settings, users,
} from "./schema.js";
import { getHolidays, getRates, getSettings, priceRooms } from "../lib/domain.js";
import { surveyHash } from "../lib/dto.js";
import { hashPassword, verifyPassword } from "../lib/password.js";

/*
 * The data of the "SurveyPad demo" page: accounts, branches, task rates, product prices, the fixed price room and the
 * seven sample jobs. Every price is made up. Dates are counted back from the moment it runs, as the demo does.
 */

interface DemoFile {
  rates: Rate[];
  products: { source: string; name: string; finish: string; cost: number; supplier: string; maker: string; unit: string }[];
  template: { name: string; client: string; room: FixedPrices };
}
const demo = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "demo.json"), "utf8")) as DemoFile;

const BRANCHES = ["Cardiff", "Cheshire", "London", "Northeast", "Scotland", "Facilities", "Resin", "Direct"];
const ACCOUNTS = [
  { email: "admin@surveypad.local", name: "Admin", role: "admin", password: "demo-admin" },
  { email: "dan.morris@surveypad.local", name: "Dan Morris", role: "surveyor", password: "demo-surveyor" },
  { email: "kerry.walsh@surveypad.local", name: "Kerry Walsh", role: "surveyor", password: "demo-surveyor" },
  { email: "lee.grant@surveypad.local", name: "Lee Grant", role: "surveyor", password: "demo-surveyor" },
] as const;
const RATES_FILE = "surveypad-rates-template.xlsx", PLACEHOLDER_BOOK = "Demo rate book";

/** The retail products the sample rooms were priced with. They are not in the current price lists. */
const PRODUCT: Partial<Record<Finish, [string, number]>> = {
  carpet_tile: ["Heckmondwike Broadrib carpet tile 50x50cm", 15.16],
  safety_vinyl: ["Polyflor Polysafe Standard PUR 2mm", 13.91],
  lvt: ["Polyflor Expona Commercial Wood PUR 2.5mm", 20.82],
  matting: ["Heckmondwike Diamond entrance tile 50x50cm", 31.82],
};

function room(name: string, width: number, length: number, finish: Finish, over: Partial<RoomInput> & Pick<RoomInput, "subfloorType" | "asbestos" | "existing">, doors = 1): Room {
  const [product, rate] = PRODUCT[finish]!;
  const openings = Array.from({ length: doors }, () => ({ id: randomUUID(), wall: 0, width: 0.9, threshold: true, trim: false, clip: false }));
  return { ...newRoom({ name, width, length, finish, product, rate, wastePct: FINISH[finish].waste, cove: !!FINISH[finish].coved, openings, ...over }), id: randomUUID() };
}

/** Until a quote is sent the demo works the waste out from the room and the size the product is sold in. */
const withWaste = (r: Room): Room => ({ ...r, wastePct: suggestWaste(r)?.pct ?? r.wastePct });

/* The page leaves the existing floor, the subfloor and the asbestos check blank: here the surveys are complete. */
const school = () => [
  room("Classroom 1", 10.4, 6.8, "carpet_tile", {
    existing: "carpet", subfloorType: "timber", asbestos: "clear",
    obstacles: { radiator: 3 }, moisture: 62, subfloor: "ply", ply: true, uplift: true,
    notes: "Old suspended timber floor, boards cupped by window. Overlay with 6mm ply.",
  }),
  room("Classroom 2", 12, 6.8, "carpet_tile", { existing: "carpet", subfloorType: "concrete", asbestos: "clear", moisture: 58, subfloor: "sound", uplift: true }),
  room("Corridor", 22.4, 2.4, "safety_vinyl", {
    existing: "vinyl", subfloorType: "concrete", asbestos: "clear",
    obstacles: { ramp: 1 }, moisture: 66, subfloor: "latex", latex: true, uplift: true, notes: "Cove 100mm both sides to match existing.",
  }, 0),
  room("Office", 8, 5.2, "lvt", { existing: "none", subfloorType: "concrete", asbestos: "clear", obstacles: { furniture: 1 }, moisture: 60, subfloor: "latex", latex: true }),
  room("Pupil WC", 5.6, 5.2, "safety_vinyl", {
    existing: "vinyl", subfloorType: "quarry", asbestos: "clear",
    obstacles: { wc: 2 }, moisture: 82, subfloor: "screed", latex: true, dpm: true, uplift: true,
    notes: "Screed blown around old WC pan. High moisture reading, DPM required.",
  }),
  room("Reception", 6.4, 5.2, "lvt", { existing: "none", subfloorType: "concrete", asbestos: "clear", subfloor: "sound", moisture: 59 }),
  room("Entrance lobby", 2.4, 5.2, "matting", { existing: "none", subfloorType: "concrete", asbestos: "clear", subfloor: "sound", moisture: 61 }, 2),
];
const gym = () => [room("Bay A", 8, 7, "safety_vinyl", { existing: "none", subfloorType: "concrete", asbestos: "post2000", moisture: 55, subfloor: "sound" })];
const townHall = () => [
  room("Open plan office", 14, 9, "carpet_tile", { existing: "carpet", subfloorType: "concrete", asbestos: "clear", moisture: 55, subfloor: "sound", uplift: true }, 2),
  room("Meeting room", 6, 5, "carpet_tile", { existing: "carpet", subfloorType: "concrete", asbestos: "clear", moisture: 57, subfloor: "latex", latex: true, uplift: true }),
];

interface DemoJob {
  number: number; clientName: string; siteName: string; framework: string; surveyor: string; requested: Date;
  surveyed?: Date; sent?: Date; accepted?: Date; acceptedBy?: string; clientContact?: string; acumaticaQuote?: string; rooms?: Room[];
}

function sampleJobs(now: Date, hols: ReadonlySet<string>): DemoJob[] {
  const ago = (days: number, hours = 0) => new Date(subWorkingDays(now, days, hols).getTime() - hours * 3600e3);
  return [
    { number: 24098, clientName: "Borough council", siteName: "Town hall offices, level 2", framework: "CCS", surveyor: "Lee Grant",
      requested: ago(12), surveyed: ago(7), sent: ago(5), accepted: ago(2), clientContact: "Facilities manager", acumaticaQuote: "0000078102", rooms: townHall() },
    { number: 24101, clientName: "Further education college", siteName: "Library first floor", framework: "Direct (no framework)", surveyor: "Kerry Walsh",
      requested: ago(8), surveyed: ago(6), sent: ago(6, -5), accepted: ago(4), acceptedBy: "J. Patel" },
    { number: 24109, clientName: "NHS Trust estates", siteName: "Ward 4 bays, district general hospital", framework: "NHS SBS", surveyor: "Kerry Walsh", requested: ago(5, 2) },
    { number: 24112, clientName: "Housing association", siteName: "Void flat, 12 Rose Court", framework: "Procurement for Housing", surveyor: "Lee Grant",
      requested: ago(4), surveyed: ago(0, 30) },
    { number: 24114, clientName: "Custodial site", siteName: "Gym and changing rooms", framework: "CCS", surveyor: "Lee Grant",
      requested: ago(3), surveyed: ago(0, 19), rooms: gym().map(withWaste) },
    { number: 24117, clientName: "St Mary's CE Primary School", siteName: "KS2 wing refurbishment, Warrington", framework: "ESPO", surveyor: "Lee Grant",
      requested: ago(2, 3), rooms: school().map(withWaste) },
    { number: 24120, clientName: "Care home group", siteName: "Lounge and dining room", framework: "Direct (no framework)", surveyor: "Kerry Walsh", requested: ago(0, 20) },
  ];
}

/** Can run again on a database in use: it adds what is missing and leaves everything else as it is. */
export async function seedDemo(db: Db, { now = new Date(), log = (_m: string) => {}, oldPassword = process.env.SEED_PASSWORD ?? "surveypad-demo" } = {}) {
  await seedBankHolidays(db, log);
  await db.insert(branches).values(BRANCHES.map((name) => ({ name }))).onConflictDoNothing();

  for (const { password, ...account } of ACCOUNTS) {
    const passwordHash = await hashPassword(password);
    const [added] = await db.insert(users).values({ ...account, passwordHash }).onConflictDoNothing().returning({ id: users.id });
    // The placeholder administrator of earlier installs becomes the demo's, unless someone changed its password.
    const [placeholder] = added ? [] : await db.select().from(users).where(and(eq(users.email, account.email), eq(users.name, "Ava Admin")));
    const renamed = !!placeholder && await verifyPassword(oldPassword, placeholder.passwordHash);
    if (renamed) await db.update(users).set({ name: account.name, passwordHash }).where(eq(users.id, placeholder.id));
    if (added || renamed) log(`account: ${account.email} (password: ${password})`);
  }
  if (!(await db.select({ id: settings.id }).from(settings).limit(1)).length) await db.insert(settings).values({ data: DEFAULT_SETTINGS });

  await db.transaction(async (tx) => {
    const books = await tx.select().from(rateBooks);
    if (books.some((b) => b.name === RATES_FILE)) return;
    const active = books.find((b) => b.status === "active");
    // Rates someone chose stay in force: the demo's then wait as a draft.
    const use = !active || active.name === PLACEHOLDER_BOOK;
    if (active && use) await tx.update(rateBooks).set({ status: "archived" }).where(eq(rateBooks.id, active.id));
    const [book] = await tx.insert(rateBooks).values({
      name: RATES_FILE, version: Math.max(0, ...books.map((b) => b.version)) + 1, source: "SurveyPad demo: every rate is made up",
      status: use ? "active" : "draft", activatedAt: use ? now : null,
    }).returning();
    await tx.insert(rateItems).values(demo.rates.map(({ group, cost, ...r }) => ({ ...r, rateBookId: book!.id, groupName: group, cost: cost === null ? null : String(cost) })));
    log(`rates: ${demo.rates.length} tasks (${use ? "active" : "draft: another rate book is in use"})`);
  });

  const added = await db.insert(products).values(demo.products.map((p) => ({ ...p, cost: String(p.cost) }))).onConflictDoNothing().returning({ id: products.id });
  log(`products: ${added.length} added`);

  if (!(await db.select({ id: roomTemplates.id }).from(roomTemplates).where(eq(roomTemplates.name, demo.template.name)).limit(1)).length)
    await db.insert(roomTemplates).values({ ...demo.template, stairs: null });
  await seedRatesLibrary(db, log);
  await seedRamsLibrary(db, log);

  await addSamples(db, now, log);
}

/** Puts the sample jobs back as they were on the first day. Jobs of your own are not touched. */
export async function refreshSamples(db: Db, now = new Date()) {
  await db.delete(jobs).where(eq(jobs.sample, true));
  await addSamples(db, now, () => {});
}

async function addSamples(db: Db, now: Date, log: (m: string) => void) {
  const people = new Map((await db.select().from(users)).map((u) => [u.email, u]));
  const admin = people.get("admin@surveypad.local"), byName = (name: string) => people.get(ACCOUNTS.find((a) => a.name === name)!.email);

  const list = sampleJobs(now, await getHolidays(db, "england_wales"));
  const there = new Set((await db.select({ n: jobs.number }).from(jobs).where(inArray(jobs.number, list.map((j) => j.number)))).map((j) => j.n));
  const ctx = { settings: await getSettings(db), rates: await getRates(db), pricing: pricingSchema.parse({}), template: null, pinnedRates: {} };
  for (const j of list) if (!there.has(j.number)) await addJob(db, j, byName(j.surveyor) ?? null, admin ?? null, ctx);
  log(`jobs: ${list.length - there.size} added`);

  // New jobs are numbered after every job already there.
  const [last] = await db.select({ n: max(jobs.number) }).from(jobs);
  await db.execute(sql`select setval('job_number_seq', greatest(${last?.n ?? 1000}::bigint, (select last_value from job_number_seq)))`);
}

type Person = typeof users.$inferSelect;

async function addJob(db: Db, j: DemoJob, surveyor: Person | null, admin: Person | null, ctx: Parameters<typeof priceRooms>[1]) {
  const id = randomUUID(), rooms = j.rooms ?? [], job = {
    clientName: j.clientName, clientContact: j.clientContact ?? "", siteName: j.siteName, framework: j.framework, acumaticaQuote: j.acumaticaQuote ?? "",
  };
  const steps = [
    { status: "requested" as const, at: j.requested, by: admin, note: "Request logged" },
    { status: "surveyed" as const, at: j.surveyed, by: surveyor, note: "Survey completed" },
    { status: "sent" as const, at: j.sent, by: surveyor, note: "Quote sent" },
    { status: "accepted" as const, at: j.accepted, by: surveyor, note: `Quote accepted${j.acceptedBy ? ` by ${j.acceptedBy}` : ""}` },
  ].flatMap((s) => (s.at ? [{ ...s, at: s.at }] : []));
  const latest = steps.at(-1)!;
  await db.transaction(async (tx) => {
    await tx.insert(jobs).values({
      ...job, id, number: j.number, sample: true, surveyorId: surveyor?.id ?? null, status: latest.status, requestedAt: j.requested, surveyedAt: j.surveyed,
      firstSentAt: j.sent, acceptedAt: j.accepted, createdBy: admin?.id ?? null, createdAt: j.requested, updatedAt: latest.at,
    });
    await tx.insert(jobStatusHistory).values(steps.map((s) => ({ jobId: id, status: s.status, at: s.at, byId: s.by?.id ?? null, byName: s.by?.name ?? "", note: s.note })));
    if (rooms.length) await tx.insert(roomsTable).values(rooms.map((data, position) => ({ id: data.id, jobId: id, position, data, updatedBy: surveyor?.id ?? null, updatedAt: latest.at })));
    await seedSamplePhotos(tx, id, j.number, rooms, j.surveyed ?? j.requested);
    if (!j.sent || !rooms.length) return;
    const p = priceRooms(rooms, ctx);
    await tx.insert(quoteRevisions).values({
      jobId: id, revisionNo: 1, status: j.accepted ? "accepted" : "sent", engineVersion: p.engineVersion, pricing: ctx.pricing, settings: ctx.settings,
      lines: p.lines, roomSummaries: p.rooms, costing: p.costing, missing: p.missing, warnings: p.warnings,
      totals: { subtotal: p.subtotal, vat: p.vat, vatPct: p.vatPct, reverseCharge: p.reverseCharge, total: p.total, area: p.area },
      pinnedRates: Object.fromEntries(ctx.rates.map((r) => [r.task, r])), surveyHash: surveyHash(rooms, ctx.pricing),
      surveySnapshot: { capturedAt: j.sent, rooms, photos: [], pricing: ctx.pricing, job: { ...job, number: j.number, siteAddress: "", sitePostcode: "" } },
      sentAt: j.sent, sentByName: surveyor?.name ?? "", acceptedAt: j.accepted, acceptedByName: j.acceptedBy ?? j.clientContact ?? "",
      createdBy: surveyor?.id ?? null, createdAt: j.sent, updatedAt: latest.at,
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { db, pool } = createDb(databaseUrl());
  await runMigrations(db);
  await seedDemo(db, { log: console.log });
  await pool.end();
}
