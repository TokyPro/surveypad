import type { FastifyInstance } from "fastify";
import { asc, eq } from "drizzle-orm";
import { roomTemplates } from "../db/schema.js";
import { canApprove } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { templateSchema } from "../lib/dto.js";
import { forbidden, notFound, parse } from "../lib/errors.js";
import type { Deps } from "../lib/deps.js";

export function registerTemplateRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/templates", auth, async () => {
    const rows = await db.select().from(roomTemplates).orderBy(asc(roomTemplates.name));
    return {
      templates: rows.map((t) => ({ id: t.id, name: t.name, client: t.client, room: t.room, stairs: t.stairs, createdAt: t.createdAt })),
    };
  });

  app.post("/api/templates", auth, async (req, reply) => {
    const user = req.user!;
    if (!canApprove(user)) throw forbidden("Only a manager or an administrator can manage fixed prices");
    const body = parse(templateSchema, req.body);
    const [row] = await db.insert(roomTemplates).values({
      name: body.name, client: body.client, room: body.room, stairs: body.stairs, createdBy: user.id,
    }).returning();
    await writeAudit(db, user, "template.created", "template", row!.id, null, { name: body.name });
    reply.code(201);
    return { template: { id: row!.id, name: row!.name, client: row!.client, room: row!.room, stairs: row!.stairs, createdAt: row!.createdAt } };
  });

  app.delete("/api/templates/:id", auth, async (req) => {
    const user = req.user!;
    if (!canApprove(user)) throw forbidden("Only a manager or an administrator can manage fixed prices");
    const { id } = req.params as { id: string };
    const [row] = await db.select().from(roomTemplates).where(eq(roomTemplates.id, id)).limit(1);
    if (!row) throw notFound("Template not found");
    await db.delete(roomTemplates).where(eq(roomTemplates.id, id));
    await writeAudit(db, user, "template.deleted", "template", id, null, { name: row.name });
    return { ok: true };
  });
}
