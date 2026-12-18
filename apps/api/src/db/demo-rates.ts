import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { DEFAULT_MATERIALS, priceListSchema, templateDetailsSchema, type PriceList, type TemplateDetails } from "@surveypad/engine";
import { priceListsSchema, stockSchema, type Stock } from "../lib/library.js";
import { library, priceSources, products, roomTemplates } from "./schema.js";
import type { Db } from "./client.js";

interface Data {
  stock: Stock["items"];
  priceLists: PriceList[];
  template: { name: string; details: TemplateDetails };
  suppliers: { name: string; type: string; file: string }[];
}
const OWN = "Crown's own product list", BY = "SurveyPad";

/** Price sources, materials, warehouse stock, client price lists and the answers of the fixed price room. Every price is made up. */
export async function seedRatesLibrary(db: Db, log: (m: string) => void) {
  const data = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "rates-library.json"), "utf8")) as Data;
  const now = new Date(), have = new Set((await db.select({ name: priceSources.name, builtIn: priceSources.builtIn }).from(priceSources)).flatMap((s) => [s.name, ...(s.builtIn ? [OWN] : [])]));
  const counts = new Map<string, number>();
  for (const p of await db.select({ source: products.source }).from(products)) counts.set(p.source, (counts.get(p.source) ?? 0) + 1);
  const list = [
    { name: OWN, supplier: "", type: "excel", file: "Crowns_own_product_list_template.xlsx", builtIn: true, notes: "Products Crown keeps in its own spreadsheet. Download the template to see or edit them." },
    ...data.suppliers.map((s) => ({ ...s, supplier: s.name, builtIn: false, notes: "" })),
  ].filter((s) => !have.has(s.name));
  if (list.length) await db.insert(priceSources).values(list.map(({ file, ...s }, i) => ({
    ...s, lastAt: now, lastByName: BY, lastFile: file, createdAt: new Date(now.getTime() + i),
    previous: { owner: "", login: "", products: null, history: [{ at: now.toISOString(), by: BY, file, changed: 0, added: counts.get(s.name) ?? 0, removed: 0 }] },
  }))).onConflictDoNothing();
  log(`price sources: ${list.length} added`);

  const [template] = await db.select().from(roomTemplates).where(eq(roomTemplates.name, data.template.name)).limit(1);
  if (template && !(template.room as { details?: unknown }).details)
    await db.update(roomTemplates).set({ room: { ...(template.room as object), details: templateDetailsSchema.parse(data.template.details) } }).where(eq(roomTemplates.id, template.id));
  const templates = await db.select().from(roomTemplates);

  const added = await db.insert(library).values([
    { kind: "materials", data: { items: DEFAULT_MATERIALS }, updatedByName: BY },
    { kind: "stock", data: stockSchema.parse({ sample: true, items: data.stock }), updatedByName: BY },
    { kind: "pricelists", data: priceListsSchema.parse({ lists: data.priceLists.map((l) => priceListSchema.parse(l)) }), fileName: "client-price-lists.xlsx", updatedByName: BY },
    { kind: "fixed", data: { templates: templates.map(({ createdBy: _b, createdAt: _a, ...t }) => t) }, fileName: "fixed-price-room-templates.xlsx", updatedByName: BY },
  ]).onConflictDoNothing().returning({ kind: library.kind });
  log(`rates library: ${added.map((a) => a.kind).join(", ") || "nothing to add"}`);
}
