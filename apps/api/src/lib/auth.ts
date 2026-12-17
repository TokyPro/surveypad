import { SignJWT, jwtVerify } from "jose";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { users } from "../db/schema.js";
import type { Db } from "../db/client.js";
import { forbidden, unauthorized } from "./errors.js";
import type { AppUser, Role } from "../types.js";

export const SESSION_COOKIE = "sp_session";
const ISSUER = "surveypad";
const LIFETIME = "12h";

export interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
}

export const secretKey = (secret: string) => new TextEncoder().encode(secret);

export async function signSession(payload: TokenPayload, secret: string): Promise<string> {
  return new SignJWT({ email: payload.email, name: payload.name, role: payload.role, branchId: payload.branchId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(LIFETIME)
    .sign(secretKey(secret));
}

export async function verifySession(token: string, secret: string): Promise<TokenPayload> {
  const { payload } = await jwtVerify(token, secretKey(secret), { issuer: ISSUER, algorithms: ["HS256"] });
  return {
    sub: String(payload.sub),
    email: String(payload.email ?? ""),
    name: String(payload.name ?? ""),
    role: payload.role as Role,
    branchId: (payload.branchId as string | null) ?? null,
  };
}

/**
 * The session token carries the identity; the account is re-read on every request so a disabled user or a
 * changed role takes effect at once.
 */
export function registerAuth(app: FastifyInstance, db: Db, secret: string) {
  app.decorateRequest("user", null);
  app.decorate("authenticate", async (req) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith("Bearer ") ? header.slice(7) : null;
    const token = (req.cookies as Record<string, string | undefined>)[SESSION_COOKIE] ?? bearer;
    if (!token) throw unauthorized();
    let claims: TokenPayload;
    try {
      claims = await verifySession(token, secret);
    } catch {
      throw unauthorized("Session expired, sign in again");
    }
    const [row] = await db.select().from(users).where(eq(users.id, claims.sub)).limit(1);
    if (!row || !row.active) throw unauthorized("This account is disabled");
    req.user = { id: row.id, email: row.email, name: row.name, role: row.role, branchId: row.branchId };
  });
}

export function requireRole(user: AppUser | undefined, ...roles: Role[]): AppUser {
  if (!user) throw unauthorized();
  if (roles.length && !roles.includes(user.role)) throw forbidden();
  return user;
}
