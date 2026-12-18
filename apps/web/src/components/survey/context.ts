import type { Material, PriceList, Pricing, Rate, Room, Settings } from "@surveypad/engine";
import type { Product } from "../../types";
import type { StockItem } from "./products";
import type { Template } from "./fixedTemplate";

/** What the steps of a room need besides the room itself. */
export interface SurveyContext {
  rates: Rate[];
  products: Product[];
  items: Material[];
  stock: StockItem[];
  settings: Settings | null;
  pricing: Pricing;
  template: Template | null;
  priceList: PriceList | null;
  /** Prison or secure site: no photos. */
  secure: boolean;
}
export interface StepProps { room: Room; onChange: (r: Room) => void; ctx: SurveyContext }
