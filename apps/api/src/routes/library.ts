import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { materialsSchema, type PriceList } from "@surveypad/engine";
import { canManageRates } from "../lib/access.js";
import { conflict, forbidden, notFound, parse } from "../lib/errors.js";
import { getRates } from "../lib/domain.js";
import { checkMaterials, getLibrary, getMaterials, getPriceLists, LIBRARY_KINDS, libraryDto, libraryMissing, librarySchema, saveLibrary, stockSchema, undoLibrary, type LibraryKind } from "../lib/library.js";
import { pricingChoices } from "../lib/rate-books.js";
import { uploadedBook } from "../lib/upload.js";
import { normName, priceListsOf, priceListsWorkbook, sortByLabel, stockOf, stockWorkbook } from "../lib/workbook.js";
import { attachment, XLSX_TYPE } from "../lib/xlsx.js";
import type { Deps } from "../lib/deps.js";

const bodySchema = z.object({
  data: z.unknown(),
  fileName: z.string().max(200).default(""),
  /** The `updatedAt` of the copy that was changed: refused when someone else saved in between. */
  basedOn: z.string().max(40).nullish(),
});

export function registerLibraryRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const auth = { preHandler: [app.authenticate] };
  const kindOf = (params: unknown): LibraryKind => {
    const kind = LIBRARY_KINDS.find((k) => k === (params as { kind: string }).kind);
    if (!kind) throw notFound("Document not found");
    return kind;
  };

  app.get("/api/library/:kind", auth, async (req) => {
    const row = await getLibrary(db, kindOf(req.params));
    if (!row) throw libraryMissing();
    return libraryDto(row);
  });

  app.put("/api/library/:kind", { ...auth, bodyLimit: 4 * 1024 * 1024 }, async (req) => {
    const user = req.user!, kind = kindOf(req.params);
    if (!canManageRates(user)) throw forbidden("Only an administrator can change this");
    const body = parse(bodySchema, req.body), data = parse(librarySchema(kind), body.data);
    return db.transaction(async (tx) => {
      const old = await getLibrary(tx, kind);
      if (body.basedOn && old && old.updatedAt.getTime() !== new Date(body.basedOn).getTime())
        throw conflict("changed_meanwhile", "Someone else changed this in the meantime. Their version has been loaded: make your change again.");
      if (kind === "materials") await checkMaterials(tx, materialsSchema.parse(data).items);
      return libraryDto(await saveLibrary(tx, user, kind, data, body.fileName, deps.now()));
    });
  });

  app.post("/api/library/:kind/undo", auth, async (req) => {
    const user = req.user!, kind = kindOf(req.params);
    if (!canManageRates(user)) throw forbidden("Only an administrator can change this");
    return db.transaction(async (tx) => {
      if (kind === "materials") {
        const previous = (await getLibrary(tx, kind))?.previous as { data: unknown } | null | undefined;
        if (previous) await checkMaterials(tx, materialsSchema.parse(previous.data).items);
      }
      return libraryDto(await undoLibrary(tx, user, kind));
    });
  });

  /* ---- the stock list and the client price lists as workbooks ---- */

  app.get("/api/stock/workbook", auth, async (req, reply) => {
    if (!canManageRates(req.user!)) throw forbidden("Only an administrator can download this");
    const row = await getLibrary(db, "stock"), items = row ? stockSchema.parse(row.data).items : [];
    return reply.type(XLSX_TYPE).header("Content-Disposition", attachment("surveypad-local-warehouse-stock.xlsx")).send(stockWorkbook(items, await getMaterials(db)));
  });

  /** Replaces the whole stock list. */
  app.post("/api/stock/workbook", auth, async (req) => {
    const user = req.user!;
    if (!canManageRates(user)) throw forbidden("Only an administrator can change this");
    const { book, name } = await uploadedBook(req), { items, skipped } = stockOf(book, await getMaterials(db));
    await db.transaction((tx) => saveLibrary(tx, user, "stock", stockSchema.parse({ sample: false, items }), name, deps.now()));
    return { fileName: name, count: items.length, skipped };
  });

  app.get("/api/price-lists/workbook", auth, async (req, reply) => {
    if (!canManageRates(req.user!)) throw forbidden("Only an administrator can download this");
    const lists = (await getPriceLists(db)).filter((l) => !l.retired);
    return reply.type(XLSX_TYPE).header("Content-Disposition", attachment("client-price-lists.xlsx")).send(priceListsWorkbook(lists, await getMaterials(db)));
  });

  /** Without `apply` it only says what the workbook holds. With it, the workbook replaces every price list. */
  app.post("/api/price-lists/workbook", auth, async (req) => {
    const user = req.user!, { apply } = parse(z.object({ apply: z.literal("1").optional() }), req.query);
    if (!canManageRates(user)) throw forbidden("Only an administrator can change this");
    const { book, name } = await uploadedBook(req), { items, warnings } = priceListsOf(book, await getMaterials(db), await getRates(db));
    const before = await getPriceLists(db), offered = before.filter((l) => !l.retired), names = new Set(items.map((l) => normName(l.name)));
    if (apply) await db.transaction(async (tx) => {
      const used = new Set((await pricingChoices(tx)).map((p) => p.priceListId));
      // A list already known by its name keeps its identifier, so jobs stay linked to it.
      const next: PriceList[] = sortByLabel(items.map((l) => ({ ...l, id: before.find((o) => normName(o.name) === normName(l.name))?.id ?? crypto.randomUUID() })));
      const kept = before.filter((l) => !names.has(normName(l.name)) && used.has(l.id)).map((l) => ({ ...l, retired: true }));
      await saveLibrary(tx, user, "pricelists", { lists: [...next, ...kept] }, name, deps.now());
    });
    return {
      fileName: name, warnings, applied: !!apply,
      items: items.map((l) => ({ name: l.name, client: l.client, rebate: l.rebate, count: l.items.length, replaces: offered.some((o) => normName(o.name) === normName(l.name)) })),
      removed: offered.filter((l) => !names.has(normName(l.name))).map((l) => l.name),
    };
  });
}
