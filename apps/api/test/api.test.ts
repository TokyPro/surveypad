import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_SETTINGS, newRoom, priceJob, pricingSchema, type RoomInput } from "@surveypad/engine";
import { createDb, type Db } from "../src/db/client.js";
import type pg from "pg";
import { runMigrations } from "../src/db/migrate.js";
import { seed } from "../src/db/seed.js";
import { seedDemo } from "../src/db/demo.js";
import { buildApp } from "../src/app.js";
import { devMailer, type Deps, type MailMessage } from "../src/lib/deps.js";
import { diskStorage } from "../src/lib/storage.js";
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
let filesDir: string;

const accounts: Record<string, { id: string; token: string }> = {};

async function login(email: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  return res.json().token as string;
}

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });

async function reset() {
  await db.execute(sql`TRUNCATE TABLE outbox, audit_log, job_status_history, quote_revisions, rooms, jobs, room_templates, rate_items, rate_books, products, settings, users, branches, bank_holidays RESTART IDENTITY CASCADE`);
  await db.execute(sql`alter sequence job_number_seq restart with 1001`);
  await seed(db, { password: PASSWORD });
  const rows = await db.select().from(users);
  for (const email of ["admin", "manager", "surveyor", "surveyor2"]) {
    const u = rows.find((r) => r.email === `${email}@surveypad.local`)!;
    accounts[email] = { id: u.id, token: await login(u.email) };
  }
}

/** A multipart upload, as the browser builds it. */
function upload(method: "POST" | "PUT", url: string, token: string, data: Buffer, filename: string) {
  const edge = "----surveypad";
  const payload = Buffer.concat([
    Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    data, Buffer.from(`\r\n--${edge}--\r\n`),
  ]);
  return app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${edge}` } });
}
/** Bigger than Fastify's 1 MB default for JSON bodies, as a real photo is. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2_000_000, 7)]);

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
  filesDir = await mkdtemp(path.join(tmpdir(), "surveypad-test-"));
  ({ db, pool } = createDb(TEST_DB));
  await runMigrations(db);
  deps = { db, secret: SECRET, mailer: devMailer, storage: diskStorage(filesDir), now: () => new Date() };
  app = buildApp({ deps });
  await app.ready();
  await reset();
});

beforeEach(async () => {
  deps.mailer = devMailer;
  await reset();
});

afterAll(async () => {
  await app.close();
  await pool.end();
  await rm(filesDir, { recursive: true, force: true });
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

  it("hides another surveyor's job even through the API", async () => {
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

  it("lets a surveyor only create their own jobs and keeps rates admin-only", async () => {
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

    // discarding the unpublished revision brings the job back to the sent quote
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

describe("working without a network", () => {
  it("gives each room its version, creates a room named by the tablet and accepts the same change twice", async () => {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    const token = accounts.surveyor!.token, roomId = crypto.randomUUID(), url = `/api/jobs/${job.id}/rooms/${roomId}`;
    expect((await call("PUT", url, token, { data: roomInput(), version: 3 })).statusCode).toBe(404);
    const made = await call("PUT", url, token, { data: roomInput({ name: "Hall" }), version: 0 });
    expect(made.json()).toMatchObject({ version: 1, room: { id: roomId, name: "Hall" } });
    // the answer was lost: the tablet sends the same thing again
    expect((await call("PUT", url, token, { data: roomInput({ name: "Hall" }), version: 0 })).json().version).toBe(1);

    expect((await call("PUT", url, token, { data: roomInput({ name: "Lobby" }), version: 1 })).json().version).toBe(2);
    expect((await call("PUT", url, token, { data: roomInput({ name: "Lobby" }), version: 1 })).json().version).toBe(2);
    const other = await call("PUT", url, token, { data: roomInput({ name: "Other" }), version: 1 });
    expect(other.statusCode).toBe(409);
    expect(other.json().error.details.current.data.name).toBe("Lobby");

    const rooms = (await call("GET", `/api/jobs/${job.id}`, token)).json().rooms as { id: string; version: number }[];
    expect(rooms.map((r) => r.version)).toEqual([1, 2]);
  });

  it("never lets a room identifier reach another job", async () => {
    const a = await createSurveyedJob(accounts.surveyor!.token), b = await createSurveyedJob(accounts.surveyor2!.token);
    const r = await call("PUT", `/api/jobs/${b.job.id}/rooms/${a.room.id}`, accounts.surveyor2!.token, { data: roomInput({ name: "Taken" }), version: 0 });
    expect(r.statusCode).toBe(409);
    expect((await call("GET", `/api/jobs/${a.job.id}`, accounts.surveyor!.token)).json().rooms[0].name).toBe("Office");
  });
});

describe("photos", () => {
  it("stores a photo once, serves it to the right people and removes it", async () => {
    const { job, room } = await createSurveyedJob(accounts.surveyor!.token);
    const token = accounts.surveyor!.token, url = `/api/jobs/${job.id}/photos/${crypto.randomUUID()}`;
    expect((await upload("PUT", `${url}?roomId=${room.id}&caption=Door`, token, JPEG, "a.jpg")).statusCode).toBe(200);
    expect((await upload("PUT", url, token, JPEG, "a.jpg")).statusCode).toBe(200);
    const detail = async () => (await call("GET", `/api/jobs/${job.id}`, token)).json().photos;
    expect(await detail()).toMatchObject([{ roomId: room.id, caption: "Door" }]);

    const got = await call("GET", url, token);
    expect(got.headers["content-type"]).toBe("image/jpeg");
    expect(got.rawPayload.equals(JPEG)).toBe(true);
    expect((await call("GET", url, accounts.surveyor2!.token)).statusCode).toBe(404);
    expect((await call("DELETE", url, accounts.surveyor2!.token)).statusCode).toBe(404);

    expect((await call("DELETE", url, token)).statusCode).toBe(200);
    expect(await detail()).toEqual([]);
    expect(await readdir(path.join(filesDir, "photos"))).toHaveLength(1);
    expect((await call("DELETE", `/api/jobs/${job.id}`, token)).statusCode).toBe(200);
    expect(await readdir(path.join(filesDir, "photos"))).toHaveLength(0);
  });

  it("refuses anything that isn't a picture, and every photo of a secure site", async () => {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    const text = await upload("PUT", `/api/jobs/${job.id}/photos/${crypto.randomUUID()}`, accounts.surveyor!.token, Buffer.from("<script>"), "a.jpg");
    expect(text.json().error.code).toBe("not_an_image");
    const prison = await createSurveyedJob(accounts.surveyor!.token, { secureSite: true });
    const r = await upload("PUT", `/api/jobs/${prison.job.id}/photos/${crypto.randomUUID()}`, accounts.surveyor!.token, JPEG, "a.jpg");
    expect(r.statusCode).toBe(403);
  });
});

describe("documents", () => {
  async function readyToSend() {
    const { job } = await createSurveyedJob(accounts.surveyor!.token);
    const token = accounts.surveyor!.token;
    await call("POST", `/api/jobs/${job.id}/survey/complete`, token);
    await call("POST", `/api/jobs/${job.id}/quote/price`, token);
    await call("POST", `/api/jobs/${job.id}/quote/approve`, accounts.manager!.token);
    return { job, token, pdf: `/api/jobs/${job.id}/quote/revisions/1/pdf` };
  }

  it("e-mails the PDF and keeps the very file the client received", async () => {
    const { job, token, pdf } = await readyToSend();
    const draft = await call("GET", pdf, token);
    expect(draft.headers["content-type"]).toBe("application/pdf");
    expect(draft.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await call("GET", pdf, accounts.surveyor2!.token)).statusCode).toBe(404);

    const mails: MailMessage[] = [];
    deps.mailer = { send: async (m) => { mails.push(m); return { provider: "smtp", messageId: "1" }; } };
    expect((await call("POST", `/api/jobs/${job.id}/quote/send`, token)).statusCode).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0]!).toMatchObject({ to: "client@example.com", replyTo: "surveyor@surveypad.local" });
    const attached = mails[0]!.attachments![0]!.content;
    expect((await call("GET", pdf, token)).rawPayload.equals(attached)).toBe(true);
  });

  it("sends one e-mail when asked twice, and protects the draft meanwhile", async () => {
    const { job, token } = await readyToSend();
    const room = (await call("GET", `/api/jobs/${job.id}`, token)).json().rooms[0];
    let sent = 0, leaving = () => {}, release = () => {};
    const started = new Promise<void>((r) => { leaving = r; }), gate = new Promise<void>((r) => { release = r; });
    deps.mailer = { send: async () => { sent++; leaving(); await gate; return { provider: "smtp", messageId: "1" }; } };
    const first = call("POST", `/api/jobs/${job.id}/quote/send`, token).then((r) => r);
    await started;
    const busy = [
      await call("POST", `/api/jobs/${job.id}/quote/send`, token),
      await call("POST", `/api/jobs/${job.id}/quote/price`, token),
      await call("DELETE", `/api/jobs/${job.id}/quote/revisions/current`, token),
      await call("PUT", `/api/jobs/${job.id}/rooms/${room.id}`, token, { data: roomInput({ name: "Late" }), version: room.version }),
    ];
    expect(busy.map((r) => r.json().error.code)).toEqual(Array(4).fill("send_in_progress"));
    release();
    expect((await first).statusCode).toBe(200);
    expect(sent).toBe(1);
  });

  it("doesn't export a draft that is out of date or not approved", async () => {
    const { job, token } = await readyToSend();
    const url = `/api/jobs/${job.id}/exports/acumatica?format=B`;
    await call("POST", `/api/jobs/${job.id}/rooms`, token, { data: roomInput({ name: "New" }) });
    expect((await call("GET", url, token)).json().error.code).toBe("quote_outdated");
    await call("POST", `/api/jobs/${job.id}/quote/price`, token);
    const r = await call("GET", url, token);
    const { costing } = (await call("GET", `/api/jobs/${job.id}`, token)).json().currentRevision;
    expect(r.statusCode).toBe(costing.status === "approval_required" ? 409 : 200);
  });

  it("leaves the quote as a draft when the mail server refuses it", async () => {
    const { job, token } = await readyToSend();
    deps.mailer = { send: async () => { throw new Error("550 refused"); } };
    const r = await call("POST", `/api/jobs/${job.id}/quote/send`, token);
    expect(r.statusCode).toBe(502);
    expect(r.json().error.code).toBe("mail_failed");
    const after = (await call("GET", `/api/jobs/${job.id}`, token)).json();
    expect(after.currentRevision.status).toBe("draft");
    expect(after.firstSentAt).toBeNull();
    deps.mailer = devMailer;
    expect((await call("POST", `/api/jobs/${job.id}/quote/send`, token)).statusCode).toBe(200);
  });

  it("refuses the PDF of a draft whose survey changed", async () => {
    const { job, token, pdf } = await readyToSend();
    await call("POST", `/api/jobs/${job.id}/rooms`, token, { data: roomInput({ name: "New" }) });
    expect((await call("GET", pdf, token)).json().error.code).toBe("quote_outdated");
  });

  it("exports the stored quote for Acumatica", async () => {
    const { job, token } = await readyToSend();
    const get = (format: string) => call("GET", `/api/jobs/${job.id}/exports/acumatica?format=${format}`, token);
    const b = await get("B");
    expect(b.headers["content-type"]).toContain("text/csv");
    expect(b.body.split("\r\n")[1]).toBe("Quotation Total,,,538.38,70,,BUDREVWIP,STANDARD");
    for (const f of ["A", "C", "E", "F", "G", "H", "budget"]) expect((await get(f)).statusCode).toBe(200);
    expect((await get("toString")).statusCode).toBe(400);
  });
});

describe("rates workbook", () => {
  it("is for administrators and refuses a file that isn't Excel", async () => {
    const url = "/api/rate-books/import/workbook";
    expect((await upload("POST", url, accounts.surveyor!.token, Buffer.from("x"), "a.xlsx")).statusCode).toBe(403);
    const r = await upload("POST", url, accounts.admin!.token, Buffer.from("task,cost"), "a.xlsx");
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("not_a_workbook");
  });

  it("reads the rows of the rates sheet and reports those it leaves out", async () => {
    const data = await readFile(new URL("./fixtures/rates.xlsx", import.meta.url));
    const r = await upload("POST", "/api/rate-books/import/workbook", accounts.admin!.token, data, "rates.xlsx");
    expect(r.statusCode).toBe(200);
    expect(r.json().rows).toMatchObject([
      { task: "Uplift & Recycle", category: "Labour", cost: 4.5, basis: "cost" },
      { task: "Day rate", unit: "day", cost: 1250.5, basis: "sell", note: "client price" },
      { task: "Crane hire", category: "Other", cost: null, basis: "cost" },
    ]);
    expect(r.json().problems).toEqual([
      "Row 7, uplift & recycle: appears twice, the first is used",
      "Row 8, Broken row: category must be Materials, Labour, Consumables, Other",
      "Row 9, Bad cost: the cost isn't a positive number",
    ]);
    const preview = await call("POST", "/api/rate-books/import/preview", accounts.admin!.token, { name: "April", rows: r.json().rows });
    expect(preview.statusCode).toBe(200);
  });
});

describe("demo data", () => {
  it("leaves the password of an administrator in use alone", async () => {
    const { hashPassword } = await import("../src/lib/password.js");
    await db.update(users).set({ passwordHash: await hashPassword("my own password") }).where(eq(users.email, "admin@surveypad.local"));
    await seedDemo(db, { oldPassword: PASSWORD });
    const signIn = (password: string) => app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "admin@surveypad.local", password } });
    expect((await signIn("my own password")).statusCode).toBe(200);
    expect((await signIn("demo-admin")).statusCode).toBe(401);
  });

  it("adds the demo's accounts, prices and jobs to a database in use, once", async () => {
    const own = (await call("POST", "/api/jobs", accounts.surveyor!.token, { clientName: "Already here" })).json();
    await seedDemo(db, { oldPassword: PASSWORD });
    await seedDemo(db, { oldPassword: PASSWORD });
    const signIn = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "admin@surveypad.local", password: "demo-admin" } });
    expect(signIn.json().user.name).toBe("Admin");
    const token = signIn.json().token as string;

    const jobs = (await call("GET", "/api/jobs", token)).json().jobs as Record<string, unknown>[];
    expect(jobs).toHaveLength(8);
    expect(jobs.find((j) => j.id === own.id)).toMatchObject({ clientName: "Already here", surveyorName: "Sam Surveyor" });
    const job = (n: number) => jobs.find((j) => j.number === n)!;
    // The amounts the demo page shows for the same jobs.
    expect(job(24114).soFar).toBe(2678.37);
    expect(job(24117).soFar).toBe(21602.62);
    expect(job(24098)).toMatchObject({ status: "accepted", framework: "CCS", acumaticaQuote: "0000078102", sla: { state: "missed" }, revision: { totals: { subtotal: 6256.76 } } });
    expect(job(24101)).toMatchObject({ status: "accepted", revision: null, sla: { state: "met" } });

    const pdf = await call("GET", `/api/jobs/${job(24098).id}/quote/revisions/1/pdf`, token);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await call("GET", "/api/products", token)).json().products).toHaveLength(675);
    expect((await call("GET", "/api/rate-books", token)).json().books.map((b: { name: string; status: string }) => [b.name, b.status]))
      .toEqual([["surveypad-rates-template.xlsx", "active"], ["Demo rate book", "archived"]]);
    const next = await call("POST", "/api/jobs", token, { clientName: "Next", framework: "ESPO" });
    expect(next.json()).toMatchObject({ number: 24121, framework: "ESPO" });
  });
});
