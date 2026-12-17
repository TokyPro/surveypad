import { relations, sql } from "drizzle-orm";
import {
  bigserial, boolean, date, index, integer, jsonb, numeric, pgEnum, pgSequence, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["surveyor", "manager", "admin"]);
export const jobStatus = pgEnum("job_status", ["requested", "scheduled", "surveyed", "quoted", "sent", "accepted", "closed", "cancelled"]);
export const siteRegion = pgEnum("site_region", ["england_wales", "scotland", "northern_ireland"]);
export const rateBookStatus = pgEnum("rate_book_status", ["draft", "active", "archived"]);
export const revisionStatus = pgEnum("revision_status", ["draft", "sent", "accepted", "superseded"]);

/** Job numbers come from the database, so two tablets can never create the same one. */
export const jobNumberSeq = pgSequence("job_number_seq", { startWith: 1001 });

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });

export const branches = pgTable("branches", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: userRole("role").notNull().default("surveyor"),
  branchId: uuid("branch_id").references(() => branches.id),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull().unique().default(sql`nextval('job_number_seq')`),
    clientName: text("client_name").notNull(),
    clientContact: text("client_contact").notNull().default(""),
    clientEmail: text("client_email").notNull().default(""),
    clientRef: text("client_ref").notNull().default(""),
    siteName: text("site_name").notNull().default(""),
    siteAddress: text("site_address").notNull().default(""),
    sitePostcode: text("site_postcode").notNull().default(""),
    region: siteRegion("region").notNull().default("england_wales"),
    /** Prisons and other secure sites: no photographs, paper sheets only. */
    secureSite: boolean("secure_site").notNull().default(false),
    surveyorId: uuid("surveyor_id").references(() => users.id),
    branchId: uuid("branch_id").references(() => branches.id),
    status: jobStatus("status").notNull().default("requested"),
    pricing: jsonb("pricing").notNull().default({}),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    surveyedAt: timestamp("surveyed_at", { withTimezone: true }),
    /** Set when a room changes after the survey was completed: it has to be validated again. */
    surveyDirty: boolean("survey_dirty").notNull().default(false),
    firstSentAt: timestamp("first_sent_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    accessNotes: text("access_notes").notNull().default(""),
    notes: text("notes").notNull().default(""),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("jobs_surveyor_idx").on(t.surveyorId), index("jobs_branch_idx").on(t.branchId)],
);

export const jobStatusHistory = pgTable("job_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  status: jobStatus("status").notNull(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  byId: uuid("by_id").references(() => users.id),
  byName: text("by_name").notNull().default(""),
  note: text("note").notNull().default(""),
});

/**
 * A room is always read and priced as one document (the engine takes the whole Room), so it is stored
 * as JSONB with a version number for conflict detection rather than spread over four tables.
 */
export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey(),
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    data: jsonb("data").notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("rooms_job_idx").on(t.jobId)],
);

export const rateBooks = pgTable("rate_books", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  version: integer("version").notNull(),
  status: rateBookStatus("status").notNull().default("draft"),
  source: text("source").notNull().default(""),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
});

export const rateItems = pgTable(
  "rate_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rateBookId: uuid("rate_book_id").notNull().references(() => rateBooks.id, { onDelete: "cascade" }),
    task: text("task").notNull(),
    unit: text("unit").notNull().default("m2"),
    category: text("category").notNull(),
    cost: money("cost"),
    basis: text("basis").notNull().default("cost"),
    groupName: text("group_name").notNull().default(""),
    note: text("note").notNull().default(""),
  },
  (t) => [uniqueIndex("rate_items_book_task_idx").on(t.rateBookId, t.task)],
);

export const roomTemplates = pgTable("room_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  client: text("client").notNull().default(""),
  room: jsonb("room").notNull(),
  stairs: jsonb("stairs"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

export const quoteRevisions = pgTable(
  "quote_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    revisionNo: integer("revision_no").notNull(),
    status: revisionStatus("status").notNull().default("draft"),
    engineVersion: text("engine_version").notNull().default(""),
    pricing: jsonb("pricing").notNull(),
    settings: jsonb("settings").notNull(),
    lines: jsonb("lines").notNull(),
    roomSummaries: jsonb("room_summaries").notNull().default([]),
    costing: jsonb("costing").notNull(),
    totals: jsonb("totals").notNull(),
    missing: jsonb("missing").notNull().default([]),
    warnings: jsonb("warnings").notNull().default([]),
    /** Rates already fixed by an earlier revision: a new revision keeps them for the tasks already priced. */
    pinnedRates: jsonb("pinned_rates").notNull().default({}),
    /** Fingerprint of the rooms the revision was priced from: a send is refused if the survey changed since. */
    surveyHash: text("survey_hash").notNull().default(""),
    /** Copy of the survey (rooms and job details) taken when the revision is sent. */
    surveySnapshot: jsonb("survey_snapshot"),
    approvedById: uuid("approved_by_id").references(() => users.id),
    approvedByName: text("approved_by_name").notNull().default(""),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedContributionPct: money("approved_contribution_pct"),
    approvedTotal: money("approved_total"),
    amendmentReason: text("amendment_reason").notNull().default(""),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentByName: text("sent_by_name").notNull().default(""),
    deliveredTo: text("delivered_to").notNull().default(""),
    delivery: jsonb("delivery"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedByName: text("accepted_by_name").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("quote_revisions_job_no_idx").on(t.jobId, t.revisionNo)],
);

/** Settings are versioned: changing a setting never rewrites history. The current one is the latest effective row. */
export const settings = pgTable("settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  data: jsonb("data").notNull(),
  effectiveFrom: timestamp("effective_from", { withTimezone: true }).defaultNow().notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

export const bankHolidays = pgTable(
  "bank_holidays",
  {
    region: siteRegion("region").notNull(),
    day: date("day").notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.region, t.day] })],
);

/** Append-only: the API only ever inserts into this table. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    userId: uuid("user_id").references(() => users.id),
    userName: text("user_name").notNull().default(""),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull().default(""),
    jobId: uuid("job_id"),
    detail: jsonb("detail").notNull().default({}),
  },
  (t) => [index("audit_log_job_idx").on(t.jobId)],
);

/** Documents and e-mails waiting to leave the system. Until Microsoft Graph is connected, the dev mailer writes here. */
export const outbox = pgTable("outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  revisionId: uuid("revision_id").references(() => quoteRevisions.id, { onDelete: "cascade" }),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("pending"),
  error: text("error").notNull().default(""),
  createdAt: createdAt(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

export const jobsRelations = relations(jobs, ({ many }) => ({ rooms: many(rooms), revisions: many(quoteRevisions) }));
