import { createDb, databaseUrl } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { buildApp } from "./app.js";
import { devMailer, type Deps } from "./lib/deps.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
const secret = process.env.SURVEYPAD_JWT_SECRET ?? "dev-secret-change-me";
if (secret === "dev-secret-change-me") console.warn("SURVEYPAD_JWT_SECRET is not set: using the development secret");

const { db, pool } = createDb(databaseUrl());
if (process.env.SURVEYPAD_AUTO_MIGRATE !== "0") await runMigrations(db);

const deps: Deps = { db, secret, mailer: devMailer, now: () => new Date() };
const app = buildApp({ deps });

try {
  await app.listen({ port, host });
  console.log(`SurveyPad API listening on http://${host}:${port}`);
} catch (err) {
  console.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
