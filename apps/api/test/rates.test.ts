import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DEFAULT_MATERIALS, type Material, type Rate } from "@surveypad/engine";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { seedDemo } from "../src/db/demo.js";
import { buildApp } from "../src/app.js";
import { devMailer } from "../src/lib/deps.js";
import { diskStorage } from "../src/lib/storage.js";
import { nosingUnit, productsWorkbook, ratesWorkbook } from "../src/lib/workbook.js";
import { readBook, writeBook } from "../src/lib/xlsx.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres:admin@127.0.0.1:5432/surveypad_test";
let db: Db, pool: pg.Pool, app: FastifyInstance, dir: string, admin: string, surveyor: string;

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
function upload(url: string, token: string, data: Buffer, filename = "list.xlsx") {
  const edge = "----surveypad";
  const payload = Buffer.concat([
    Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), data, Buffer.from(`\r\n--${edge}--\r\n`),
  ]);
  return app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${edge}` } });
}
const login = async (email: string, password: string) =>
  (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } })).json().token as string;
const sources = async () => (await call("GET", "/api/price-sources", admin)).json().sources as { id: string; name: string; productCount: number; due: boolean; hasPrevious: boolean; history: { file: string }[] }[];
const source = async (name: string) => (await sources()).find((s) => s.name === name)!;
const productsIn = async (name: string) => ((await call("GET", "/api/products", admin)).json().products as { id: string; source: string; name: string; cost: number; unit: string; finish: string }[]).filter((p) => p.source === name);
const activeRates = async (): Promise<Rate[]> => {
  const { books } = (await call("GET", "/api/rate-books", admin)).json();
  return (await call("GET", `/api/rate-books/${books.find((b: { status: string }) => b.status === "active").id}`, admin)).json().items;
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "surveypad-rates-"));
  ({ db, pool } = createDb(TEST_DB));
  await runMigrations(db);
  await db.execute(sql`TRUNCATE TABLE outbox, audit_log, job_status_history, quote_revisions, files, rooms, jobs, room_templates, rate_items, rate_books, products, price_sources, library, settings, users, branches, bank_holidays RESTART IDENTITY CASCADE`);
  await seedDemo(db);
  app = buildApp({ deps: { db, secret: "test-secret", mailer: devMailer, storage: diskStorage(dir), now: () => new Date() } });
  await app.ready();
  admin = await login("admin@surveypad.local", "demo-admin");
  surveyor = await login("dan.morris@surveypad.local", "demo-surveyor");
}, 60_000);
afterAll(async () => {
  await app.close();
  await pool.end();
  await rm(dir, { recursive: true, force: true });
});

describe("workbooks", () => {
  it("writes what it reads back, and never a formula", async () => {
    const rows = [["Name", "Cost"], ["=HYPERLINK(\"http://x\")", 1.5], ["A & B <c> \u0001é", 0]];
    const book = await readBook(writeBook([{ name: "One", widths: [10, 10], rows }, { name: "one", widths: [10], rows: [["x"]] }]), "a.xlsx");
    expect(book.map((s) => s.sheet)).toEqual(["One", "one 2"]);
    expect(book[0]!.rows).toEqual([["Name", "Cost"], ["=HYPERLINK(\"http://x\")", 1.5], ["A & B <c> é", 0]]);
  });

  it("refuses a small file that unpacks to something huge", async () => {
    const packed = deflateRawSync(Buffer.alloc(120 * 1024 * 1024)), name = Buffer.from("xl/a.xml"), h = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(packed.length, 18); h.writeUInt16LE(name.length, 26);
    // It says it is tiny: what counts is what comes out.
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(10, 24); c.writeUInt16LE(name.length, 28);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 10); e.writeUInt32LE(30 + name.length + packed.length, 16);
    const r = await upload("/api/rate-books/import/workbook", admin, Buffer.concat([h, name, packed, c, name, e]));
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("workbook_too_big");
  });

  it("reads how a nosing is priced", () => {
    expect(["each", "", "per metre", "3.22", "3220mm", "322 cm", "box"].map(nosingUnit)).toEqual(["each", "each", "m", "3.22 m length", "3.22 m length", "3.22 m length", null]);
  });
});

describe("library", () => {
  it("is read by everyone and changed by administrators", async () => {
    const r = await call("GET", "/api/library/materials", surveyor);
    expect(r.json()).toMatchObject({ kind: "materials", hasPrevious: false });
    expect((await call("PUT", "/api/library/materials", surveyor, { data: r.json().data })).statusCode).toBe(403);
    expect((await call("POST", "/api/library/stock/undo", surveyor)).statusCode).toBe(403);
    expect((await call("GET", "/api/library/fixed", admin)).statusCode).toBe(404);
    expect((await call("GET", "/api/library/nothing", admin)).statusCode).toBe(404);
  });

  it("applies the rules of the Materials table", async () => {
    const put = (items: Material[], basedOn?: string) => call("PUT", "/api/library/materials", admin, { data: { items }, basedOn });
    const extra: Material = { key: "m_flock", name: "Flocked Flooring", unit: "m2", group: "FLOORCOVERING MATERIALS", like: "safety_vinyl" };
    expect((await put(DEFAULT_MATERIALS.slice(1))).statusCode).toBe(422);
    expect((await put([...DEFAULT_MATERIALS.slice(1), extra])).json().error.message).toMatch(/can be renamed but not removed/);
    expect((await put([...DEFAULT_MATERIALS, { ...extra, name: "carpet tiles" }])).json().error.message).toBe("There is already a material called carpet tiles.");
    expect((await put([...DEFAULT_MATERIALS, { ...extra, name: "Weld Rod" }])).json().error.message).toMatch(/already a task or material in the task rates workbook/);
    const saved = await put([...DEFAULT_MATERIALS, extra]);
    expect(saved.statusCode).toBe(200);
    expect((await put(DEFAULT_MATERIALS, "2020-01-01T00:00:00.000Z")).statusCode).toBe(409);

    // A product uses it: it can't leave, not even through an undo.
    const s = await source("Supplier A"), rows = [{ name: "Flock", finish: "m_flock", cost: 9, unit: "", supplier: "", maker: "" }];
    expect((await call("POST", `/api/price-sources/${s.id}/apply`, admin, { fileName: "a.xlsx", rows })).statusCode).toBe(200);
    expect((await put(DEFAULT_MATERIALS)).json().error.message).toBe("Flocked Flooring can't be removed: 1 product from price sources uses it.");
    expect((await call("POST", "/api/library/materials/undo", admin)).statusCode).toBe(409);
    expect((await call("POST", `/api/price-sources/${s.id}/undo`, admin)).statusCode).toBe(200);
    expect(await productsIn("Supplier A")).toHaveLength(60);
    expect((await call("POST", "/api/library/materials/undo", admin)).json().data.items).toHaveLength(12);
  });

  it("replaces the warehouse stock list and puts it back", async () => {
    const file = writeBook([{ name: "Stock", widths: [], rows: [
      ["Product", "Finish", "Quantity in stock (m²)", "Cost £ per m² (optional)", "Warehouse", "Notes"],
      ["Tile", "Carpet tile", 20, "£4.50", "Leeds", ""], ["Roll", "Broadloom Carpet", 8, "", "", ""], ["Nothing left", "Carpet Tiles", 0], ["Strange", "Paint", 5],
    ] }]);
    expect((await upload("/api/stock/workbook", surveyor, file)).statusCode).toBe(403);
    expect((await upload("/api/stock/workbook", admin, file)).json()).toEqual({ fileName: "list.xlsx", count: 2, skipped: ["Nothing left", "Strange"] });
    expect((await call("GET", "/api/library/stock", surveyor)).json()).toMatchObject({ hasPrevious: true, data: { sample: false, items: [{ ftype: "carpet_tile", qty: 20, price: 4.5 }, { ftype: "broadloom", price: null }] } });
    const back = await call("POST", "/api/library/stock/undo", admin);
    expect(back.json()).toMatchObject({ hasPrevious: false, data: { sample: true } });
    expect(back.json().data.items).toHaveLength(11);
    const round = await upload("/api/stock/workbook", admin, (await call("GET", "/api/stock/workbook", admin)).rawPayload);
    expect(round.json()).toMatchObject({ count: 11, skipped: [] });
  });
});

describe("price sources", () => {
  it("lists them with what is due", async () => {
    expect((await sources()).map((s) => [s.name, s.productCount, s.due])).toEqual([
      ["Crown's own product list", 12, false], ["Supplier A", 60, false], ["Supplier B", 155, false], ["Supplier C", 68, false], ["Supplier D", 86, false], ["Supplier E", 294, false],
    ]);
    const seen = (await call("GET", "/api/price-sources", surveyor)).json().sources[0];
    expect(seen).toHaveProperty("due");
    expect(seen).not.toHaveProperty("login");
  });

  it("adds, edits and removes one", async () => {
    const body = { name: "Heckmondwike", supplier: "Heckmondwike FB", type: "portal", schedule: "weekly", login: "Password manager" };
    expect((await call("POST", "/api/price-sources", surveyor, body)).statusCode).toBe(403);
    expect((await call("POST", "/api/price-sources", admin, { ...body, login: "password: abc" })).json().error.message).toMatch(/looks like a password/);
    expect((await call("POST", "/api/price-sources", admin, { ...body, name: "supplier a" })).statusCode).toBe(409);
    const made = (await call("POST", "/api/price-sources", admin, body)).json().source;
    expect(made).toMatchObject({ due: true, nextDue: null, login: "Password manager", productCount: 0 });
    await call("POST", `/api/price-sources/${made.id}/apply`, admin, { fileName: "h.xlsx", rows: [{ name: "Broadrib", finish: "carpet_tile", cost: 15.16 }] });
    const renamed = (await call("PUT", `/api/price-sources/${made.id}`, admin, { ...body, name: "Heck" })).json().source;
    expect(renamed).toMatchObject({ name: "Heck", due: false, productCount: 1, lastFile: "h.xlsx" });
    expect((await call("DELETE", `/api/price-sources/${made.id}`, admin)).json()).toEqual({ ok: true, removed: 1 });
    expect((await call("DELETE", `/api/price-sources/${(await source("Crown's own product list")).id}`, admin)).statusCode).toBe(409);
  });

  it("previews an upload, then changes only its own products, and undoes it", async () => {
    const s = await source("Crown's own product list"), before = await productsIn(s.name), others = await productsIn("Supplier B");
    const csv = "Product;Finish;Cost £ per m²;Supplier;Unit;Manufacturer\nGeneric Carpet Tile;Carpet Tiles;13,5;;;\nGeneric Carpet Tile;Carpet Tiles;9;;;\nNew one;Vinyl Tiles;\"£1,020.00\";;;Polyflor\nOdd;Paint;4;;;\nFree;Linoleum;ask;;;\nNosing;Nosing;20;;3.22m;\n".replace("13,5", "13.50");
    const read = (await upload(`/api/price-sources/${s.id}/upload`, admin, Buffer.from(csv), "prices.csv")).json();
    expect(read.rows.map((r: { name: string; cost: number; unit: string }) => [r.name, r.cost, r.unit])).toEqual([["Generic Carpet Tile", 13.5, "m2"], ["New one", 1020, "m2"], ["Nosing", 20, "3.22 m length"]]);
    expect(read.skipped.map((k: { where: string; why: string; raw?: unknown }) => [k.where, k.why, !!k.raw])).toEqual([["Row 3", "appears twice; the first one is used", false], ["Row 5", "finish not recognised", true], ["Row 6", "cost isn't a number", true]]);
    expect(read.diff).toMatchObject({ added: ["New one", "Nosing"], changed: [{ name: "Generic Carpet Tile", change: "Cost £12.00 → £13.50" }], same: 0 });
    expect(read.diff.removed).toHaveLength(11);
    expect(await productsIn(s.name)).toEqual(before);

    const rows = [...read.rows, { ...read.skipped[1].raw, name: "Odd", finish: "lvt" }];
    expect((await call("POST", `/api/price-sources/${s.id}/preview`, admin, { rows })).json().diff.added).toContain("Odd");
    expect((await call("POST", `/api/price-sources/${s.id}/apply`, surveyor, { fileName: "p", rows })).statusCode).toBe(403);
    const done = (await call("POST", `/api/price-sources/${s.id}/apply`, admin, { fileName: "prices.csv", rows })).json();
    expect(done.update).toMatchObject({ changed: 1, added: 3, removed: 11, by: "Admin" });
    const after = await productsIn(s.name);
    expect(after).toHaveLength(4);
    expect(after.find((p) => p.name === "Generic Carpet Tile")!.id).toBe(before.find((p) => p.name === "Generic Carpet Tile")!.id);
    expect(await productsIn("Supplier B")).toEqual(others);

    expect((await call("POST", `/api/price-sources/${s.id}/undo`, admin)).json().source).toMatchObject({ lastFile: "Crowns_own_product_list_template.xlsx", hasPrevious: false, productCount: 12 });
    expect(await productsIn(s.name)).toEqual(before);
    expect((await call("POST", `/api/price-sources/${s.id}/undo`, admin)).statusCode).toBe(409);
  });

  it("downloads a template that reads back without a difference", async () => {
    for (const s of await sources()) {
      const file = (await call("GET", `/api/price-sources/${s.id}/workbook`, admin)).rawPayload, read = (await upload(`/api/price-sources/${s.id}/upload`, admin, file)).json();
      expect(read.diff, s.name).toEqual({ added: [], changed: [], same: s.productCount, removed: [] });
    }
    expect((await call("GET", `/api/price-sources/${(await sources())[0]!.id}/workbook`, surveyor)).statusCode).toBe(403);
  });

  it("says how to lay out a list it can't read", async () => {
    const s = await source("Supplier C"), other = writeBook([{ name: "x", widths: [], rows: [["Range", "RRP"], ["a", 1]] }]);
    expect((await upload(`/api/price-sources/${s.id}/upload`, admin, other)).json().error.message).toMatch(/Product, Finish and Cost £ columns/);
    expect((await upload(`/api/price-sources/${s.id}/upload`, admin, Buffer.from("%PDF-"), "list.pdf")).json().error.message).toMatch(/isn't an Excel \(\.xlsx\) or CSV file/);
  });
});

describe("task rates", () => {
  it("applies a workbook as a new version, and goes back", async () => {
    const before = await activeRates(), file = (await call("GET", "/api/rate-books/active/workbook", admin)).rawPayload;
    const read = (await upload("/api/rate-books/import/workbook", admin, file)).json();
    expect(read.rows).toHaveLength(96);
    const same = (await call("POST", "/api/rate-books/import/preview", admin, { name: "r", rows: read.rows })).json();
    expect(same.counts).toMatchObject({ added: 0, removed: 0, same: 96, changed: 0 });

    const spare = before.find((r) => r.group === "SPECIALIST ADHESIVES")!.task;
    const without = read.rows.filter((r: Rate) => r.task !== spare && r.task !== "Weld Rod").map((r: Rate) => (r.task === "Uplift & Recycle" ? { ...r, cost: 99 } : r));
    const p = (await call("POST", "/api/rate-books/import/preview", admin, { name: "r", rows: without })).json();
    expect(p.needed).toEqual(["Weld Rod"]);
    expect(p.removed).toEqual([spare, "Weld Rod"].sort());
    expect((await call("POST", "/api/rate-books/import/apply", admin, { name: "r", rows: without })).statusCode).toBe(409);
    const rows = [...without, before.find((r) => r.task === "Weld Rod")];
    expect((await call("POST", "/api/rate-books/import/apply", surveyor, { name: "r", rows })).statusCode).toBe(403);
    expect((await call("POST", "/api/rate-books/import/apply", admin, { name: "april.xlsx", source: "april.xlsx", rows })).json().book).toMatchObject({ status: "active", version: 2 });
    expect((await activeRates()).find((r) => r.task === "Uplift & Recycle")!.cost).toBe(99);
    expect((await call("POST", "/api/rate-books/undo", admin, { book: (await call("GET", "/api/rate-books", admin)).json().previousId })).statusCode).toBe(409);
    expect((await call("POST", "/api/rate-books/undo", admin)).json()).toMatchObject({ book: { version: 1, status: "active" }, undone: { version: 2 } });
    expect(await activeRates()).toEqual(before);
    expect((await call("POST", "/api/rate-books/undo", admin)).statusCode).toBe(409);
  });

  it("keeps a task an unsent quote uses", async () => {
    const jobs = (await call("GET", "/api/jobs", admin)).json().jobs as { id: string; number: number }[], job = jobs.find((j) => j.number === 24120)!;
    const rates = await activeRates(), task = rates.find((r) => r.group === "SPECIALIST ADHESIVES")!.task;
    const room = { name: "Lounge", width: 3, length: 4, extras: [{ id: "x", task, quantity: 1 }] };
    expect((await call("POST", `/api/jobs/${job.id}/rooms`, admin, { data: room })).statusCode).toBe(201);
    const p = (await call("POST", "/api/rate-books/import/preview", admin, { name: "r", rows: rates.filter((r) => r.task !== task) })).json();
    expect(p.needed).toEqual([task]);
  });

  it("renames old tasks and gives rows to put right", async () => {
    const rate = (task: string, cost: string | number, category = "Labour") => [task, "m2", category, cost, "LABOUR", ""];
    const file = writeBook([{ name: "Rates", widths: [], rows: [["Task or material", "Unit", "Category", "Cost £", "Group", "Note"], rate("LVT - Install & Fit", 4), rate("Primer (5L)", 1), rate("Vinyl Floorcovering", 1), rate("Grinding", "tbc"), rate("Sanding", 2, "Paint")] }]);
    const read = (await upload("/api/rate-books/import/workbook", admin, file)).json();
    expect(read.rows.map((r: Rate) => r.task)).toEqual(["Vinyl Tiles - Install & Fit"]);
    expect(read.skipped.map((s: { name: string; raw?: { category: string; cost: number | null } }) => [s.name, s.raw && [s.raw.category, s.raw.cost]])).toEqual([
      ["Primer (5L)", undefined], ["Vinyl Floorcovering", undefined], ["Grinding", ["Labour", null]], ["Sanding", ["", 2]],
    ]);
    const old = "task,unit,category,cost,basis,group,note\nOld one,m2,Labour,5,sell,,\n", csv = (await upload("/api/rate-books/import/workbook", admin, Buffer.from(old), "old.csv")).json();
    expect(csv.rows).toMatchObject([{ task: "Old one", cost: 5, basis: "sell" }]);
    expect((await upload("/api/rate-books/import/workbook", admin, ratesWorkbook(csv.rows))).json().rows).toEqual(csv.rows);
    expect(ratesWorkbook([]).length).toBeGreaterThan(500);
    expect(productsWorkbook([], DEFAULT_MATERIALS).length).toBeGreaterThan(500);
  });
});

describe("client templates", () => {
  it("gives the fixed price room with its answers, and reads its own workbook back", async () => {
    const all = async () => (await call("GET", "/api/templates", surveyor)).json();
    const first = await all();
    expect(first.templates).toHaveLength(1);
    expect(first.templates[0]).toMatchObject({ name: "Example FM Std Prison Cell", ready: true, stairs: null, room: { Materials: 317.11, Labour: 381.84, Consumables: 134.56, Other: 24.85 }, details: { room: { ftype: "sheet_vinyl", latexAdj: 100, repairPct: 100, uplift: true }, stair: { asb: "clear" } } });
    expect((await call("GET", "/api/templates/workbook", surveyor)).statusCode).toBe(403);
    const file = (await call("GET", "/api/templates/workbook", admin)).rawPayload, url = "/api/templates/workbook";
    const read = (await upload(url, admin, file)).json();
    expect(read).toMatchObject({ applied: false, warnings: [], removed: [], items: [{ replaces: true, ready: true }] });
    expect((await upload(`${url}?apply=1`, surveyor, file)).statusCode).toBe(403);
    expect((await upload(`${url}?apply=1`, admin, file)).statusCode).toBe(200);
    expect((await all()).templates).toEqual(first.templates);
  });

  it("keeps a template that leaves the workbook for the jobs priced from it", async () => {
    const { templates: [cell] } = (await call("GET", "/api/templates", admin)).json(), job = (await call("POST", "/api/jobs", admin, { clientName: "Prison" })).json();
    await call("PATCH", `/api/jobs/${job.id}`, admin, { pricing: { basis: "fixed", templateId: cell.id } });
    const file = writeBook([{ name: "a", widths: [], rows: [
      ["Template name", "Ward"], ["Client", "NHS"], ["Field", "Room", "Stairway"], ["Fixed price – Labour (£)", 100, 50], ["Waste (%)", 0.1], ["New nosings", "Yes", "Yes"], ["New floor finish", "Lino"],
      ["Task or material", "For", "Quantity"], ["Labour - Subcontractor Charges - per m2", "Room", "Floor area"], ["Weld Rod", "Room", 1],
    ] }]);
    const r = (await upload("/api/templates/workbook?apply=1", admin, file)).json();
    expect(r.removed).toEqual(["Example FM Std Prison Cell"]);
    expect(r.items[0]).toMatchObject({ name: "Ward", room: { Labour: 100 }, stairs: { Labour: 50 }, details: { room: { waste: 10 }, stair: { nosing: true }, tasks: [{ per: "area", qty: 0, for: "room" }] } });
    expect(r.warnings).toHaveLength(4);
    const now = (await call("GET", "/api/templates", admin)).json();
    expect(now.templates.map((t: { name: string }) => t.name)).toEqual(["Ward"]);
    expect(now.retired).toEqual([cell]);
    expect((await call("POST", "/api/templates/undo", admin)).statusCode).toBe(200);
    const back = (await call("GET", "/api/templates", admin)).json();
    expect(back.templates).toEqual([cell]);
    expect(back.retired).toEqual([]);
  });

  it("reads the client price lists back, with the same identifiers", async () => {
    const list = async () => (await call("GET", "/api/library/pricelists", surveyor)).json().data.lists, before = await list();
    expect(before[0].items).toHaveLength(28);
    const file = (await call("GET", "/api/price-lists/workbook", admin)).rawPayload;
    expect((await upload("/api/price-lists/workbook", admin, file)).json()).toMatchObject({ warnings: [], removed: [], items: [{ count: 28, replaces: true, rebate: 0 }] });
    expect((await upload("/api/price-lists/workbook?apply=1", admin, file)).json().applied).toBe(true);
    expect(await list()).toEqual(before);
    const bad = writeBook([{ name: "L", widths: [], rows: [["Client", "Acme"], ["Rebate %", 5], ["Code", "Description", "Unit", "Agreed price", "Material cost", "Waste %", "SurveyPad use", "Floor finish type"],
      ["1", "Cove", "m2", 4, "", "", "Cove skirting"], ["2", "Floor", "m2", 4, 2, 0.05, "Floor finish (supply and fit)", "Lino"], ["3", "Floor", "sqm", 4, 2, 0.05, "floor", "Linoleum"], ["4", "No price", "m2", ""]] }]);
    const r = (await upload("/api/price-lists/workbook?apply=1", admin, bad)).json();
    expect(r.warnings).toHaveLength(3);
    expect(r.warnings[0]).toBe("Acme price list: 1: Cove skirting can't be priced per m² (use m), so it was left out.");
    expect((await list())[0]).toMatchObject({ client: "Acme", rebate: 5, items: [{ code: "3", unit: "m2", waste: 5, ftype: "linoleum" }] });
    await call("POST", "/api/library/pricelists/undo", admin);
    expect(await list()).toEqual(before);
  });
});
