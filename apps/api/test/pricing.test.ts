import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import type { PriceList, RoomInput } from "@surveypad/engine";
import { buildApp } from "../src/app.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { files, jobs, library, outbox, roomTemplates, users } from "../src/db/schema.js";
import { seed } from "../src/db/seed.js";
import { devMailer, type Deps, type MailMessage } from "../src/lib/deps.js";
import { diskStorage } from "../src/lib/storage.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres:admin@127.0.0.1:5432/surveypad_test";
const PASSWORD = "test-password";
let db: Db, pool: pg.Pool, app: FastifyInstance, deps: Deps, filesDir: string;
let mails: MailMessage[] = [];
const token: Record<string, string> = {};

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, who = "surveyor", payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${token[who]}` } });
const room = (over: Partial<RoomInput> = {}): RoomInput => ({
  name: "Office", width: 4, length: 5, rate: 10, product: "Tile X", wastePct: 5, subfloorType: "concrete", subfloor: "sound", finish: "carpet_tile", ...over,
});

/** A surveyed job with one room, priced and ready to send. */
async function ready(pricing: object = { fitters: 1 }, over: Partial<RoomInput> = {}) {
  const job = (await call("POST", "/api/jobs", "surveyor", { clientName: "Client Ltd", clientEmail: "client@example.com", clientContact: "Pat Client", siteName: "Head Office" })).json();
  const url = `/api/jobs/${job.id}`, added = (await call("POST", `${url}/rooms`, "surveyor", { data: room(over) })).json();
  expect((await call("PATCH", url, "surveyor", { pricing })).statusCode).toBe(200);
  expect((await call("POST", `${url}/survey/complete`)).statusCode).toBe(200);
  const priced = await call("POST", `${url}/quote/price`);
  expect(priced.statusCode).toBe(200);
  return { id: job.id as string, url, roomId: added.room.id as string, rev: priced.json().revision };
}
const approve = (url: string) => call("POST", `${url}/quote/approve`, "admin");

beforeAll(async () => {
  filesDir = await mkdtemp(path.join(tmpdir(), "surveypad-pricing-"));
  ({ db, pool } = createDb(TEST_DB));
  await runMigrations(db);
  deps = { db, secret: "test-secret", mailer: devMailer, storage: diskStorage(filesDir), now: () => new Date() };
  app = buildApp({ deps });
  await app.ready();
});
beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE outbox, audit_log, job_status_history, quote_revisions, files, rooms, jobs, library, room_templates, rate_items, rate_books, products, settings, users, branches, bank_holidays RESTART IDENTITY CASCADE`);
  await seed(db, { password: PASSWORD });
  mails = [];
  deps.mailer = { ...devMailer, send: async (m) => { mails.push(m); return { provider: "dev-outbox", messageId: "1" }; } };
  for (const u of await db.select().from(users)) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: PASSWORD } });
    token[u.email.split("@")[0]!] = res.json().token;
  }
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await rm(filesDir, { recursive: true, force: true });
});

describe("a quote sent outside SurveyPad", () => {
  it("goes through the same checks and freezes the same copy as an e-mail", async () => {
    const { id, url } = await ready({ fitters: 1, marginOverride: { Labour: 0, Materials: 0, Consumables: 0 } });
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand" })).json().error.code).toBe("approval_required");
    expect((await approve(url)).statusCode).toBe(200);
    const future = new Date(Date.now() + 3600e3).toISOString(), past = new Date(Date.now() - 3600e3).toISOString();
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand", sentAt: future })).json().error.message).toBe("The sent time can't be in the future.");
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand", sentAt: past })).json().error.code).toBe("sent_before_survey");
    expect((await call("POST", `${url}/quote/send`, "surveyor2", { by: "hand" })).statusCode).toBe(404);

    const sent = await call("POST", `${url}/quote/send`, "surveyor", { by: "hand", sentAt: new Date().toISOString(), acumaticaQuote: "0000078161" });
    expect(sent.statusCode).toBe(200);
    expect(sent.json().revision).toMatchObject({ status: "sent", sent: { deliveredTo: "", delivery: { provider: "by-hand" } }, surveySnapshot: { job: { acumaticaQuote: "0000078161" } } });
    expect(sent.json().revision.surveySnapshot.rooms).toHaveLength(1);
    expect(mails).toHaveLength(0);
    expect(await db.select().from(outbox)).toHaveLength(0);
    const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect(job).toMatchObject({ status: "sent", acumaticaQuote: "0000078161" });

    const pdf = await call("GET", `${url}/quote/revisions/1/pdf`), again = await call("GET", `${url}/quote/revisions/1/pdf`);
    expect(pdf.headers["content-disposition"]).toContain("Crown FM Quotation 0000078161.pdf");
    expect(pdf.rawPayload.equals(again.rawPayload)).toBe(true);
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand" })).json().error.code).toBe("no_draft");
  });

  it("refuses a survey that isn't complete, or changed since the price", async () => {
    const { url, roomId } = await ready();
    const { rooms } = (await call("GET", url)).json();
    await call("PUT", `${url}/rooms/${roomId}`, "surveyor", { data: room({ length: 6 }), version: rooms[0].version });
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand" })).json().error.code).toBe("survey_changed");
    await call("POST", `${url}/survey/complete`);
    expect((await call("POST", `${url}/quote/send`, "surveyor", { by: "hand" })).json().error.code).toBe("quote_outdated");
  });
});

it("e-mails the quotation with its summary", async () => {
  const { url, rev } = await ready({ fitters: 1, showRoomPrices: true });
  await approve(url);
  expect((await call("POST", `${url}/quote/send`)).statusCode).toBe(200);
  expect(mails[0]!.subject).toMatch(/^Crown FM quotation J-\d+: Head Office$/);
  expect(mails[0]!.body).toContain("Dear Pat Client,");
  expect(mails[0]!.body).toContain(`- Office: Tile X, 20.0 m², £${rev.totals.subtotal.toFixed(2)}`);
});

describe("acceptance", () => {
  it("keeps who, how and whether a PO came, and only an administrator clears it", async () => {
    const { url } = await ready();
    await approve(url);
    expect((await call("POST", `${url}/quote/accept`, "surveyor", { acceptedBy: "Pat" })).json().error.code).toBe("no_sent_quote");
    await call("POST", `${url}/quote/send`, "surveyor", { by: "hand" });
    const accepted = await call("POST", `${url}/quote/accept`, "surveyor", { acceptedBy: "Pat Client", method: "portal", poReceived: true });
    expect(accepted.json().revision).toMatchObject({ status: "accepted", accepted: { byName: "Pat Client", method: "portal", poReceived: true }, sent: { delivery: { provider: "by-hand" } } });
    expect((await call("POST", `${url}/quote/accept/clear`)).statusCode).toBe(403);
    const cleared = await call("POST", `${url}/quote/accept/clear`, "admin");
    expect(cleared.json().revision).toMatchObject({ status: "sent", accepted: null });
    expect((await call("GET", url)).json()).toMatchObject({ status: "sent", acceptedAt: null });
    expect((await call("POST", `${url}/quote/accept/clear`, "admin")).statusCode).toBe(409);
  });
});

it("puts the survey, prices and photos back as they were sent when a revision is removed", async () => {
  const { id, url, roomId } = await ready();
  const photo = "00000000-0000-4000-8000-000000000001", later = "00000000-0000-4000-8000-000000000002";
  await db.insert(files).values({ id: photo, jobId: id, roomId, mime: "image/jpeg", size: 1, storageKey: "a" });
  await approve(url);
  await call("POST", `${url}/quote/send`, "surveyor", { by: "hand", acumaticaQuote: "A1" });
  expect((await call("POST", `${url}/quote/amend`, "surveyor", {})).statusCode).toBe(200);
  expect((await call("GET", url)).json().acumaticaQuote).toBe("");
  await call("DELETE", `${url}/rooms/${roomId}`);
  await call("POST", `${url}/rooms`, "surveyor", { data: room({ name: "Extra" }) });
  await call("PATCH", url, "surveyor", { pricing: { hotels: 400 } });
  await db.insert(files).values({ id: later, jobId: id, roomId: null, mime: "image/jpeg", size: 1, storageKey: "b" });
  expect((await call("DELETE", `${url}/quote/revisions/current`)).statusCode).toBe(200);

  const back = (await call("GET", url)).json();
  expect(back).toMatchObject({ status: "sent", acumaticaQuote: "A1", surveyDirty: false, pricing: { hotels: 0 } });
  expect(back.rooms.map((r: { id: string; name: string }) => [r.id, r.name])).toEqual([[roomId, "Office"]]);
  expect(back.photos.map((p: { id: string; roomId: string }) => [p.id, p.roomId])).toEqual([[photo, roomId]]);
});

describe("pricing methods", () => {
  it("prices a client price list and keeps the agreed items with the revision", async () => {
    const list = JSON.parse(await readFile(new URL("../../../packages/engine/test/fixtures/pricelist.json", import.meta.url), "utf8")) as PriceList;
    await db.insert(library).values({ kind: "pricelists", data: { lists: [list] } });
    const item = list.items.find((i) => i.code === "FL4")!;
    const { url, rev } = await ready({ basis: "pricelist", priceListId: list.id }, { priceItem: "FL4" });
    const agreed = rev.costing.agreed;
    expect(agreed.items[0]).toMatchObject({ code: "FL4", quantity: 20, amount: 20 * item.price });
    const total = [...agreed.items, ...agreed.extras].reduce((t: number, i: { amount: number }) => t + i.amount, 0);
    expect(total).toBeCloseTo(rev.totals.subtotal, 6);
    expect((await call("GET", `${url}/quote/revisions/1/pdf`)).rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("still prices a job from a template or a price list that is no longer offered", async () => {
    const prices = { Materials: 100, Labour: 50, Consumables: 10, Other: 0 };
    const list = JSON.parse(await readFile(new URL("../../../packages/engine/test/fixtures/pricelist.json", import.meta.url), "utf8")) as PriceList;
    await db.insert(library).values({ kind: "pricelists", data: { lists: [list] } });
    const [template] = await db.insert(roomTemplates).values({ name: "Cell", client: "Prison", room: prices, stairs: null }).returning();
    const fixed = await ready({ basis: "fixed", templateId: template!.id }), listed = await ready({ basis: "pricelist", priceListId: "pl1" }, { priceItem: "FL4" });
    await db.update(roomTemplates).set({ room: { ...prices, retired: true } });
    const [row] = await db.select().from(library), { lists } = row!.data as { lists: PriceList[] };
    await db.update(library).set({ data: { lists: lists.map((l) => ({ ...l, retired: true })) } });
    for (const { url, rev } of [fixed, listed]) {
      const again = (await call("POST", `${url}/quote/price`)).json().revision;
      expect(again.totals).toEqual(rev.totals);
      expect(again.warnings).toEqual(rev.warnings);
    }
    expect(fixed.rev.lines.some((l: { priceSource?: string }) => l.priceSource === "room")).toBe(true);
    expect(listed.rev.lines.some((l: { priceSource?: string }) => l.priceSource === "FL4")).toBe(true);
  });

  it("keeps a typed cost with its note, and refuses a negative one", async () => {
    const { url, rev } = await ready();
    const line = rev.lines.find((l: { source?: string }) => l.source === "product");
    const own = { rate: 12.5, note: "Supplier quote", by: "Sam", at: 1 };
    await call("PATCH", url, "surveyor", { pricing: { costOwn: { [line.key]: own } } });
    const again = (await call("POST", `${url}/quote/price`)).json().revision.lines.find((l: { key: string }) => l.key === line.key);
    expect(again).toMatchObject({ costRate: 12.5, own: { auto: 10, note: "Supplier quote", by: "Sam" } });
    expect((await call("PATCH", url, "surveyor", { pricing: { costOwn: { x: { ...own, rate: -1 } } } })).statusCode).toBe(422);
  });

  it("prints the internal pricing document for people who can see the job", async () => {
    const { url } = await ready();
    const pdf = await call("GET", `${url}/quote/pricing/pdf`);
    expect(pdf.headers["content-disposition"]).toMatch(/Crown FM Pricing J-\d+\.pdf/);
    expect((await call("GET", `${url}/quote/pricing/pdf`, "surveyor2")).statusCode).toBe(404);
  });
});
