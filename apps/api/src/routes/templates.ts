import type { FastifyInstance, FastifyRequest } from "fastify";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { fixedPricesSchema, templateDetailsSchema, type FixedPrices, type TemplateDetails } from "@surveypad/engine";
import { library, roomTemplates } from "../db/schema.js";
import type { Tx } from "../db/client.js";
import { canManageRates } from "../lib/access.js";
import { writeAudit } from "../lib/audit.js";
import { getRates } from "../lib/domain.js";
import { templateSchema } from "../lib/dto.js";
import { forbidden, notFound, parse } from "../lib/errors.js";
import { getLibrary, getMaterials, saveLibrary, undoLibrary } from "../lib/library.js";
import { pricingChoices } from "../lib/rate-books.js";
import { uploadedBook } from "../lib/upload.js";
import { hasPrice, normName, sortByLabel, templatesOf, templatesWorkbook, type FixedTemplate } from "../lib/workbook.js";
import { attachment, XLSX_TYPE } from "../lib/xlsx.js";
import type { Deps } from "../lib/deps.js";

type Row = typeof roomTemplates.$inferSelect;
/** The `room` column holds the prices the engine reads and, next to them, the rest of the template. */
interface Stored extends FixedPrices { details?: TemplateDetails; retired?: boolean }
const stored = (t: Pick<FixedTemplate, "room" | "details">): Stored => ({ ...t.room, details: t.details });
const isRetired = (r: Row) => !!(r.room as Stored).retired;

function dto(r: Row) {
  const room = fixedPricesSchema.parse(r.room);
  return {
    id: r.id, name: r.name, client: r.client, room, stairs: r.stairs as FixedPrices | null, createdAt: r.createdAt,
    /** False until its rooms have a fixed price: it can't be chosen on a job before that. */
    ready: hasPrice(room), details: templateDetailsSchema.parse((r.room as Stored).details ?? {}),
  };
}

/** The templates of the last workbook, kept in the library so that the upload can be undone. */
const savedSchema = z.object({ templates: z.array(z.object({ id: z.string(), name: z.string(), client: z.string(), room: z.record(z.string(), z.unknown()), stairs: fixedPricesSchema.nullable() })) });
type Saved = z.output<typeof savedSchema>["templates"][number];
const saved = (r: Row): Saved => ({ id: r.id, name: r.name, client: r.client, room: r.room as Record<string, unknown>, stairs: r.stairs as FixedPrices | null });

/** Puts exactly these templates in use. One that leaves stays, out of sight, while a job is priced from it. */
async function replaceTemplates(tx: Tx, userId: string, next: Saved[]) {
  const before = await tx.select().from(roomTemplates), keep = new Set(next.map((t) => t.id)), used = new Set((await pricingChoices(tx)).map((p) => p.templateId));
  const gone = before.filter((r) => !keep.has(r.id) && !isRetired(r)), drop = gone.filter((r) => !used.has(r.id)).map((r) => r.id);
  if (drop.length) await tx.delete(roomTemplates).where(inArray(roomTemplates.id, drop));
  for (const r of gone) if (used.has(r.id)) await tx.update(roomTemplates).set({ room: { ...(r.room as object), retired: true } }).where(eq(roomTemplates.id, r.id));
  for (const t of next)
    await tx.insert(roomTemplates).values({ ...t, createdBy: userId }).onConflictDoUpdate({ target: roomTemplates.id, set: { name: t.name, client: t.client, room: t.room, stairs: t.stairs } });
}

export function registerTemplateRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };
  const admin = (req: FastifyRequest) => {
    if (!canManageRates(req.user!)) throw forbidden("Only an administrator can manage fixed prices");
    return req.user!;
  };
  const active = async () => sortByLabel((await db.select().from(roomTemplates).orderBy(asc(roomTemplates.name))).filter((r) => !isRetired(r)));
  const upload = async () => {
    const row = await getLibrary(db, "fixed");
    return row ? { fileName: row.fileName, byName: row.updatedByName, at: row.updatedAt, hasPrevious: row.previous !== null } : null;
  };

  app.get("/api/templates", auth, async () => {
    const rows = await db.select().from(roomTemplates);
    return {
      templates: sortByLabel(rows.filter((r) => !isRetired(r))).map(dto),
      /** No longer offered, but the jobs that chose them are still priced from them. */
      retired: rows.filter(isRetired).map(dto),
      upload: await upload(),
    };
  });

  app.get("/api/templates/workbook", auth, async (req, reply) => {
    admin(req);
    const list = (await active()).map((r): FixedTemplate => dto(r));
    return reply.type(XLSX_TYPE).header("Content-Disposition", attachment("fixed-price-room-templates.xlsx")).send(templatesWorkbook(list, await getMaterials(db)));
  });

  /** Without `apply` it only says what the workbook holds. With it, the workbook replaces every template. */
  app.post("/api/templates/workbook", auth, async (req) => {
    const user = admin(req), { apply } = parse(z.object({ apply: z.literal("1").optional() }), req.query);
    const { book, name } = await uploadedBook(req), { items, warnings } = templatesOf(book, await getMaterials(db), await getRates(db)), before = await active();
    const known = new Map(before.map((r) => [normName(r.name), r])), names = new Set(items.map((t) => normName(t.name)));
    if (apply) await db.transaction(async (tx) => {
      const current = await tx.select().from(roomTemplates), ids = new Map(current.map((r) => [normName(r.name), r.id]));
      for (const r of current) if (!isRetired(r)) ids.set(normName(r.name), r.id);
      const next = items.map((t): Saved => ({ id: ids.get(normName(t.name)) ?? crypto.randomUUID(), name: t.name, client: t.client, room: { ...stored(t) }, stairs: t.stairs }));
      // What the undo brings back is what is in use now, templates added by hand included.
      const now = { templates: before.map(saved) };
      await tx.insert(library).values({ kind: "fixed", data: now }).onConflictDoUpdate({ target: library.kind, set: { data: now } });
      await saveLibrary(tx, user, "fixed", { templates: next }, name, deps.now());
      await replaceTemplates(tx, user.id, next);
    });
    return {
      fileName: name, warnings, applied: !!apply,
      items: items.map((t) => ({ ...t, ready: hasPrice(t.room), replaces: known.has(normName(t.name)) })),
      removed: before.filter((r) => !names.has(normName(r.name))).map((r) => r.name),
    };
  });

  app.post("/api/templates/undo", auth, async (req) => {
    const user = admin(req);
    await db.transaction(async (tx) => replaceTemplates(tx, user.id, savedSchema.parse((await undoLibrary(tx, user, "fixed")).data).templates));
    return { ok: true };
  });

  app.post("/api/templates", auth, async (req, reply) => {
    const user = admin(req);
    const body = parse(templateSchema, req.body);
    const [row] = await db.insert(roomTemplates).values({
      name: body.name, client: body.client, room: body.room, stairs: body.stairs, createdBy: user.id,
    }).returning();
    await writeAudit(db, user, "template.created", "template", row!.id, null, { name: body.name });
    reply.code(201);
    return { template: dto(row!) };
  });

  app.delete("/api/templates/:id", auth, async (req) => {
    const user = admin(req);
    const { id } = req.params as { id: string };
    const [row] = await db.select().from(roomTemplates).where(eq(roomTemplates.id, id)).limit(1);
    if (!row) throw notFound("Template not found");
    await db.transaction(async (tx) => {
      const used = (await pricingChoices(tx)).some((p) => p.templateId === id);
      if (used) await tx.update(roomTemplates).set({ room: { ...(row.room as object), retired: true } }).where(eq(roomTemplates.id, id));
      else await tx.delete(roomTemplates).where(eq(roomTemplates.id, id));
      await writeAudit(tx, user, "template.deleted", "template", id, null, { name: row.name });
    });
    return { ok: true };
  });
}
