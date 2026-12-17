import { auditLog } from "../db/schema.js";
import type { Db } from "../db/client.js";
import type { AppUser } from "../types.js";

/** Anything that can insert: the pool-backed client or a transaction. */
export type Executor = Pick<Db, "insert">;

/** Every change writes one line here. The table is insert-only: nothing in the API updates or deletes it. */
export async function writeAudit(
  db: Executor,
  user: AppUser | null,
  action: string,
  entity: string,
  entityId: string,
  jobId: string | null = null,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await db.insert(auditLog).values({
    userId: user?.id ?? null,
    userName: user?.name ?? "system",
    action,
    entity,
    entityId,
    jobId,
    detail,
  });
}
