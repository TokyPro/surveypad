import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDb, databaseUrl } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { buildApp } from "./app.js";
import { devMailer, smtpMailer, type Deps } from "./lib/deps.js";
import { diskStorage } from "./lib/storage.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
const secret = process.env.SURVEYPAD_JWT_SECRET ?? "dev-secret-change-me";
if (secret === "dev-secret-change-me") console.warn("SURVEYPAD_JWT_SECRET is not set: using the development secret");

const { db, pool } = createDb(databaseUrl());
if (process.env.SURVEYPAD_AUTO_MIGRATE !== "0") await runMigrations(db);

const smtpUrl = process.env.SMTP_URL, mailFrom = process.env.MAIL_FROM;
if (smtpUrl && !mailFrom) throw new Error("MAIL_FROM is required when SMTP_URL is set");
if (!smtpUrl) console.warn("SMTP_URL is not set: quotes are recorded but no e-mail leaves the server");

const deps: Deps = { db, secret, mailer: smtpUrl ? smtpMailer(smtpUrl, mailFrom!) : devMailer, storage: diskStorage(), now: () => new Date() };
const webDir = fileURLToPath(new URL("../../web/dist", import.meta.url));
const app = buildApp({ deps, logger: { level: "warn" }, webDir: existsSync(webDir) ? webDir : undefined });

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
