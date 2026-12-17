import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { count } from "drizzle-orm";
import { AUTOMATIC_TASKS, DEFAULT_SETTINGS, type Category } from "@surveypad/engine";
import { bankHolidays, branches, rateBooks, rateItems, settings, users } from "./schema.js";
import { createDb, databaseUrl } from "./client.js";
import { runMigrations } from "./migrate.js";
import { hashPassword } from "../lib/password.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const LABOUR = /Install|Uplift|Apply|Fix |Cut |Remove|Move|Trim|Handling/;

const REGION_KEYS: Record<string, "england_wales" | "scotland" | "northern_ireland"> = {
  "england-and-wales": "england_wales",
  scotland: "scotland",
  "northern-ireland": "northern_ireland",
};

export async function seed(db: ReturnType<typeof createDb>["db"], options: { password?: string; log?: (m: string) => void } = {}) {
  const log = options.log ?? (() => {});
  const password = options.password ?? process.env.SEED_PASSWORD ?? "surveypad-demo";

  // Bank holidays: official list from gov.uk, all regions and years published.
  const holidaysFile = path.join(here, "data", "bank-holidays.json");
  const raw = JSON.parse(readFileSync(holidaysFile, "utf8")) as Record<string, { events: { title: string; date: string }[] }>;
  const rows = Object.entries(raw).flatMap(([key, division]) =>
    REGION_KEYS[key] ? division.events.map((e) => ({ region: REGION_KEYS[key]!, day: e.date, name: e.title })) : [],
  );
  if (rows.length) {
    await db.insert(bankHolidays).values(rows).onConflictDoNothing();
    log(`bank holidays: ${rows.length} dates`);
  }

  const [branchCount] = await db.select({ n: count() }).from(branches);
  if (Number(branchCount?.n ?? 0) === 0) {
    await db.insert(branches).values([{ name: "South" }, { name: "North" }]);
    log("branches: South, North");
  }
  const allBranches = await db.select().from(branches);
  const south = allBranches.find((b) => b.name === "South")!;
  const north = allBranches.find((b) => b.name === "North")!;

  const [userCount] = await db.select({ n: count() }).from(users);
  if (Number(userCount?.n ?? 0) === 0) {
    const hash = await hashPassword(password);
    await db.insert(users).values([
      { email: "admin@surveypad.local", name: "Ava Admin", role: "admin", branchId: south.id, passwordHash: hash },
      { email: "manager@surveypad.local", name: "Mia Manager", role: "manager", branchId: south.id, passwordHash: hash },
      { email: "surveyor@surveypad.local", name: "Sam Surveyor", role: "surveyor", branchId: south.id, passwordHash: hash },
      { email: "surveyor2@surveypad.local", name: "Sid Surveyor", role: "surveyor", branchId: north.id, passwordHash: hash },
    ]);
    log(`users created (password: ${password})`);
  }

  const [bookCount] = await db.select({ n: count() }).from(rateBooks);
  if (Number(bookCount?.n ?? 0) === 0) {
    let bookId = "";
    await db.transaction(async (tx) => {
      const [book] = await tx.insert(rateBooks).values({
        name: "Demo rate book", version: 1, status: "active", source: "Seed data: placeholder costs, replace with Crown's rate book", activatedAt: new Date(),
      }).returning();
      bookId = book!.id;
      await tx.insert(rateItems).values(AUTOMATIC_TASKS.map((task) => {
        const labour = LABOUR.test(task);
        const category: Category = labour ? "Labour" : "Consumables";
        return { rateBookId: bookId, task, unit: "m2", category, cost: (labour ? 5 : 2).toFixed(2), basis: "cost", groupName: "", note: "" };
      }));
    });
    log(`rate book: ${AUTOMATIC_TASKS.length} tasks`);
  }

  const [settingsCount] = await db.select({ n: count() }).from(settings);
  if (Number(settingsCount?.n ?? 0) === 0) {
    await db.insert(settings).values({ data: DEFAULT_SETTINGS });
    log("settings: defaults");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { db, pool } = createDb(databaseUrl());
  await runMigrations(db);
  await seed(db, { log: console.log });
  await pool.end();
}
