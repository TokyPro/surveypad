import { useQuery } from "@tanstack/react-query";
import { DEFAULT_MATERIALS, type Material } from "@surveypad/engine";
import { api, ApiError } from "./api";
import type { PriceSource, Product, Rate, RateBook, Settings } from "./types";

export function useActiveRates() {
  return useQuery({
    queryKey: ["active-rates"],
    queryFn: async () => {
      const books = await api<{ books: RateBook[] }>("/rate-books");
      const active = books.books.find((b) => b.status === "active");
      if (!active) return { book: null, rates: [] as Rate[] };
      const detail = await api<{ items: Rate[] }>(`/rate-books/${active.id}`);
      return { book: active, rates: detail.items };
    },
  });
}

export function useProducts() {
  return useQuery({ queryKey: ["products"], queryFn: () => api<{ products: Product[] }>("/products").then((r) => r.products) });
}

export function useSettings() {
  return useQuery({ queryKey: ["settings"], queryFn: () => api<{ settings: Settings }>("/settings").then((r) => r.settings) });
}

/** The materials document with its date, which a change sends back. Before anyone changed it, the built-in materials. */
export async function loadMaterials(): Promise<{ items: Material[]; updatedAt: string | null }> {
  try {
    const doc = await api<{ data: { items: Material[] }; updatedAt: string }>("/library/materials");
    return { items: doc.data.items, updatedAt: doc.updatedAt };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { items: DEFAULT_MATERIALS, updatedAt: null };
    throw err;
  }
}
/** The finishes and materials of the Materials table, under the names an administrator gave them (see `materialName` and `baseFinish` in the engine). */
export function useMaterials() {
  return useQuery({ queryKey: ["library", "materials"], queryFn: loadMaterials, select: (d) => d.items });
}

/** Suppliers' price lists and when they are due. `due` sources are the ones to mention on Jobs and SLAs. */
export function usePriceSources() {
  return useQuery({ queryKey: ["price-sources"], queryFn: () => api<{ sources: PriceSource[] }>("/price-sources").then((r) => r.sources) });
}
