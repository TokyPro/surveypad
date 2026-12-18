import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { count } from "drizzle-orm";
import { AUTOMATIC_TASKS, DEFAULT_SETTINGS, type Category } from "@surveypad/engine";
import { bankHolidays, branches, rateBooks, rateItems, settings, users } from "./schema.js";
import type { Db } from "./client.js";
import { hashPassword } from "../lib/password.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const LABOUR = /Install|Uplift|Apply|Fix |Cut |Remove|Move|Trim|Handling/;

const REGION_KEYS: Record<string, "england_wales" | "scotland" | "northern_ireland"> = {
  "england-and-wales": "england_wales",
  scotland: "scotland",
  "northern-ireland": "northern_ireland",
};

/** Bank holidays: official list from gov.uk, all regions and years published. */
export async function seedBankHolidays(db: Db, log: (m: string) => void) {
  const raw = JSON.parse(readFileSync(path.join(here, "data", "bank-holidays.json"), "utf8")) as Record<string, { events: { title: string; date: string }[] }>;
  const rows = Object.entries(raw).flatMap(([key, division]) =>
    REGION_KEYS[key] ? division.events.map((e) => ({ region: REGION_KEYS[key]!, day: e.date, name: e.title })) : [],
  );
  await db.insert(bankHolidays).values(rows).onConflictDoNothing();
  log(`bank holidays: ${rows.length} dates`);
}

/** A small neutral set for the tests. `npm run db:seed` loads the demo data instead: see demo.ts. */
export async function seed(db: Db, options: { password?: string; log?: (m: string) => void } = {}) {
  const log = options.log ?? (() => {});
  const password = options.password ?? process.env.SEED_PASSWORD ?? "surveypad-demo";

  await seedBankHolidays(db, log);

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
