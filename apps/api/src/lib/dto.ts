import { createHash } from "node:crypto";
import { z } from "zod";
import { CATEGORIES, fixedPricesSchema, pricingSchema, roomSchema } from "@surveypad/engine";
import type { Room } from "@surveypad/engine";

export const regionEnum = z.enum(["england_wales", "scotland", "northern_ireland"]);
export const roleEnum = z.enum(["surveyor", "manager", "admin"]);

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(3).max(200),
  password: z.string().min(1).max(200),
});

const when = z.iso.datetime({ offset: true });
/** What the new request and the job details forms both hold. */
const jobExtras = {
  contactPhone: z.string().trim().max(50),
  /** Only when the quotation goes to another address than the contact's: `clientEmail` is where it is sent. */
  contactEmail: z.string().trim().max(200),
  siteType: z.string().trim().max(100),
  liveSite: z.enum(["", "yes", "no"]),
  cameInBy: z.string().trim().max(100),
};
export const jobStateEnum = z.enum(["active", "complete", "on_hold", "cancelled_client", "cancelled_crown", "lost", "duplicate"]);

export const jobCreateSchema = z.object({
  contactPhone: jobExtras.contactPhone.default(""),
  siteType: jobExtras.siteType.default(""),
  liveSite: jobExtras.liveSite.default(""),
  cameInBy: jobExtras.cameInBy.default(""),
  requestedAt: when.optional(),
  clientName: z.string().trim().min(1).max(200),
  clientContact: z.string().max(200).default(""),
  clientEmail: z.string().trim().max(200).default(""),
  clientRef: z.string().max(100).default(""),
  framework: z.string().trim().max(100).default(""),
  siteName: z.string().max(200).default(""),
  siteAddress: z.string().max(500).default(""),
  sitePostcode: z.string().max(20).default(""),
  region: regionEnum.default("england_wales"),
  secureSite: z.boolean().default(false),
  surveyorId: z.string().uuid().nullable().default(null),
  accessNotes: z.string().max(4000).default(""),
  notes: z.string().max(4000).default(""),
});

export const jobPatchSchema = z.object({
  ...z.object(jobExtras).partial().shape,
  jobState: jobStateEnum.optional(),
  acuProject: z.string().trim().max(50).optional(),
  /** Dates are corrected by an administrator only, and never send or accept a quote. */
  requestedAt: when.optional(),
  surveyedAt: when.nullable().optional(),
  firstSentAt: when.nullable().optional(),
  acceptedAt: when.nullable().optional(),
  clientName: z.string().trim().min(1).max(200).optional(),
  clientContact: z.string().max(200).optional(),
  clientEmail: z.string().trim().max(200).optional(),
  clientRef: z.string().max(100).optional(),
  framework: z.string().trim().max(100).optional(),
  acumaticaQuote: z.string().trim().max(50).optional(),
  siteName: z.string().max(200).optional(),
  siteAddress: z.string().max(500).optional(),
  sitePostcode: z.string().max(20).optional(),
  region: regionEnum.optional(),
  secureSite: z.boolean().optional(),
  surveyorId: z.string().uuid().nullable().optional(),
  accessNotes: z.string().max(4000).optional(),
  notes: z.string().max(4000).optional(),
  pricing: pricingSchema.partial().optional(),
  version: z.number().int().min(1).optional(),
});

export const roomWriteSchema = z.object({
  data: roomSchema,
  /** 0 creates the room: a tablet without a network names its own rooms and sends them later. */
  version: z.number().int().min(0).optional(),
});

/** The site visit may be earlier than when the survey is finished off: the quote clock runs from the visit. */
export const surveyCompleteSchema = z.object({ visitedAt: z.iso.datetime({ offset: true }).optional() }).prefault({});
export const approveSchema =z.object({ note: z.string().max(1000).default("") }).prefault({});
export const amendSchema = z.object({ reason: z.string().max(1000).default("") }).prefault({});
export const acceptSchema = z.object({
  acceptedBy: z.string().trim().min(1).max(200).default(""),
  method: z.enum(["verbal", "email", "portal"]).optional(),
  poReceived: z.boolean().default(false),
}).prefault({});
/** "email" leaves from the server with the PDF attached; "hand" records a quote sent outside SurveyPad. */
export const sendSchema = z.object({
  by: z.enum(["email", "hand"]).default("email"),
  sentAt: z.iso.datetime({ offset: true }).optional(),
  acumaticaQuote: z.string().trim().max(50).optional(),
}).prefault({});

export const rateImportRowSchema = z.object({
  task: z.string().trim().min(1).max(200),
  unit: z.string().max(40).default("m2"),
  category: z.enum(CATEGORIES),
  cost: z.number().min(0).max(1_000_000).nullable(),
  basis: z.enum(["cost", "sell"]).default("cost"),
  group: z.string().max(200).default(""),
  note: z.string().max(1000).default(""),
});

export const rateImportSchema = z.object({
  name: z.string().trim().min(1).max(200),
  source: z.string().max(200).default(""),
  rows: z.array(rateImportRowSchema).min(1).max(2000),
});

export const templateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  client: z.string().max(200).default(""),
  room: fixedPricesSchema,
  stairs: fixedPricesSchema.nullable().default(null),
});

export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().min(3).max(200),
  name: z.string().trim().min(1).max(200),
  role: roleEnum,
  branchId: z.string().uuid().nullable().default(null),
  password: z.string().min(8).max(200),
});

export const userPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: roleEnum.optional(),
  branchId: z.string().uuid().nullable().optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
});

export const archiveSchema = z.object({ acuProject: z.string().trim().min(1).max(50), recordAttached: z.literal(true) });
export const auditQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(500).default(60) });
export const branchSchema = z.object({ name: z.string().trim().min(1).max(120) });

/** Fingerprint of the survey used to detect a room changed after its price was worked out. */
export function surveyHash(rooms: Room[], pricing: unknown): string {
  const sorted = [...rooms].sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify({ rooms: sorted, pricing })).digest("hex");
}