import type { Room } from "@surveypad/engine";

export type VersionedRoom = Room & { version: number };
/** `meta` holds what the survey says about the picture: its tag, its pin on the plan, and what it prices. */
export interface Photo { id: string; roomId: string | null; kind: string; caption: string; meta: Record<string, unknown>; createdByName: string; createdAt: string }

export type Role = "surveyor" | "manager" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
  active: boolean;
}

export interface Sla {
  stage: "survey" | "quote" | "done" | "closed";
  due: string | null;
  state: "ok" | "risk" | "late" | "met" | "missed" | "none";
}

export interface JobSummary {
  id: string;
  number: number;
  clientName: string;
  clientContact: string;
  clientEmail: string;
  clientRef: string;
  framework: string;
  acumaticaQuote: string;
  contactPhone: string;
  siteType: string;
  /** Occupied during the works: "" = not known yet. */
  liveSite: "" | "yes" | "no";
  cameInBy: string;
  /** What the job's owner says about it, apart from where the quote stands. */
  jobState: JobState;
  sample: boolean;
  archivedAt: string | null;
  quoteFollow: Record<string, unknown>;
  siteName: string;
  siteAddress: string;
  sitePostcode: string;
  region: "england_wales" | "scotland" | "northern_ireland";
  secureSite: boolean;
  surveyorId: string | null;
  surveyorName: string | null;
  branchId: string | null;
  status: string;
  pricing: Record<string, unknown>;
  requestedAt: string;
  surveyedAt: string | null;
  surveyDirty: boolean;
  firstSentAt: string | null;
  acceptedAt: string | null;
  closedAt: string | null;
  accessNotes: string;
  notes: string;
  version: number;
  updatedAt: string;
  sla: Sla;
  roomCount?: number;
  revision?: { id: string; revisionNo: number; status: string; totals: Totals } | null;
  revisionCount?: number;
  /** What a survey without a quote yet comes to, before VAT. */
  soFar?: number | null;
}

export interface Totals {
  subtotal: number;
  vat: number;
  vatPct: number;
  reverseCharge: boolean;
  total: number;
  area: number;
}

export interface Line {
  roomId: string | null;
  room: string;
  task: string;
  product: string;
  note: string;
  category: "Materials" | "Labour" | "Consumables" | "Other";
  unit: string;
  quantity: number;
  wastePct: number;
  costRate: number;
  sellRate: number;
  cost: number;
  sell: number;
  kind: string;
  missingRate: boolean;
}

export interface Costing {
  categories: Record<string, { cost: number; sell: number }>;
  cost: number;
  sell: number;
  margin: number;
  jobCosts: number;
  grossProfit: number;
  rebate: number;
  employment: number;
  van: number;
  contribution: number;
  contributionPct: number;
  status: "on_target" | "below_target" | "approval_required";
  days: number;
  daysEstimated: boolean;
  fitters: number;
  fitterDays: number;
  labour: number;
  budget: { task: string; inventory: string; account: string; description: string; amount: number }[];
}

export interface Revision {
  id: string;
  revisionNo: number;
  status: "draft" | "sent" | "accepted" | "superseded";
  engineVersion: string;
  pricing: Record<string, unknown>;
  settings: Record<string, unknown>;
  lines: Line[];
  rooms: { id: string; name: string; count: number; area: number; sell: number; labourCost: number }[];
  costing: Costing;
  totals: Totals;
  missing: string[];
  warnings: string[];
  approval: { byName: string; at: string; contributionPct: number | null; total: number | null } | null;
  amendmentReason: string;
  sent: { at: string; byName: string; deliveredTo: string; delivery: { provider: string } | null } | null;
  accepted: { at: string; byName: string; method?: "verbal" | "email" | "portal"; poReceived?: boolean } | null;
  pinnedRates: Record<string, Rate>;
  /** The survey and the job as they were when the quote left. */
  surveySnapshot: { rooms: Room[]; job: { siteName: string; siteAddress: string; sitePostcode: string; clientName: string; acumaticaQuote?: string; surveyorName?: string } } | null;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  status: string;
  at: string;
  byName: string;
  note: string;
}

export interface JobDetail extends JobSummary {
  rooms: VersionedRoom[];
  photos: Photo[];
  revisions: Revision[];
  currentRevision: Revision | null;
  history: HistoryEntry[];
  branchName: string | null;
  /** Job Sheet and Stock Sheet entries. */
  sheets: Record<string, unknown>;
  /** The RAMS draft, once one was prepared. */
  rams: Record<string, unknown> | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  userName: string;
  action: string;
  entity: string;
  entityId: string;
  detail: Record<string, unknown>;
}

export interface RateBook {
  id: string;
  name: string;
  version: number;
  status: "draft" | "active" | "archived";
  source: string;
  itemCount?: number;
  createdAt: string;
  activatedAt: string | null;
  createdBy?: string | null;
}

export interface Rate {
  task: string;
  unit: string;
  category: "Materials" | "Labour" | "Consumables" | "Other";
  cost: number | null;
  basis: "cost" | "sell";
  group: string;
  note: string;
}

export interface Settings {
  margins: { Materials: number; Labour: number; Consumables: number; Other: number };
  vat: number;
  fitterDay: number;
  van: number;
  otherFitter: number;
  employerNi: number;
  pension: number;
  holiday: number;
  target: number;
  approval: number;
  surveyDays: number;
  quoteHours: number;
}

export interface SourceUpdate { at: string; by: string; file: string; changed: number; added: number; removed: number }
/** The last fields are only given to administrators. */
export interface PriceSource {
  id: string; name: string; supplier: string; type: "excel" | "pdf" | "portal"; covers: "products" | "rates"; schedule: "daily" | "weekly" | "monthly" | "manual"; builtIn: boolean; productCount: number;
  lastAt: string | null; lastByName: string; lastFile: string; nextDue: string | null; due: boolean; hasPrevious: boolean;
  link?: string; notes?: string; owner?: string; login?: string; history?: SourceUpdate[];
}
export interface Product { id: string; source: string; name: string; finish: string; cost: number; unit: string; supplier: string; maker: string }

export const FRAMEWORKS = [
  "Direct (no framework)", "Customer specific framework", "Crown Commercial Service (CCS)", "ESPO", "NEUPC", "NHS SBS", "Procurement for Housing", "Other Framework",
];
export const JOB_STATES = {
  active: "Active", complete: "Job complete", on_hold: "On hold", cancelled_client: "Cancelled by client", cancelled_crown: "Cancelled by Crown", lost: "Lost", duplicate: "Duplicate",
} as const;
export type JobState = keyof typeof JOB_STATES;
export const SITE_TYPES = [
  "Care home", "Government building", "Hospital or clinic", "Hotel", "Local authority", "MoD", "Prison or secure site (no phones or cameras)", "Retail and leisure", "School", "Social housing",
  "Student accommodation", "University", "Other",
];
export const jobNo = (n: number) => `J-${n}`;

export const money = (v: number | null | undefined) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : `£${v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const STATUS_LABEL: Record<string, string> = {
  requested: "Survey to do", scheduled: "Survey booked", surveyed: "Quote to do", quoted: "Quote priced", sent: "Quote sent", accepted: "Quote accepted", closed: "Closed", cancelled: "Cancelled",
};
