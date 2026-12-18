import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { newRoom } from "@surveypad/engine";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { seed } from "../src/db/seed.js";
import { seedDemo } from "../src/db/demo.js";
import { buildApp } from "../src/app.js";
import { devMailer, type Deps } from "../src/lib/deps.js";
import { diskStorage } from "../src/lib/storage.js";
import { jobs, quoteRevisions, users } from "../src/db/schema.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres:admin@127.0.0.1:5432/surveypad_test";
const PASSWORD = "test-password";
let db: Db, pool: pg.Pool, app: FastifyInstance, deps: Deps, filesDir: string;
const accounts: Record<string, { id: string; token: string }> = {};

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, who: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${accounts[who]!.token}` } });

async function signIn(name: string, email: string, password = PASSWORD) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
  expect(res.statusCode).toBe(200);
  accounts[name] = { id: res.json().user.id, token: res.json().token };
}

beforeAll(async () => {
  filesDir = await mkdtemp(path.join(tmpdir(), "surveypad-jobs-"));
  ({ db, pool } = createDb(TEST_DB));
  await runMigrations(db);
  deps = { db, secret: "test-secret", mailer: devMailer, storage: diskStorage(filesDir), now: () => new Date() };
  app = buildApp({ deps });
  await app.ready();
});
beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE outbox, audit_log, job_status_history, quote_revisions, rooms, jobs, room_templates, rate_items, rate_books, products, price_sources, library, settings, users, branches, bank_holidays RESTART IDENTITY CASCADE`);
  await db.execute(sql`alter sequence job_number_seq restart with 1001`);
  await seed(db, { password: PASSWORD });
  for (const n of ["admin", "manager", "surveyor", "surveyor2"]) await signIn(n, `${n}@surveypad.local`);
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await rm(filesDir, { recursive: true, force: true });
});

const ago = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
const iso = (v: string | null) => v && new Date(v).toISOString();
async function newJob(over: Record<string, unknown> = {}) {
  const res = await call("POST", "/api/jobs", "surveyor", { clientName: "Crown FM", clientEmail: "client@example.com", siteName: "Head Office", requestedAt: ago(48), ...over });
  expect(res.statusCode).toBe(201);
  return res.json();
}
async function addRoom(id: string) {
  const data = newRoom({ name: "Office", width: 4, length: 5, rate: 10, product: "Tile X", subfloorType: "concrete", subfloor: "sound", finish: "carpet_tile" });
  expect((await call("POST", `/api/jobs/${id}/rooms`, "surveyor", { data })).statusCode).toBe(201);
}
async function sentJob(accept = false) {
  const job = await newJob();
  await addRoom(job.id);
  const steps: [string, object][] = [["survey/complete", { visitedAt: ago(24) }], ["quote/price", {}], ["quote/send", {}]];
  if (accept) steps.push(["quote/accept", { acceptedBy: "Pat", method: "verbal" }]);
  for (const [url, body] of steps) {
    if (url === "quote/send") await call("POST", `/api/jobs/${job.id}/quote/approve`, "manager", {});
    const res = await call("POST", `/api/jobs/${job.id}/${url}`, "surveyor", body);
    expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
  }
  return (await call("GET", `/api/jobs/${job.id}`, "surveyor")).json();
}
const patch = (id: string, who: string, body: unknown) => call("PATCH", `/api/jobs/${id}`, who, body);

describe("new requests", () => {
  it("keeps every field and makes a prison a secure site", async () => {
    const job = await newJob({ siteType: "Prison or secure site (no phones or cameras)", liveSite: "yes", cameInBy: "Phone", contactPhone: "01606 000000" });
    expect(job).toMatchObject({ secureSite: true, liveSite: "yes", cameInBy: "Phone", contactPhone: "01606 000000", jobState: "active" });
    const school = await patch(job.id, "surveyor", { siteType: "School" });
    expect(school.json()).toMatchObject({ siteType: "School", secureSite: false });
  });
  it("refuses a time of receipt in the future", async () => {
    expect((await call("POST", "/api/jobs", "surveyor", { clientName: "A", requestedAt: ago(-2) })).statusCode).toBe(400);
  });
});

describe("job status", () => {
  it("closes and reinstates a job without touching the quote", async () => {
    const job = await sentJob(true);
    const done = (await patch(job.id, "surveyor", { jobState: "complete" })).json();
    expect(done).toMatchObject({ jobState: "complete", status: "accepted" });
    expect(done.closedAt).not.toBeNull();
    expect(done.sla.stage).toBe("closed");
    const back = (await patch(job.id, "surveyor", { jobState: "active" })).json();
    expect(back).toMatchObject({ jobState: "active", closedAt: null, status: "accepted" });
    const { entries } = (await call("GET", `/api/jobs/${job.id}/audit`, "surveyor")).json();
    expect(entries[0].detail.changes).toEqual(["status from Job complete to Active"]);
  });
  it("reinstates a job cancelled before job states existed", async () => {
    const job = await newJob();
    await call("POST", `/api/jobs/${job.id}/cancel`, "surveyor");
    expect((await call("GET", `/api/jobs/${job.id}`, "surveyor")).json().jobState).toBe("cancelled_client");
    expect((await patch(job.id, "surveyor", { notes: "x" })).statusCode).toBe(409);
    expect((await patch(job.id, "surveyor", { jobState: "active" })).json()).toMatchObject({ status: "requested", jobState: "active" });
  });
});

describe("SLA dates", () => {
  it("are changed by an admin only, in order, and never in the future", async () => {
    const job = await sentJob();
    expect((await patch(job.id, "surveyor", { requestedAt: ago(50) })).statusCode).toBe(403);
    expect((await patch(job.id, "manager", { surveyedAt: ago(20) })).statusCode).toBe(403);
    expect((await patch(job.id, "surveyor", { requestedAt: job.requestedAt, notes: "same date" })).statusCode).toBe(200);
    expect((await patch(job.id, "admin", { surveyedAt: ago(60) })).json().error.message).toContain("before the request");
    expect((await patch(job.id, "admin", { surveyedAt: ago(-3) })).json().error.message).toContain("future");
    expect((await patch(job.id, "admin", { firstSentAt: ago(30) })).json().error.message).toContain("before the survey");
    const at = ago(10);
    const ok = await patch(job.id, "admin", { firstSentAt: at });
    expect(iso(ok.json().firstSentAt)).toBe(at);
    // The e-mail left when it left.
    expect(iso(ok.json().currentRevision.sent.at)).toBe(iso(job.currentRevision.sent.at));
  });
  it("cannot send, accept, un-send or un-accept a quote", async () => {
    const fresh = await newJob();
    for (const field of ["surveyedAt", "firstSentAt", "acceptedAt"]) expect((await patch(fresh.id, "admin", { [field]: ago(1) })).statusCode, field).toBe(409);
    const job = await sentJob(true);
    expect((await patch(job.id, "admin", { firstSentAt: null })).statusCode).toBe(409);
    expect((await patch(job.id, "admin", { acceptedAt: null })).statusCode).toBe(409);
    expect((await patch(job.id, "admin", { surveyedAt: null })).statusCode).toBe(400);
    const same = (await call("GET", `/api/jobs/${job.id}`, "admin")).json();
    expect(same).toMatchObject({ status: "accepted", firstSentAt: job.firstSentAt, acceptedAt: job.acceptedAt, surveyedAt: job.surveyedAt });
  });
  it("a survey date taken away puts the survey back to do", async () => {
    const job = await newJob();
    await addRoom(job.id);
    await call("POST", `/api/jobs/${job.id}/survey/complete`, "surveyor", {});
    expect((await patch(job.id, "admin", { surveyedAt: null })).json()).toMatchObject({ surveyedAt: null, status: "requested" });
  });
});

describe("archive", () => {
  it("takes a won job, is read-only, and gives it back", async () => {
    const open = await sentJob();
    expect((await call("POST", `/api/jobs/${open.id}/archive`, "admin", { acuProject: "1", recordAttached: true })).statusCode).toBe(409);
    const job = await sentJob(true), url = `/api/jobs/${job.id}/archive`;
    expect((await call("POST", url, "surveyor", { acuProject: "1", recordAttached: true })).statusCode).toBe(403);
    expect((await call("POST", url, "admin", { acuProject: "1", recordAttached: false })).statusCode).toBe(422);
    expect((await call("POST", url, "admin", { acuProject: "0000141003", recordAttached: true })).json().quoteFollow).toMatchObject({ acuProject: "0000141003", archivedBy: "Ava Admin" });
    for (const [method, path_, body] of [["PATCH", "", { notes: "x" }], ["POST", "/rooms", {}], ["DELETE", "", undefined], ["POST", "/quote/amend", {}]] as const)
      expect((await call(method, `/api/jobs/${job.id}${path_}`, "admin", body)).json().error.code).toBe("job_archived");
    expect((await call("POST", `/api/jobs/${job.id}/record-saved`, "admin")).statusCode).toBe(200);
    expect((await call("DELETE", url, "surveyor")).statusCode).toBe(403);
    expect((await call("DELETE", url, "admin")).json().archivedAt).toBeNull();
    expect((await patch(job.id, "surveyor", { notes: "x" })).statusCode).toBe(200);
  });
});

describe("list of jobs", () => {
  it("says what is missing and what waits for approval", async () => {
    const job = await newJob();
    await addRoom(job.id);
    await call("POST", `/api/jobs/${job.id}/survey/complete`, "surveyor", { visitedAt: ago(2) });
    const one = async () => (await call("GET", "/api/jobs", "surveyor")).json().jobs.find((j: { id: string }) => j.id === job.id);
    expect((await one()).check).toMatchObject({ unfinished: 0, missing: 0 });
    expect((await one()).soFar).toBeGreaterThan(0);
    await call("POST", `/api/jobs/${job.id}/rooms`, "surveyor", { data: newRoom({ name: "Added", width: 2, length: 2 }) });
    expect((await one()).check).toMatchObject({ unfinished: 1, added: true });
    expect(await one()).not.toHaveProperty("rams");
  });
  it("records a chase, and takes it back", async () => {
    const job = await sentJob();
    expect((await call("POST", `/api/jobs/${job.id}/chase`, "surveyor")).json().quoteFollow.chases).toHaveLength(1);
    expect((await call("DELETE", `/api/jobs/${job.id}/chase`, "surveyor")).json().quoteFollow.chases).toHaveLength(0);
    expect((await call("POST", `/api/jobs/${(await newJob()).id}/chase`, "surveyor")).statusCode).toBe(409);
  });
  it("stays quick with a few hundred jobs", async () => {
    const job = await sentJob(), open = await newJob();
    await addRoom(open.id);
    await db.execute(sql`insert into jobs (client_name, site_name, surveyor_id, status, requested_at, surveyed_at, first_sent_at)
      select 'Client ' || n, 'Site ' || n, ${accounts.surveyor!.id}::uuid, (case when n % 2 = 0 then 'sent' else 'requested' end)::job_status, now() - interval '5 days',
        case when n % 2 = 0 then now() - interval '4 days' end, case when n % 2 = 0 then now() - interval '3 days' end from generate_series(1, 400) n`);
    await db.execute(sql`insert into quote_revisions (job_id, revision_no, status, pricing, settings, lines, costing, totals, pinned_rates, survey_snapshot)
      select j.id, 1, 'sent', r.pricing, r.settings, r.lines, r.costing, r.totals, r.pinned_rates, r.survey_snapshot
      from jobs j, quote_revisions r where r.job_id = ${job.id}::uuid and j.status = 'sent' and j.id <> r.job_id`);
    await db.execute(sql`insert into rooms (id, job_id, data) select gen_random_uuid(), j.id, r.data from jobs j, rooms r, generate_series(1, 5)
      where r.job_id = ${open.id}::uuid and j.status = 'requested' and j.id <> r.job_id`);
    await call("GET", "/api/jobs", "admin");
    const from = performance.now(), res = await call("GET", "/api/jobs", "admin"), ms = performance.now() - from;
    expect(res.json().jobs).toHaveLength(402);
    console.log(`GET /api/jobs, 402 jobs: ${Math.round(ms)} ms, ${Math.round(res.body.length / 1024)} KB`);
    expect(ms).toBeLessThan(1500);
  });
});

describe("accounts and data", () => {
  it("always leaves an active admin, and a branch to every manager", async () => {
    expect((await call("PATCH", `/api/users/${accounts.admin!.id}`, "admin", { active: false })).statusCode).toBe(409);
    expect((await call("PATCH", `/api/users/${accounts.admin!.id}`, "admin", { role: "surveyor" })).statusCode).toBe(409);
    const made = await call("POST", "/api/users", "admin", { email: "second@surveypad.local", name: "Second", role: "admin", password: "long-enough" });
    expect(made.statusCode).toBe(201);
    expect((await call("PATCH", `/api/users/${made.json().user.id}`, "admin", { active: false })).statusCode).toBe(200);
    expect((await call("PATCH", `/api/users/${made.json().user.id}`, "admin", { role: "manager" })).statusCode).toBe(409);
    expect((await call("PATCH", `/api/users/${accounts.surveyor!.id}`, "surveyor", { name: "Boss" })).statusCode).toBe(403);
  });
  it("keeps the activity, the backup and the samples to admins", async () => {
    for (const [m, u] of [["GET", "/api/audit"], ["GET", "/api/data"], ["GET", "/api/backup"], ["POST", "/api/samples/refresh"]] as const) expect((await call(m, u, "manager")).statusCode, u).toBe(403);
    const job = await sentJob();
    const log = (await call("GET", "/api/audit?limit=5", "admin")).json();
    expect(log.entries).toHaveLength(5);
    expect(log.entries[0].jobNumber).toBe(job.number);
    const backup = await call("GET", "/api/backup", "admin");
    expect(backup.headers["content-disposition"]).toMatch(/surveypad-backup-\d{4}-\d\d-\d\d\.json/);
    expect(backup.body).not.toContain("passwordHash");
    const data = backup.json();
    expect(data.jobs[0].rooms).toHaveLength(1);
    expect(data.jobs[0].revisions[0].lines.length).toBeGreaterThan(0);
    expect(data.rateBooks[0].items.length).toBeGreaterThan(0);
    expect((await call("GET", "/api/data", "admin")).json()).toMatchObject({ own: 1, sample: 0, lastBackupAt: expect.any(String) });
  });
  it("puts the samples back and leaves other jobs alone", async () => {
    await seedDemo(db);
    const mine = await newJob();
    await db.update(jobs).set({ clientName: "Changed" }).where(eq(jobs.sample, true));
    const before = await db.select().from(jobs).where(eq(jobs.sample, true));
    expect((await call("POST", "/api/samples/refresh", "admin")).statusCode).toBe(200);
    const after = await db.select().from(jobs).where(eq(jobs.sample, true));
    expect(after).toHaveLength(before.length);
    expect(after.some((j) => j.clientName === "Changed")).toBe(false);
    expect(await db.select().from(jobs).where(eq(jobs.id, mine.id))).toHaveLength(1);
    expect((await db.select().from(quoteRevisions)).length).toBeGreaterThan(0);
    expect((await db.select().from(users)).length).toBeGreaterThan(4);
  });
});
