import { DEFAULT_MATERIALS, FINISH, baseFinish, baseMaterial, isLatexRate, AUTOMATIC_TASKS, r2, type Material, type Rate, type Room, type Settings } from "@surveypad/engine";
import type { Product } from "../../types";

/*
 * Choosing a product: the same one sold by several suppliers is offered once, at its best price, and the maker comes from
 * the price list or from a brand known in its name.
 */

export const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const MAKERS: [string, RegExp][] = [
  ["Polyflor", /polyflor|expona|polysafe|forest fx/], ["Forbo", /forbo|marmoleum|eternal|coral\b|flotex|allura/], ["Altro", /altro/], ["Tarkett", /tarkett|iq granit|safetred/],
  ["Gerflor", /gerflor|taraflex|creation \d/], ["Karndean", /karndean|van gogh|da vinci|art select/], ["Amtico", /amtico/], ["Interface", /interface|heuga/],
  ["Heckmondwike", /heckmondwike|broadrib|hippo/], ["Burmatex", /burmatex|tivoli/], ["Milliken", /milliken/], ["Desso", /desso/], ["Paragon", /paragon/], ["Modulyss", /modulyss/],
  ["IVC", /\bivc\b|moduleo/], ["Nora", /\bnora\b|noraplan/], ["Kährs", /k(a|ä)hrs/], ["Quick-Step", /quick-?step/], ["Egger", /egger/], ["Cloud 9", /cloud 9/],
  ["Duralay", /duralay/], ["Ball & Young", /ball (&|and) young/],
];
export function makerOf(p: Product): string {
  if (p.maker) return p.maker;
  for (const text of [p.name, p.supplier, p.source]) {
    const found = MAKERS.find(([, re]) => re.test((text ?? "").toLowerCase()));
    if (found) return found[0];
  }
  return "Other";
}
/** The product name written on the room: the maker first when it isn't in the name already. */
export function productText(p: Product): string {
  const m = makerOf(p);
  return m !== "Other" && m !== "Crown" && !p.name.toLowerCase().includes(m.toLowerCase()) ? `${m} ${p.name}` : p.name;
}

/** A nosing is sold each, by the metre, or by the length supplied ("3.22 m length"). */
export function nosingUnit(p: Product): { unit: "each" | "m" | "len"; length: number | null } {
  const length = /^([\d.]+) ?m length/.exec(p.unit);
  return length ? { unit: "len", length: Number(length[1]) } : { unit: /^(m|lm|metre)$/i.test(p.unit) ? "m" : "each", length: null };
}
export function nosingPrice(p: Product): string {
  const { unit, length } = nosingUnit(p);
  return unit === "m" ? "per m" : unit === "len" ? `per ${length!.toFixed(2)} m length` : "each";
}

const sameProduct = (p: Product, nosing: boolean) => `${p.finish}|${nosing ? p.unit : "m2"}|` + p.name.toLowerCase().replace(/×/g, "x").replace(/(\d)\s*x\s*(?=\d)/g, "$1x")
  .replace(/(\d)\s+(cm|mm|m)\b/g, "$1$2").replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ");

/** One product offered, with the identifiers of every supplier's copy of it. */
export interface Offer extends Product { ids: string[]; suppliers: number }
export function cheapest(list: Product[], nosing = false): Offer[] {
  const groups = new Map<string, Product[]>();
  for (const p of list) {
    const k = sameProduct(p, nosing), g = groups.get(k);
    if (g) g.push(p); else groups.set(k, [p]);
  }
  return [...groups.values()].map((g) => ({
    ...g.reduce((a, b) => (b.cost < a.cost ? b : a)), ids: g.map((p) => p.id), suppliers: new Set(g.map((p) => (p.supplier || p.source).toLowerCase())).size,
  })).sort((a, b) => byName(a.name, b.name));
}
export const cheapNote = (p: Offer) => (p.suppliers > 1 ? ` · cheapest of ${p.suppliers} suppliers` : "");
/** The same product at a lower price from someone else. */
export function cheaperThan(offers: Offer[], products: Product[], id: string | null): Offer | null {
  const mine = products.find((p) => p.id === id), best = mine && offers.find((o) => o.ids.includes(mine.id));
  return best && best.id !== mine.id && best.cost < mine.cost ? best : null;
}

/* ------------------------------------------------------------------ finishes */

export const finishKey = (r: Room) => r.material || r.finish;
export const finishChoices = (items: Material[]) => items.filter((m) => baseFinish(items, m.key));
export const ofFinish = (products: Product[], key: string) => products.filter((p) => p.finish === key);
export const ofBase = (products: Product[], items: Material[], base: "underlay" | "nosing") => products.filter((p) => baseMaterial(items, p.finish) === base);

const NO_STOCK = { stock: null, stockSeen: "" } as const;
export const withProduct = (r: Room, p: Product | undefined): Room =>
  (p ? { ...r, ...NO_STOCK, productId: p.id, product: productText(p).slice(0, 250), rate: p.cost } : { ...r, ...NO_STOCK, productId: null });

/** Another floor finish: its own fixing, skirting and waste. A product typed by hand stays; a listed one is replaced. */
export function withFinish(r: Room, key: string, items: Material[], products: Product[]): { room: Room; kept: Product | null | undefined } {
  const finish = baseFinish(items, key) ?? "carpet_tile", info = FINISH[finish], first = ofFinish(products, key)[0];
  const next: Room = {
    ...r, ...NO_STOCK, finish, material: key === finish ? "" : key, materialName: items.find((m) => m.key === key)?.name === info.label ? "" : items.find((m) => m.key === key)?.name ?? "",
    specialistAdhesive: false, specialistAdhesiveTask: "", cove: !!info.coved && r.kind === "room",
    sitOn: !!info.canSkirt && r.sitOn, setIn: !!info.canSkirt && r.setIn, wastePct: info.waste, wasteManual: false, wasteOnBare: false,
    underlay: !!info.underlay, ...(info.underlay && !r.underlayRate ? firstUnderlay(products, items) : {}),
  };
  const typed = !r.productId && !r.stock && (r.product.trim() !== "" || r.rate !== null);
  return typed ? { room: next, kept: first ?? null } : { room: first ? withProduct(next, first) : { ...next, productId: null, product: "", rate: null }, kept: undefined };
}
export function firstUnderlay(products: Product[], items: Material[]): Pick<Room, "underlayId" | "underlayName" | "underlayRate"> {
  const p = ofBase(products, items, "underlay")[0];
  return p ? { underlayId: p.id, underlayName: p.name.slice(0, 200), underlayRate: p.cost } : { underlayId: null, underlayName: "Cloud 9 Contract 8mm PU underlay", underlayRate: 5.19 };
}
export const materialsOf = (data: { items: Material[] } | null | undefined) => data?.items ?? DEFAULT_MATERIALS;

/* -------------------------------------------------------------------- rates */

const STANDARD_LATEX = new Set(Object.values(FINISH).map((f) => f.latex)), AUTOMATIC = new Set(AUTOMATIC_TASKS);
export const isSpecialistAdhesive = (r: Rate) => /^SPECIALIST ADHESIVES/i.test(r.group) && r.cost !== null;
/** Tasks offered to add by hand: not what SurveyPad adds itself, nor what replaces a standard product on steps 4 and 5. */
export const canAdd = (r: Rate) => !isSpecialistAdhesive(r) && !(isLatexRate(r) && !STANDARD_LATEX.has(r.task)) && !AUTOMATIC.has(r.task);
/** What a unit costs Crown: a price charged to the client is worked back from the margin. */
export const unitCost = (r: Rate | undefined, margins: Settings["margins"] | undefined) =>
  (!r || r.cost === null ? 0 : r.basis === "sell" ? r2(r.cost * (1 - (margins?.[r.category] ?? 0) / 100)) : r2(r.cost));
export const sentence = (s: string) => { const t = (s || "Other").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

/* -------------------------------------------------------------------- stock */

export interface StockItem { id?: string; name: string; ftype: string; qty: number; price?: number | "" | null; warehouse?: string }
/** How alike two words are, from 0 to 1 (edit distance over the longer one). */
function alike(a: string, b: string): number {
  if (!a || !b) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}
function likeness(said: string, option: string): number {
  const a = said.replace(/ /g, ""), b = option.replace(/ /g, ""), long = said.split(" ").filter((w) => w.length > 2), words = option.split(" ");
  let part = 0;
  for (let i = 0; i + a.length <= b.length; i++) part = Math.max(part, alike(a, b.slice(i, i + a.length)));
  const each = long.length ? long.reduce((t, w) => t + Math.max(...words.map((o) => alike(w, o))), 0) / long.length : 0;
  return Math.max(alike(a, b), part * 0.95, each * 0.9);
}
/** Warehouse stock close to the product chosen, with enough left for the room. */
export function stockOffers(items: StockItem[], product: Product | undefined, key: string, need: number): StockItem[] {
  if (!product || !(need > 0)) return [];
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), want = plain(product.name);
  return items.filter((x) => x.ftype === key && Number(x.qty) >= need)
    .map((x) => ({ x, score: Math.max(likeness(want, plain(x.name)), likeness(plain(x.name), want)) })).sort((a, b) => b.score - a.score).slice(0, 5).map((o) => o.x);
}
export const stockKey = (x: StockItem) => (x.id || x.name).slice(0, 120);
