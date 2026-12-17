import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { users } from "../db/schema.js";
import { SESSION_COOKIE, signSession } from "../lib/auth.js";
import { parse, unauthorized } from "../lib/errors.js";
import { loginSchema } from "../lib/dto.js";
import { verifyPassword } from "../lib/password.js";
import type { Deps } from "../lib/deps.js";
import type { AppUser } from "../types.js";

export function registerAuthRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  app.post("/api/auth/login", async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const [row] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    if (!row || !row.active || !(await verifyPassword(body.password, row.passwordHash))) {
      throw unauthorized("E-mail or password is not correct");
    }
    const token = await signSession(
      { sub: row.id, email: row.email, name: row.name, role: row.role, branchId: row.branchId },
      deps.secret,
    );
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production", maxAge: 12 * 3600,
    });
    const user: AppUser = { id: row.id, email: row.email, name: row.name, role: row.role, branchId: row.branchId };
    return { user, token };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", { preHandler: [app.authenticate] }, async (req) => ({ user: req.user }));
}
