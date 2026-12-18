// Netlify build: database migrations, optional demo data, then the interface.
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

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

// The API function, bundled here rather than by Netlify: Netlify leaves every package outside the bundle, and the
// functions runtime cannot require() the ES-module-only dependencies of Fastify. pdfkit reads its fonts from disk
// and pg has an optional native driver, so both stay real packages (external_node_modules in netlify.toml).
console.log("> esbuild netlify/api.mts");
await build({
  entryPoints: ["netlify/api.mts"],
  outfile: "netlify/functions/api.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["pdfkit", "pg", "pg-native"],
  // Bundled CommonJS code still calls require() for Node built-ins.
  banner: { js: 'import { createRequire as __cr } from "node:module";\nconst require = __cr(import.meta.url);' },
  logLevel: "warning",
});
