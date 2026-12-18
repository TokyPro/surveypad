import type { Finish, Obstacle } from "./schema.js";

export const LATEX_CARPET = "Latex 3mm Smoothing Compound for Carpet / Carpet Tile";
export const LATEX_VINYL = "Latex 3mm Smoothing Compound for Vinyl / Linoleum / Vinyl Tiles";
export const GRIPPER = "Wood Gripper / Concrete Gripper (per 1.52m strip)";
export const THRESHOLD = "Threshold Cover Strip (per 2.7m strip)";
export const MOVE_FURNITURE = "Move Furniture or Appliances";
export const TACKIFIER = "Tackifier Adhesive for Loose Lay Carpet Tiles or Vinyl Tiles";

export interface FinishInfo {
  label: string; colour: string; waste: number; fit: string; stairFit?: string; adhesive?: string; latex: string;
  weld?: boolean; coved?: boolean; underlay?: boolean; canCove?: boolean; canSkirt?: boolean;
  unit: { tile: [number, number] } | { roll: number };
}
const fit = (n: string) => ({ fit: `${n} - Install & Fit`, stairFit: `${n} - Install & Fit on Stairway` });
export const FINISH: Record<Finish, FinishInfo> = {
  carpet_tile: { label: "Carpet Tiles", colour: "#5F67C4", waste: 5, ...fit("Carpet Tiles"), adhesive: "Carpet Tile Adhesive", latex: LATEX_CARPET, unit: { tile: [0.5, 0.5] } },
  broadloom: { label: "Broadloom Carpet", colour: "#965AA6", waste: 10, ...fit("Broadloom Carpet & Underlay"), adhesive: "Carpet Adhesive", latex: LATEX_CARPET, underlay: true, unit: { roll: 4 } },
  safety_vinyl: { label: "Safety Vinyl", colour: "#23968B", waste: 10, ...fit("Vinyl"), adhesive: "Vinyl Adhesive", latex: LATEX_VINYL, weld: true, coved: true, canCove: true, canSkirt: true, unit: { roll: 2 } },
  sheet_vinyl: { label: "Sheet Vinyl", colour: "#4C93C2", waste: 10, ...fit("Vinyl"), adhesive: "Vinyl Adhesive", latex: LATEX_VINYL, weld: true, canCove: true, canSkirt: true, unit: { roll: 2 } },
  linoleum: { label: "Linoleum", colour: "#7A8F3A", waste: 10, ...fit("Linoleum"), adhesive: "Lino Adhesive", latex: LATEX_VINYL, weld: true, canCove: true, canSkirt: true, unit: { roll: 2 } },
  lvt: { label: "Vinyl Tiles", colour: "#B98739", waste: 7, ...fit("Vinyl Tiles"), adhesive: "Vinyl Adhesive", latex: LATEX_VINYL, canSkirt: true, unit: { tile: [0.914, 0.152] } },
  timber: { label: "Timber / Laminate", colour: "#8D6236", waste: 8, ...fit("Timber / Laminate"), adhesive: "Timber / Laminate Adhesive", latex: LATEX_CARPET, unit: { tile: [1.2, 0.19] } },
  matting: { label: "Entrance Matting", colour: "#6E7479", waste: 5, fit: "Entrance Matting - Install & Fit", latex: LATEX_CARPET, unit: { roll: 2 } },
  rubber: { label: "Rubber / Sports", colour: "#46535C", waste: 7, ...fit("Rubber / Sports"), adhesive: "Rubber / Sports Floor Adhesive", latex: LATEX_VINYL, unit: { tile: [1, 1] } },
  loose_lay: { label: "Loose Lay Tiles", colour: "#C2674A", waste: 5, ...fit("Loose Lay Tiles"), latex: LATEX_VINYL, unit: { tile: [0.5, 0.5] } },
};

export const OBSTACLE: Record<Obstacle, { label: string; task: string | null }> = {
  radiator: { label: "Radiators", task: "Cut around radiator or pipework" },
  pipework: { label: "Pipework", task: "Cut around radiator or pipework" },
  wc: { label: "WCs", task: "Remove & Reinstate WC's" },
  furniture: { label: "Fixed furniture", task: "Cut around fixed furniture" },
  floorbox: { label: "Floor Box / Grommetts", task: "Floor Box / Grommetts - Install & Fit" },
  ramp: { label: "Threshold or level change", task: "PVC Ramp Edge Floor Height Transition Strip" },
  access: { label: "Access issue", task: "Restricted access allowance" },
  other: { label: "Other obstacle", task: null },
};

/** Every task the engine adds by itself. A rate book missing one of these can't price every survey. */
export const AUTOMATIC_TASKS: string[] = [...new Set([
  ...Object.values(FINISH).flatMap((f) => [f.fit, f.stairFit, f.adhesive, f.latex]),
  ...Object.values(OBSTACLE).map((o) => o.task),
  GRIPPER, THRESHOLD, MOVE_FURNITURE, TACKIFIER,
  "Weld Rod", "Uplift & Recycle", "Waste Handling", "Uplift Treads, Risers, Nosings & Recycle", "Waste Disposal & Recycling",
  "Apply Smoothing Compound to Subfloor", "Primer (subfloor sealant)", "Apply DPM", "Epoxy resin DPM membrane (F77)",
  "Fix Plywood 6mm & Feather to Repair Subfloor", "Fix Plywood 6mm to Stair Treads and Risers", "Plywood - 6mm for Subfloor", "Ring Shank Nails for Plywood",
  "Skirting - Install Cap & Cove", "Cove Former", "Capping Strip",
  "Skirting - Install Sit-On PVC", "Sit-On Skirting - So100", "Skirting - Install Set-In", "Set-In Skirting - Si100",
  "Threshold Strip / Door plate - Install & Fit", "Trimming a Door (trim bottom to fit floor height)", "Clip Top - Doors - Install & Fit",
  "Stair Treads & Risers - Install & Fit - Carpet or Carpet Tile", "Adhesive Treads & Risers",
  "Stair Nosings - Install & Fit", "Stair Nosings Adhesive", "Stair Edge Angles (for open end of step) - Install & Fit",
].filter((t): t is string => !!t))].sort();
