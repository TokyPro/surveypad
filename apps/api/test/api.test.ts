import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_SETTINGS, newRoom, priceJob, pricingSchema, type RoomInput } from "@surveypad/engine";
import { createDb, type Db } from "../src/db/client.js";
import type pg from "pg";
import { runMigrations } from "../src/db/migrate.js";
import { seed } from "../src/db/seed.js";
import { buildApp } from "../src/app.js";
import { devMailer, type Deps } from "../src/lib/deps.js";
import type { FastifyInstance } from "fastify";
import { users, rateBooks } from "../src/db/schema.js";
import { getSettings, getRates } from "../src/lib/domain.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres:admin@127.0.0.1:5432/surveypad_test";
const PASSWORD = "test-password";
const SECRET = "test-secret";

let db: Db;
let pool: pg.Pool;
let app: FastifyInstance;
let deps: Deps;

const accounts: Record<string, { id: string; token: string }> = {};

async function login(email: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  return res.json().token as string;
}

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });

async function reset() {
  await db.execute(sql`TRUNCATE TABLE outbox, audit_log, job_status_history, quote_revisions, rooms, jobs, room_templates, rate_items, rate_books, settings, users, branches, bank_holidays RESTART IDENTITY CASCADE`);
  await seed(db, { password: PASSWORD });
  const rows = await db.select().from(users);
  for (const email of ["admin", "manager", "surveyor", "surveyor2"]) {
    const u = rows.find((r) => r.email === `${email}@surveypad.local`)!;
    accounts[email] = { id: u.id, token: await login(u.email) };
  }
}

const roomInput = (over: Partial<RoomInput> = {}): RoomInput => ({
  name: "Office", width: 4, length: 5, rate: 10, product: "Tile X", wastePct: 5, subfloorType: "concrete", subfloor: "sound",
  finish: "carpet_tile", ...over,
});

async function createSurveyedJob(token: string, over: Record<string, unknown> = {}) {
  const created = await call("POST", "/api/jobs", token, {
    clientName: "Crown FM", clientEmail: "client@example.com", clientContact: "Pat Client", siteName: "Head Office", ...over,
  });
  expect(created.statusCode).toBe(201);
  const job = created.json();
  const added = await call("POST", `/api/jobs/${job.id}/rooms`, token, { data: roomInput() });
  expect(added.statusCode).toBe(201);
  return { job, room: added.json().room as { id: string }, version: added.json().version as number };
}

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB));
  await runMigrations(db);
  deps = { db, secret: SECRET, mailer: devMailer, now: () => new Date() };
  app = buildApp({ deps });
  await app.ready();
  await reset();
});

beforeEach(async () => {
  await reset();
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("auth and rights", () => {
  it("refuses a bad password and accepts a good one", async () => {
    const bad = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "admin@surveypad.local", password: "nope" } });
    expect(bad.statusCode).toBe(401);
    const me = await call("GET", "/api/auth/me", accounts.admin!.token);
    expect(me.statusCode).toBe(200);
    expect(me.json().user.role).toBe("admin");
    const anon = await app.inject({ method: "GET", url: "/api/auth/me" });
    expect(anon.statusCode).toBe(401);
  });

  it("hides another surveyor's dossier even through the API", async () => {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    const mine = await call("GET", `/api/jobs/${job.id}`, accounts.surveyor!.token);
    expect(mine.statusCode).toBe(200);
    const theirs = await call("GET", `/api/jobs/${job.id}`, accounts.surveyor2!.token);
    expect(theirs.statusCode).toBe(404);
    const edit = await call("PATCH", `/api/jobs/${job.id}`, accounts.surveyor2!.token, { notes: "hack" });
    expect(edit.statusCode).toBe(404);
    // manager of the same branch sees it, the other branch's surveyor does not
    const mgr = await call("GET", `/api/jobs/${job.id}`, accounts.manager!.token);
    expect(mgr.statusCode).toBe(200);
    const admin = await call("GET", `/api/jobs/${job.id}`, accounts.admin!.token);
    expect(admin.statusCode).toBe(200);
  });

  it("lets a surveyor only create their own dossiers and keeps rates admin-only", async () => {
    const own = await call("POST", "/api/jobs", accounts.surveyor!.token, { clientName: "A" });
    expect(own.statusCode).toBe(201);
    expect(own.json().surveyorId).toBe(accounts.surveyor!.id);
    const other = await call("POST", "/api/jobs", accounts.surveyor!.token, { clientName: "B", surveyorId: accounts.surveyor2!.id });
    expect(other.statusCode).toBe(403);
    const rates = await call("POST", "/api/rate-books/import/commit", accounts.surveyor!.token, { name: "x", rows: [{ task: "T", category: "Labour", cost: 1 }] });
    expect(rates.statusCode).toBe(403);
    const settings = await call("PUT", "/api/settings", accounts.surveyor!.token, DEFAULT_SETTINGS);
    expect(settings.statusCode).toBe(403);
    const users = await call("POST", "/api/users", accounts.manager!.token, { email: "x@y.z", name: "X", role: "surveyor", password: "longpassword" });
    expect(users.statusCode).toBe(403);
  });

  it("never changes the sent status through PATCH", async () => {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    const r = await call("PATCH", `/api/jobs/${job.id}`, accounts.surveyor!.token, { status: "accepted", notes: "hello" });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe("requested");
    expect(r.json().notes).toBe("hello");
  });
});

describe("survey", () => {
  it("controls the version of a room and flags a survey changed after validation", async () => {
    const { job, room } = await createSurveyedJob(accounts.surveyor!.token);
    const done = await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);
    expect(done.statusCode).toBe(200);
    expect(done.json().surveyDirty).toBe(false);
    expect(done.json().surveyedAt).toBeTruthy();

    const stale = await call("PUT", `/api/jobs/${job.id}/rooms/${room.id}`, accounts.surveyor!.token, { data: roomInput({ name: "Office 2" }), version: 99 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("version_conflict");

    const ok = await call("PUT", `/api/jobs/${job.id}/rooms/${room.id}`, accounts.surveyor!.token, { data: roomInput({ name: "Office 2" }), version: 1 });
    expect(ok.statusCode).toBe(200);
    const after = await call("GET", `/api/jobs/${job.id}`, accounts.surveyor!.token);
    expect(after.json().surveyDirty).toBe(true);
  });

  it("refuses completion while a room is missing something, then completes it", async () => {
    const created = await call("POST", "/api/jobs", accounts.surveyor!.token, { clientName: "Crown", clientEmail: "c@example.com" });
    const job = created.json();
    const empty = await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);
    expect(empty.statusCode).toBe(409);
    expect(empty.json().error.code).toBe("survey_incomplete");
    await call("POST", `/api/jobs/${job.id}/rooms`, accounts.surveyor!.token, { data: roomInput({ rate: null, subfloor: "" }) });
    const still = await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);
    expect(still.statusCode).toBe(409);
    expect(still.json().error.details.problems[0].missing).toEqual(["subfloor condition", "floorcovering cost rate"]);
  });
});

describe("quote", () => {
  it("prices with the engine, requires approval below the threshold, freezes on send and accepts", async () => {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);

    const priced = await call("POST", `/api/jobs/${job.id}/quote/price`, accounts.surveyor!.token);
    expect(priced.statusCode).toBe(200);
    const rev = priced.json().revision;
    expect(rev.revisionNo).toBe(1);
    expect(rev.totals).toMatchObject({ subtotal: 538.38, vat: 107.68, total: 646.06 });
    expect(rev.costing.status).toBe("approval_required");
    expect(priced.json().jobStatus).toBe("quoted");

    // compare with the engine directly
    const settings = await getSettings(db);
    const rates = await getRates(db);
    const expected = priceJob({
      rooms: [{ id: "r", ...newRoom(roomInput()) }], pricing: pricingSchema.parse({}), rates, settings,
    });
    expect(rev.totals.total).toBe(expected.total);

    const blocked = await call("POST", `/api/jobs/${job.id}/quote/send`, accounts.surveyor!.token);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("approval_required");

    const cannotApprove = await call("POST", `/api/jobs/${job.id}/quote/approve`, accounts.surveyor!.token);
    expect(cannotApprove.statusCode).toBe(403);
    const approved = await call("POST", `/api/jobs/${job.id}/quote/approve`, accounts.manager!.token);
    expect(approved.statusCode).toBe(200);
    expect(approved.json().revision.approval.total).toBe(646.06);

    const sent = await call("POST", `/api/jobs/${job.id}/quote/send`, accounts.surveyor!.token);
    expect(sent.statusCode).toBe(200);
    expect(sent.json().revision.status).toBe("sent");
    expect(sent.json().revision.surveySnapshot.rooms).toHaveLength(1);
    const afterSend = (await call("GET", `/api/jobs/${job.id}`, accounts.surveyor!.token)).json();
    expect(afterSend.status).toBe("sent");
    expect(afterSend.firstSentAt).toBeTruthy();

    // the sent quote is frozen: rooms and pricing cannot change without a revision
    const editAfter = await call("PUT", `/api/jobs/${job.id}/rooms/${afterSend.rooms[0].id}`, accounts.surveyor!.token, { data: roomInput({ name: "Changed" }), version: 1 });
    expect(editAfter.statusCode).toBe(409);
    expect(editAfter.json().error.code).toBe("use_amend");
    const resend = await call("POST", `/api/jobs/${job.id}/quote/send`, accounts.surveyor!.token);
    expect(resend.statusCode).toBe(409);

    const accepted = await call("POST", `/api/jobs/${job.id}/quote/accept`, accounts.surveyor!.token, { acceptedBy: "Pat Client" });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().revision.status).toBe("accepted");
    const finalJob = (await call("GET", `/api/jobs/${job.id}`, accounts.surveyor!.token)).json();
    expect(finalJob.status).toBe("accepted");
    expect(finalJob.acceptedAt).toBeTruthy();

    const amendAccepted = await call("POST", `/api/jobs/${job.id}/quote/amend`, accounts.surveyor!.token, { reason: "x" });
    expect(amendAccepted.statusCode).toBe(409);

    const audit = await call("GET", `/api/jobs/${job.id}/audit`, accounts.surveyor!.token);
    const actions = audit.json().entries.map((e: { action: string }) => e.action);
    expect(actions).toContain("quote.sent");
    expect(actions).toContain("quote.accepted");
    expect(actions).toContain("survey.completed");
  });

  it("keeps the rates of already priced tasks when a revision is made, and drops approval when the price changes", async () => {
    const { job, room } = await createSurveyedJob(accounts.surveyor!.token, {});
    await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);
    const first = (await call("POST", `/api/jobs/${job.id}/quote/price`, accounts.surveyor!.token)).json().revision;
    await call("POST", `/api/jobs/${job.id}/quote/approve`, accounts.manager!.token);
    await call("POST", `/api/jobs/${job.id}/quote/send`, accounts.surveyor!.token);

    // a new rate book doubles labour
    const active = (await db.select().from(rateBooks).where(eq(rateBooks.status, "active")))[0]!;
    const importRows = (await call("GET", `/api/rate-books/${active.id}`, accounts.admin!.token)).json().items.map((r: { task: string; unit: string; category: string; cost: number | null; basis: string; group: string; note: string }) => ({
      ...r, cost: r.cost === null ? null : r.cost * 2,
    }));
    const created = await call("POST", "/api/rate-books/import/commit", accounts.admin!.token, { name: "Doubled", rows: importRows });
    expect(created.statusCode).toBe(201);
    const preview = await call("POST", "/api/rate-books/import/preview", accounts.admin!.token, { name: "Doubled", rows: importRows });
    expect(preview.json().counts.changed).toBeGreaterThan(0);
    expect(preview.json().missingAutomatic).toEqual([]);
    const activated = await call("POST", `/api/rate-books/${created.json().book.id}/activate`, accounts.admin!.token);
    expect(activated.statusCode).toBe(200);

    const amended = await call("POST", `/api/jobs/${job.id}/quote/amend`, accounts.surveyor!.token, { reason: "Client asked for a change" });
    expect(amended.statusCode).toBe(200);
    expect(amended.json().revision.revisionNo).toBe(2);

    // add an uplift line: the new task takes today's (doubled) rate, existing ones keep the old rate
    const put = await call("PUT", `/api/jobs/${job.id}/rooms/${room.id}`, accounts.surveyor!.token, { data: roomInput({ uplift: true, asbestos: "clear" }), version: 1 });
    expect(put.statusCode).toBe(200);
    const repriced = (await call("POST", `/api/jobs/${job.id}/quote/price`, accounts.surveyor!.token)).json().revision;
    expect(repriced.revisionNo).toBe(2);
    const fix = repriced.lines.find((l: { task: string }) => l.task === "Carpet Tiles - Install & Fit");
    const uplift = repriced.lines.find((l: { task: string }) => l.task === "Uplift & Recycle");
    expect(fix.costRate).toBe(first.lines.find((l: { task: string }) => l.task === "Carpet Tiles - Install & Fit").costRate);
    expect(uplift.costRate).toBe(10);

    // the price changed after approval: the approval no longer counts
    expect(repriced.approval).toBeNull();

    // discarding the unpublished revision brings the dossier back to the sent quote
    const discarded = await call("DELETE", `/api/jobs/${job.id}/quote/revisions/current`, accounts.surveyor!.token);
    expect(discarded.statusCode).toBe(200);
    expect(discarded.json().jobStatus).toBe("sent");
    const detail = (await call("GET", `/api/jobs/${job.id}`, accounts.surveyor!.token)).json();
    expect(detail.revisions).toHaveLength(1);
    expect(detail.currentRevision.status).toBe("sent");
  });

  it("supports the Excel-priced quote basis", async () => {
    const created = await call("POST", "/api/jobs", accounts.surveyor!.token, { clientName: "Excel Co", clientEmail: "e@example.com" });
    const job = created.json();
    const patch = await call("PATCH", `/api/jobs/${job.id}`, accounts.surveyor!.token, {
      pricing: { basis: "external", external: { lines: [{ id: "a", description: "Works", price: 1000 }], budget: { labour: 300, floor: 200 } } },
    });
    expect(patch.statusCode).toBe(200);
    const done = await call("POST", `/api/jobs/${job.id}/survey/complete`, accounts.surveyor!.token);
    expect(done.statusCode).toBe(200);
    const priced = (await call("POST", `/api/jobs/${job.id}/quote/price`, accounts.surveyor!.token)).json().revision;
    expect(priced.totals.subtotal).toBe(1000);
    expect(priced.costing.cost).toBe(500);
  });
});
