import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  externalMissing, priceJob, pricingSchema, roomMissing, type Costing, type FixedPrices, type Line, type PriceList, type Priced, type Pricing, type Room, type RoomTemplate, type Settings,
} from "@surveypad/engine";
import { api, ApiError, useReachable } from "../../api";
import type { QueueItem } from "../../db";
import { useActiveRates, useSettings } from "../../hooks";
import { mergeRooms } from "../../sync";
import { jobNo, type JobDetail, type Revision, type VersionedRoom } from "../../types";
import { pushUndo } from "../../undo";

export const MAX_REVISIONS = 10;
export const percent = (v: number) => `${v.toFixed(1)}%`;
/** "17 Dec, 19:11" */
export const when = (t: string | number | Date | null | undefined) =>
  t ? new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
export const roomLabel = (r: { name: string; count: number }) => (r.count > 1 ? `${r.name} × ${r.count}` : r.name);
type Place = { siteName: string; siteAddress: string; sitePostcode: string };
const address = (j: Place) => [j.siteAddress, j.sitePostcode].filter(Boolean).join(", ");
/** The job's title is its project name, or the site address when it has none. */
export const projectName = (j: Place) => j.siteName.trim() || address(j);
export const siteLine = (j: Place) => (j.siteName.trim() ? address(j) : "");
export const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong");

/** What was priced and stored on a revision, in the shape the engine gives. */
export function pricedOf(rev: Revision): Priced {
  return {
    ...rev.totals, engineVersion: rev.engineVersion, lines: rev.lines as unknown as Line[], rooms: rev.rooms, costing: rev.costing as unknown as Costing,
    missing: rev.missing, warnings: rev.warnings,
  };
}

export interface FixedTemplate { id: string; name: string; client: string; room: FixedPrices; stairs: FixedPrices | null }

/** The figures that make a stored price differ from the one worked out here. */
const figures = (p: Priced) =>
  JSON.stringify([p.total, p.reverseCharge, p.costing.contribution.toFixed(2), p.costing.days, p.costing.fitters, p.lines.map((l) => [l.room, l.task, l.product, l.note, l.quantity, l.wastePct, l.cost, l.sell])]);

export interface JobPricing {
  job: JobDetail;
  rooms: VersionedRoom[];
  pricing: Pricing;
  settings: Settings;
  priced: Priced;
  revision: Revision | null;
  revisionNo: number;
  template: RoomTemplate | null;
  priceList: PriceList | null;
  /** Sent, accepted or closed: what is shown is what was sent and nothing can be changed. */
  locked: boolean;
  approved: boolean;
  /** What still stops the quote from leaving, in the surveyor's words. */
  blockers: string[];
  busy: boolean;
  error: string | null;
  setError: (e: string | null) => void;
  /** Saves pricing choices. What they were before can be put back with Undo. */
  save: (label: string, patch: Partial<Pricing>) => Promise<void>;
  /** Has the server price the job when its figures are missing or out of date. */
  ensurePriced: () => Promise<Revision>;
  /** Runs an action of the quote on the server, then reads the job again. False when it was refused. */
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}

/**
 * The price of a job. Until the quote is sent it is worked out here from the survey, so it follows every change at once; the
 * server works out the same figures by itself once the survey is complete, and its copy is the one that is approved and sent.
 */
export function usePricing(job: JobDetail, queue: QueueItem[], onChanged: () => void): JobPricing | null {
  const qc = useQueryClient(), online = useReachable(), rates = useActiveRates(), settings = useSettings();
  const pricing = useMemo(() => pricingSchema.parse(job.pricing), [job.pricing]);
  const templates = useQuery({
    queryKey: ["templates"], enabled: pricing.basis === "fixed",
    // A template or price list that is no longer offered still prices the jobs that chose it.
    queryFn: () => api<{ templates: FixedTemplate[]; retired: FixedTemplate[] }>("/templates").then((r) => [...r.templates, ...r.retired]),
  });
  const lists = useQuery({
    queryKey: ["library", "pricelists"], enabled: pricing.basis === "pricelist",
    queryFn: () => api<{ data: { lists: PriceList[] } }>("/library/pricelists").then((r) => r.data.lists, (err) => { if (err instanceof ApiError && err.status === 404) return []; throw err; }),
  });
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const saving = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), tried = useRef("");

  const rev = job.currentRevision, closed = ["accepted", "closed", "cancelled"].includes(job.status), locked = closed || (!!rev && rev.status !== "draft");
  const rooms = useMemo(() => (rev && rev.status !== "draft" ? job.rooms : mergeRooms(job.rooms, queue)), [job.rooms, queue, rev]);
  const template = templates.data?.find((t) => t.id === pricing.templateId) ?? null, priceList = lists.data?.find((l) => l.id === pricing.priceListId) ?? null;
  const loaded = !!settings.data && !!rates.data && (pricing.basis !== "fixed" || !templates.isPending) && (pricing.basis !== "pricelist" || !lists.isPending);
  const priced = useMemo(() => {
    if (rev && rev.status !== "draft") return pricedOf(rev);
    if (!loaded) return null;
    return priceJob({ rooms: rooms.map(({ version: _v, ...r }): Room => r), pricing, rates: rates.data!.rates, settings: settings.data!, template, priceList, pinnedRates: rev?.pinnedRates });
  }, [rev, loaded, rooms, pricing, rates.data, settings.data, template, priceList]);

  const refresh = async () => {
    onChanged();
    await qc.invalidateQueries({ queryKey: ["job", job.id] });
  };
  const price = async (): Promise<Revision> => {
    const { revision } = await api<{ revision: Revision }>(`/jobs/${job.id}/quote/price`, { method: "POST", body: {} });
    qc.setQueryData<JobDetail>(["job", job.id], (j) => j && {
      ...j, currentRevision: revision, revisions: [...j.revisions.filter((r) => r.id !== revision.id), revision], status: ["requested", "scheduled", "surveyed"].includes(j.status) ? "quoted" : j.status,
    });
    return revision;
  };

  const stale = !locked && !!priced && priced.lines.length > 0 && (!rev || figures(pricedOf(rev)) !== figures(priced));
  const key = priced ? figures(priced) : "", due = stale && !!job.surveyedAt && !job.surveyDirty && !queue.length && online && waiting.current === 0;
  useEffect(() => {
    // Once per price: if the server disagrees, the next action says why.
    if (!due || tried.current === key) return;
    tried.current = key;
    void price().then(refresh).catch((err) => { if (!(err instanceof ApiError && err.status === 0)) setError(errorText(err)); });
  }, [due, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!priced || !settings.data) return null;

  const shown = rev && locked ? { pricing: pricingSchema.parse(rev.pricing), settings: rev.settings as unknown as Settings } : { pricing, settings: settings.data };
  const approved = !!rev?.approval && rev.approval.total !== null && Math.abs(rev.approval.total - priced.total) < 0.005;

  const patch = (change: Partial<Pricing>) => {
    waiting.current++;
    qc.setQueryData<JobDetail>(["job", job.id], (j) => j && { ...j, pricing: { ...j.pricing, ...change } });
    const next = saving.current.catch(() => undefined).then(async () => {
      try {
        const saved = await api<JobDetail>(`/jobs/${job.id}`, { method: "PATCH", body: { pricing: change } });
        if (waiting.current === 1) qc.setQueryData(["job", job.id], saved);
        setError(null);
      } catch (err) {
        setError(errorText(err));
        await qc.invalidateQueries({ queryKey: ["job", job.id] });
        throw err;
      } finally { waiting.current--; }
      onChanged();
    });
    saving.current = next;
    return next;
  };

  return {
    job, rooms, ...shown, priced, revision: rev, revisionNo: rev?.revisionNo ?? 1, template, priceList, locked, approved, busy, error, setError,
    blockers: locked ? [] : blockersOf(job, rooms, pricing, priced, settings.data, approved, queue.length),
    save: async (label, change) => {
      if (locked) return;
      const before = Object.fromEntries(Object.keys(change).map((k) => [k, pricing[k as keyof Pricing]])) as Partial<Pricing>;
      try { await patch(change); pushUndo(label, () => patch(before)); } catch { /* The message is shown on the tab. */ }
    },
    ensurePriced: async () => {
      await saving.current.catch(() => undefined);
      if (queue.length) throw new ApiError(409, "waiting", "Some survey changes are still on this device: they have to reach the server first.");
      const revision = await price();
      if (Math.abs(revision.totals.total - priced.total) > 0.005) throw new ApiError(409, "price_changed", "The price changed in the meantime: check the new figures, then try again.");
      return revision;
    },
    run: async (action) => {
      setBusy(true);
      setError(null);
      try { await action(); return true; }
      catch (err) { setError(errorText(err)); return false; }
      finally { await refresh(); setBusy(false); }
    },
  };
}

function blockersOf(job: JobDetail, rooms: Room[], pricing: Pricing, p: Priced, s: Settings, approved: boolean, unsent: number): string[] {
  const external = pricing.basis === "external", missing = external ? externalMissing(pricing) : [], out: string[] = [];
  if (!external && !rooms.length) return ["Add the rooms on the Site survey tab."];
  if (missing.length) out.push(`On the Site survey tab, enter ${missing.join(", ")}.`);
  if (unsent) out.push(`${unsent} change${unsent > 1 ? "s" : ""} made on this device ${unsent > 1 ? "have" : "has"} not reached the server yet.`);
  if (!job.surveyedAt) out.push("Complete the survey on the Site survey tab.");
  else if (job.surveyDirty) out.push("The survey has changed: press Survey completed on the Site survey tab again.");
  const open = external ? [] : rooms.filter((r) => roomMissing(r).length);
  if (open.length) out.push(`Finish the survey details for ${open.map((r) => r.name).join(", ")}.`);
  if (p.missing.length) out.push(`Enter cost rates for ${p.missing.length} quote line${p.missing.length > 1 ? "s" : ""}.`);
  if (p.costing.status === "approval_required" && !approved)
    out.push(`Contribution is ${percent(p.costing.contributionPct)}, below the ${s.approval}% approval level. An admin must approve the price on the Pricing tab.`);
  return out;
}

/** Where the job stands against its deadlines, as the Jobs and SLAs tab says it. */
export function slaPill(job: JobDetail, revisionNo: number): { tone: string; text: string } {
  const { sla } = job, rev = revisionNo > 1 ? ` (rev ${revisionNo})` : "", met = sla.state === "met" ? "SLA met" : "SLA missed", tone = sla.state === "met" ? "s-ok" : "s-warn";
  if (sla.stage === "closed") return { tone: "s-idle", text: `Closed: ${job.status === "cancelled" ? "Cancelled" : "Job complete"}` };
  if (sla.stage === "done") return { tone, text: `${job.currentRevision?.status === "draft" ? `Revision ${revisionNo} being amended` : `${job.status === "accepted" ? "Won" : "Quote sent"}${rev}`}: ${met}` };
  const left = sla.due ? new Date(sla.due).getTime() - Date.now() : 0;
  return { tone: sla.state === "late" ? "s-bad" : sla.state === "risk" ? "s-warn" : "s-ok", text: `${sla.stage === "survey" ? "Survey due" : "Quote due"}: ${duration(left)}` };
}
function duration(ms: number) {
  const a = Math.abs(ms), d = Math.floor(a / 864e5), h = Math.floor((a % 864e5) / 36e5), m = Math.floor((a % 36e5) / 6e4);
  return `${d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`} ${ms < 0 ? "overdue" : "left"}`;
}
export const quoteRef = (job: JobDetail, no: number) => job.acumaticaQuote || `${jobNo(job.number)}${no > 1 ? `-R${no}` : ""}`;
