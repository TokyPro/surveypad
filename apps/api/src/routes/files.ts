import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { files, rooms } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, idSchema, notFound, parse } from "../lib/errors.js";
import { currentRevision, listRevisions } from "../lib/domain.js";
import { imageType } from "../lib/storage.js";
import type { Deps } from "../lib/deps.js";
import { jobForUser, type JobRow } from "./jobs.js";

export function registerFileRoutes(app: FastifyInstance, deps: Deps) {
  const { db, storage } = deps;
  const auth = { preHandler: [app.authenticate] };

  const assertEditable = async (job: JobRow) => {
    if (["accepted", "closed", "cancelled"].includes(job.status)) throw conflict("job_locked", "This job is locked");
    const cur = currentRevision(await listRevisions(db, job.id));
    if (cur && cur.status !== "draft") throw conflict("use_amend", "The quote has already been sent: create a revision first");
  };

  /** The tablet names the photo, so sending it again after losing the signal doesn't create a second one. */
  app.put("/api/jobs/:id/photos/:photoId", auth, async (req) => {
    const user = req.user!;
    const { id, photoId } = req.params as { id: string; photoId: string };
    const { roomId, caption = "" } = req.query as { roomId?: string; caption?: string };
    parse(idSchema, photoId);
    const job = await jobForUser(deps, user, id, "edit");
    const [old] = await db.select().from(files).where(eq(files.id, photoId)).limit(1);
    if (old) {
      if (old.jobId !== id) throw notFound("Job not found");
      return { ok: true };
    }
    if (job.secureSite) throw forbidden("Photos are switched off for secure sites");
    await assertEditable(job);
    if (roomId) {
      const [room] = await db.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.id, parse(idSchema, roomId)), eq(rooms.jobId, id))).limit(1);
      if (!room) throw notFound("Room not found");
    }
    const upload = await req.file();
    const data = upload ? await upload.toBuffer() : null;
    const type = data && imageType(data);
    if (!data || !type) throw badRequest("not_an_image", "Send a JPEG, PNG or WebP photo");
    const storageKey = await storage.put("photos", type.ext, data);
    try {
      const added = await db.insert(files).values({
        id: photoId, jobId: id, roomId: roomId ?? null, caption: caption.slice(0, 300), mime: type.mime, size: data.length, storageKey, createdByName: user.name,
      }).onConflictDoNothing().returning({ id: files.id });
      if (!added.length) await storage.drop(storageKey);
      else await writeAudit(db, user, "photo.added", "photo", photoId, id, { roomId: roomId ?? null });
    } catch (e) {
      await storage.drop(storageKey);
      throw e;
    }
    return { ok: true };
  });

  app.get("/api/jobs/:id/photos/:photoId", auth, async (req, reply) => {
    const { id, photoId } = req.params as { id: string; photoId: string };
    await jobForUser(deps, req.user!, id);
    const [row] = await db.select().from(files).where(and(eq(files.id, parse(idSchema, photoId)), eq(files.jobId, id))).limit(1);
    if (!row) throw notFound("Photo not found");
    return reply.type(row.mime).header("Cache-Control", "private, no-store").send(await storage.get(row.storageKey));
  });

  app.delete("/api/jobs/:id/photos/:photoId", auth, async (req) => {
    const user = req.user!;
    const { id, photoId } = req.params as { id: string; photoId: string };
    const job = await jobForUser(deps, user, id, "edit");
    await assertEditable(job);
    const gone = await db.update(files).set({ removedAt: deps.now() })
      .where(and(eq(files.id, parse(idSchema, photoId)), eq(files.jobId, id))).returning({ id: files.id });
    if (gone.length) await writeAudit(db, user, "photo.removed", "photo", photoId, id);
    return { ok: true };
  });
}
