import type { FastifyInstance } from "fastify";
import { asc, eq } from "drizzle-orm";
import { branches, users } from "../db/schema.js";
import { canManageUsers } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { branchSchema, userCreateSchema, userPatchSchema } from "../lib/dto.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import { hashPassword } from "../lib/password.js";
import type { Deps } from "../lib/deps.js";

const userDto = (u: typeof users.$inferSelect) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, branchId: u.branchId, active: u.active, createdAt: u.createdAt,
});

export function registerAdminRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/users", auth, async (req) => {
    const user = req.user!;
    const rows = user.role === "manager"
      ? await db.select().from(users).where(eq(users.branchId, user.branchId!)).orderBy(asc(users.name))
      : await db.select().from(users).orderBy(asc(users.name));
    return { users: rows.map(userDto) };
  });

  app.post("/api/users", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can create accounts");
    const body = parse(userCreateSchema, req.body);
    const [existing] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    if (existing) throw conflict("email_taken", "An account already exists with this e-mail");
    if (body.branchId) {
      const [b] = await db.select().from(branches).where(eq(branches.id, body.branchId)).limit(1);
      if (!b) throw notFound("Branch not found");
    }
    const [row] = await db.insert(users).values({
      email: body.email, name: body.name, role: body.role, branchId: body.branchId, passwordHash: await hashPassword(body.password),
    }).returning();
    await writeAudit(db, user, "user.created", "user", row!.id, null, { email: body.email, role: body.role });
    reply.code(201);
    return { user: userDto(row!) };
  });

  app.patch("/api/users/:id", auth, async (req) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can change accounts");
    const { id } = req.params as { id: string };
    const body = parse(userPatchSchema, req.body);
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!row) throw notFound("User not found");
    const update: Partial<typeof users.$inferInsert> = {};
    if (body.name !== undefined) update.name = body.name;
    if (body.role !== undefined) update.role = body.role;
    if (body.branchId !== undefined) update.branchId = body.branchId;
    if (body.active !== undefined) update.active = body.active;
    if (body.password !== undefined) update.passwordHash = await hashPassword(body.password);
    await db.update(users).set(update).where(eq(users.id, id));
    await writeAudit(db, user, "user.updated", "user", id, null, { fields: Object.keys(body) });
    const [fresh] = await db.select().from(users).where(eq(users.id, id));
    return { user: userDto(fresh!) };
  });

  app.get("/api/branches", auth, async () => {
    const rows = await db.select().from(branches).orderBy(asc(branches.name));
    return { branches: rows };
  });

  app.post("/api/branches", auth, async (req, reply) => {
    const user = req.user!;
    if (!canManageUsers(user)) throw forbidden("Only an administrator can create branches");
    const body = parse(branchSchema, req.body);
    const [existing] = await db.select().from(branches).where(eq(branches.name, body.name)).limit(1);
    if (existing) throw conflict("branch_exists", "A branch with this name already exists");
    const [row] = await db.insert(branches).values({ name: body.name }).returning();
    reply.code(201);
    return { branch: row };
  });
}
