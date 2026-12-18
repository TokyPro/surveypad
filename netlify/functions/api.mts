import type { Config } from "@netlify/functions";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../apps/api/src/app.js";
import { createDb, databaseUrl } from "../../apps/api/src/db/client.js";
import { devMailer, smtpMailer, type Deps } from "../../apps/api/src/lib/deps.js";
import { blobStorage } from "../../apps/api/src/lib/storage.js";

/*
 * The whole API as one Netlify function. Fastify is built once per instance and requests go through `inject`,
 * so the routes run exactly as on a server. Migrations run at build time (scripts/netlify-build.mjs), not here.
 */

let app: Promise<FastifyInstance> | undefined;

function start(): Promise<FastifyInstance> {
  // Secure session cookie: the site is served over HTTPS.
  process.env.NODE_ENV ??= "production";
  const secret = process.env.SURVEYPAD_JWT_SECRET;
  if (!secret) throw new Error("SURVEYPAD_JWT_SECRET must be set in the Netlify environment variables");
  const smtpUrl = process.env.SMTP_URL, mailFrom = process.env.MAIL_FROM;
  if (smtpUrl && !mailFrom) throw new Error("MAIL_FROM is required when SMTP_URL is set");
  // Few connections per instance: each function instance has its own pool. Use a pooled database URL.
  const { db } = createDb(databaseUrl(), Number(process.env.DB_POOL_MAX ?? 3));
  const deps: Deps = { db, secret, mailer: smtpUrl ? smtpMailer(smtpUrl, mailFrom!) : devMailer, storage: blobStorage(), now: () => new Date() };
  const instance = buildApp({ deps, logger: { level: "warn" } });
  return Promise.resolve(instance.ready()).then(() => instance);
}

export default async (req: Request): Promise<Response> => {
  try {
    app ??= start();
  } catch (err) {
    console.error(err);
    return Response.json({ error: { code: "not_configured", message: (err as Error).message, details: null } }, { status: 500 });
  }
  let fastify: FastifyInstance;
  try {
    fastify = await app;
  } catch (err) {
    app = undefined;
    console.error(err);
    return Response.json({ error: { code: "internal_error", message: "The server could not start", details: null } }, { status: 500 });
  }

  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => { headers[key] = value; });
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.from(await req.arrayBuffer());

  const res = await fastify.inject({ method: req.method as "GET", url: url.pathname + url.search, headers, ...(body?.length ? { payload: body } : {}) });

  const out = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined || key === "content-length" || key === "transfer-encoding" || key === "connection") continue;
    for (const v of Array.isArray(value) ? value : [value]) out.append(key, String(v));
  }
  const noBody = req.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304;
  return new Response(noBody ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers: out });
};

export const config: Config = { path: "/api/*" };
