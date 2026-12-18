import type { JobDetail } from "./types";

export const JOB_TABS = [
  ["survey", "Site survey"], ["plan", "Plan"], ["pricing", "Pricing"], ["quote", "Customer quote"], ["sheets", "Job & Stock sheets"], ["rams", "RAMS"],
] as const;
export type JobTab = (typeof JOB_TABS)[number][0];
export interface Mark { state: "done" | "warn" | "info"; text: string }

/** Where the job stands, tab by tab, and the next step to take. */
export function stageMarks(j: JobDetail): Partial<Record<JobTab, Mark>> & { next?: JobTab } {
  const m: Partial<Record<JobTab, Mark>> & { next?: JobTab } = {}, rev = j.currentRevision;
  const sent = !!rev && ["sent", "accepted"].includes(rev.status), accepted = j.status === "accepted" || rev?.status === "accepted";
  const approval = rev?.status === "draft" && rev.costing.status === "approval_required" && rev.approval?.total !== rev.totals.total;
  if (j.surveyedAt) m.survey = j.surveyDirty ? { state: "warn", text: "changed" } : { state: "done", text: "" };
  if (sent) m.pricing = { state: "done", text: "" };
  else if (j.surveyedAt && rev?.missing.length) m.pricing = { state: "warn", text: "rates needed" };
  else if (j.surveyedAt && approval) m.pricing = { state: "warn", text: "needs approval" };
  if (accepted) m.quote = { state: "done", text: "accepted" };
  else if (sent) m.quote = { state: "info", text: "sent" };
  if (j.rams) m.rams = { state: "done", text: "drafted" };
  if (["closed", "cancelled"].includes(j.status)) return m;
  const external = (j.pricing as { basis?: string }).basis === "external";
  m.next = !j.surveyedAt || j.surveyDirty ? "survey" : !sent ? (m.pricing || !rev ? "pricing" : "quote") : !accepted ? "quote" : !j.rams ? "rams" : external ? undefined : "sheets";
  return m;
}
