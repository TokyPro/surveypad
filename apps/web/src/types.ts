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
  sla: Sla;
  roomCount?: number;
  revision?: { id: string; revisionNo: number; status: string; totals: Totals } | null;
  revisionCount?: number;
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
  sent: { at: string; byName: string; deliveredTo: string } | null;
  accepted: { at: string; byName: string } | null;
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
  rooms: Record<string, unknown>[];
  revisions: Revision[];
  currentRevision: Revision | null;
  history: HistoryEntry[];
  branchName: string | null;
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

export const money = (v: number | null | undefined) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : `£${v.toFixed(2)}`;

export const STATUS_LABEL: Record<string, string> = {
  requested: "Demandé", scheduled: "Planifié", surveyed: "Relevé fait", quoted: "Chiffré", sent: "Envoyé", accepted: "Accepté", closed: "Clôturé", cancelled: "Annulé",
};
