import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { registerAuth } from "./lib/auth.js";
import { HttpError } from "./lib/errors.js";
import type { Deps } from "./lib/deps.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerQuoteRoutes } from "./routes/quotes.js";
import { registerRateRoutes } from "./routes/rates.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerTemplateRoutes } from "./routes/templates.js";
import { registerFileRoutes } from "./routes/files.js";
import { registerLibraryRoutes } from "./routes/library.js";
import { registerSheetRoutes } from "./routes/sheets.js";
import { registerRamsRoutes } from "./routes/rams.js";
import "./types.js";

export interface AppOptions {
  deps: Deps;
  logger?: boolean | { level: string };
  /** Folder of the built interface, served by the API when it is hosted as one application. */
  webDir?: string;
}

export function buildApp({ deps, logger = false, webDir }: AppOptions): FastifyInstance {
  const app = Fastify({ logger, trustProxy: true });
  app.register(cookie);
  app.register(cors, { origin: true, credentials: true });
  app.register(multipart, { limits: { files: 1, fileSize: 15 * 1024 * 1024 } });
  if (webDir) app.register(fastifyStatic, { root: webDir });
  registerAuth(app, deps.db, deps.secret);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details ?? null } });
    }
    // Drizzle wraps the PostgreSQL error, whose code is then on `cause`.
    const pgCode = (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    if (pgCode === "23505") {
      return reply.code(409).send({ error: { code: "duplicate", message: "This record already exists", details: null } });
    }
    if (pgCode === "22P02") {
      return reply.code(400).send({ error: { code: "bad_identifier", message: "Not a valid identifier", details: null } });
    }
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      const message = err instanceof Error ? err.message : "Bad request";
      return reply.code(statusCode).send({ error: { code: "bad_request", message, details: null } });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong on the server", details: null } });
  });

  app.get("/api/health", async () => ({ ok: true, name: "surveypad-api", time: deps.now().toISOString() }));

  registerAuthRoutes(app, deps);
  registerJobRoutes(app, deps);
  registerQuoteRoutes(app, deps);
  registerRateRoutes(app, deps);
  registerSettingsRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerTemplateRoutes(app, deps);
  registerFileRoutes(app, deps);
  registerLibraryRoutes(app, deps);
  registerSheetRoutes(app, deps);
  registerRamsRoutes(app, deps);

  app.setNotFoundHandler((req, reply) => {
    if (webDir && req.method === "GET" && !req.url.startsWith("/api") && req.headers.accept?.includes("text/html")) {
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ error: { code: "not_found", message: `No route for ${req.method} ${req.url}`, details: null } });
  });

  return app;
}
