import type { FastifyInstance } from "fastify";
import { settingsSchema } from "@surveypad/engine";
import { settings as settingsTable } from "../db/schema.js";
import { canManageRates } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { forbidden, parse } from "../lib/errors.js";
import { getSettings } from "../lib/domain.js";
import type { Deps } from "../lib/deps.js";

export function registerSettingsRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };

  app.get("/api/settings", auth, async () => ({ settings: await getSettings(db) }));

  app.put("/api/settings", auth, async (req) => {
    const user = req.user!;
    if (!canManageRates(user)) throw forbidden("Only an administrator can change pricing settings");
    const data = parse(settingsSchema, req.body);
    const now = deps.now();
    await db.transaction(async (tx) => {
      await tx.insert(settingsTable).values({ data, effectiveFrom: now, createdBy: user.id });
      await writeAudit(tx, user, "settings.updated", "settings", "current", null, { data });
    });
    return { settings: await getSettings(db) };
  });
}
