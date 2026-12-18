import { DateTime } from "luxon";

/** Deadlines follow UK office time whatever the clock of the tablet or the server says. */
export const ZONE = "Europe/London";
export type Holidays = ReadonlySet<string>;

const isOff = (d: DateTime, hols: Holidays) => d.weekday > 5 || hols.has(d.toISODate()!);

export function addWorkingDays(from: Date, days: number, hols: Holidays): Date {
  let d = DateTime.fromJSDate(from, { zone: ZONE });
  for (let n = 0; n < days; ) { d = d.plus({ days: 1 }); if (!isOff(d, hols)) n++; }
  return d.toJSDate();
}
export function subWorkingDays(from: Date, days: number, hols: Holidays): Date {
  let d = DateTime.fromJSDate(from, { zone: ZONE });
  for (let n = 0; n < days; ) { d = d.minus({ days: 1 }); if (!isOff(d, hols)) n++; }
  return d.toJSDate();
}
/** The quote clock runs from the site visit; a deadline on a day off moves to the same time on the next working day. */
export function quoteDeadline(surveyed: Date, hours: number, hols: Holidays): Date {
  let d = DateTime.fromJSDate(surveyed, { zone: ZONE }).plus({ days: Math.floor(hours / 24) }).plus({ hours: hours % 24 });
  while (isOff(d, hols)) d = d.plus({ days: 1 });
  return d.toJSDate();
}

export interface SlaInput { requestedAt: Date; surveyedAt: Date | null; firstSentAt: Date | null; closed: boolean }
export interface Sla { stage: "survey" | "quote" | "done" | "closed"; due: Date | null; state: "ok" | "risk" | "late" | "met" | "missed" | "none" }

export function slaOf(j: SlaInput, s: { surveyDays: number; quoteHours: number }, hols: Holidays, now = new Date()): Sla {
  const surveyDue = addWorkingDays(j.requestedAt, s.surveyDays, hols);
  if (j.firstSentAt && j.surveyedAt) {
    const met = j.surveyedAt <= surveyDue && j.firstSentAt <= quoteDeadline(j.surveyedAt, s.quoteHours, hols);
    return { stage: j.closed ? "closed" : "done", due: null, state: met ? "met" : "missed" };
  }
  if (j.closed) return { stage: "closed", due: null, state: "none" };
  const due = j.surveyedAt ? quoteDeadline(j.surveyedAt, s.quoteHours, hols) : surveyDue;
  const left = due.getTime() - now.getTime(), warn = (j.surveyedAt ? 6 : 24) * 3600e3;
  return { stage: j.surveyedAt ? "quote" : "survey", due, state: left < 0 ? "late" : left < warn ? "risk" : "ok" };
}
