// Netlify build: database migrations, optional demo data, then the interface.
import { spawnSync } from "node:child_process";

const run = (...args) => {
  console.log(`> npm ${args.join(" ")}`);
  const r = spawnSync("npm", args, { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!process.env.DATABASE_URL && !process.env.NETLIFY_DATABASE_URL) {
  console.error("DATABASE_URL (or NETLIFY_DATABASE_URL from Netlify DB) must be set: the API needs PostgreSQL.");
  process.exit(1);
}
if (!process.env.SURVEYPAD_JWT_SECRET) {
  console.error("SURVEYPAD_JWT_SECRET must be set: it signs the sessions.");
  process.exit(1);
}

run("run", "db:migrate");
// Adds only what is missing; the demo passwords are public, so leave this off once real users are in.
if (process.env.SURVEYPAD_SEED_DEMO === "1") run("run", "db:seed");
run("run", "build");
