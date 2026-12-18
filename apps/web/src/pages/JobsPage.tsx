import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { prepareOffline } from "../sync";
import { useSettings } from "../hooks";
import { FRAMEWORKS, STATUS_LABEL, jobNo, money, type JobSummary, type Sla, type User } from "../types";

const REGIONS: Record<string, string> = { england_wales: "England & Wales", scotland: "Scotland", northern_ireland: "Northern Ireland" };

const duration = (ms: number) => {
  const minutes = Math.floor(ms / 60_000), hours = Math.floor(minutes / 60);
  return hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours}h ${minutes % 60}m`;
};

/** How the pipeline stands, whatever the filters below show. */
function Kpis({ jobs }: { jobs: JobSummary[] }) {
  const open = jobs.filter((j) => !["accepted", "closed", "cancelled"].includes(j.status));
  const sent = jobs.filter((j) => j.firstSentAt), judged = jobs.filter((j) => ["met", "missed"].includes(j.sla.state));
  const hours = sent.reduce((t, j) => t + new Date(j.firstSentAt!).getTime() - new Date(j.requestedAt).getTime(), 0) / sent.length / 3600e3;
  const tiles: [string, string][] = [
    ["Open jobs", String(open.length)],
    ["SLA breached", String(open.filter((j) => j.sla.state === "late").length)],
    ["Quotes within SLA", judged.length ? `${Math.round((judged.filter((j) => j.sla.state === "met").length / judged.length) * 100)}%` : "—"],
    ["Average request to quote", sent.length ? `${Math.round(hours)}h` : "—"],
  ];
  return <div className="stat-row" style={{ marginBottom: 16 }}>{tiles.map(([k, v]) => <div className="stat" key={k}><div className="label">{k}</div><div className="value">{v}</div></div>)}</div>;
}

export function SlaChip({ sla }: { sla: Sla }) {
  if (sla.stage === "done" || sla.state === "met" || sla.state === "missed" || sla.stage === "closed") {
    const label = sla.state === "met" ? "SLA met" : sla.state === "missed" ? "SLA missed" : "Closed";
    return <span className={`chip ${sla.state === "missed" ? "late" : sla.state === "met" ? "ok" : ""}`}>{label}</span>;
  }
  const due = sla.due ? new Date(sla.due) : null;
  return (
    <span className={`chip ${sla.state === "ok" ? "accent" : sla.state}`} title={due ? `Due ${due.toLocaleString("en-GB")}` : undefined}>
      {sla.stage === "survey" ? "Survey" : "Quote"}{due ? `: ${duration(Math.abs(due.getTime() - Date.now()))} ${due.getTime() < Date.now() ? "overdue" : "left"}` : ""}
    </span>
  );
}

export function StatusChip({ status }: { status: string }) {
  const cls = status === "accepted" || status === "closed" ? "ok" : status === "sent" || status === "quoted" ? "accent" : status === "cancelled" ? "danger" : "";
  return <span className={`chip ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export default function JobsPage() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const settings = useSettings();
  const [showNew, setShowNew] = useState(false);
  const [filter, setFilter] = useState<"open" | "all" | "sent" | "accepted">("all");
  const [search, setSearch] = useState("");

  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<{ jobs: JobSummary[] }>("/jobs").then((r) => r.jobs) });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: User[] }>("/users").then((r) => r.users), enabled: can("approve") });

  useEffect(() => {
    if (jobs.data && user?.role === "surveyor") void prepareOffline(jobs.data);
  }, [jobs.data, user?.role]);

  const list = useMemo(() => {
    let rows = jobs.data ?? [];
    if (filter === "open") rows = rows.filter((j) => !["accepted", "closed", "cancelled"].includes(j.status));
    if (filter === "sent") rows = rows.filter((j) => j.status === "sent");
    if (filter === "accepted") rows = rows.filter((j) => j.status === "accepted");
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((j) => [j.clientName, j.siteName, j.sitePostcode, j.framework, j.acumaticaQuote, jobNo(j.number), j.surveyorName ?? ""].some((v) => (v ?? "").toLowerCase().includes(q)));
    return rows;
  }, [jobs.data, filter, search]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Jobs and SLAs</h1>
          <div className="sub">Targets: survey within {settings.data?.surveyDays ?? 3} working days of request, quote within {settings.data?.quoteHours ?? 24} hours of the survey. Weekends and bank holidays don't count.</div>
        </div>
        <button className="primary" onClick={() => setShowNew((v) => !v)}>{showNew ? "Close" : "+ New request"}</button>
      </div>

      {showNew && (
        <NewJobForm
          users={users.data ?? []}
          canAssign={can("approve")}
          onCreated={(job) => {
            setShowNew(false);
            qc.invalidateQueries({ queryKey: ["jobs"] });
            navigate(`/jobs/${job.id}`);
          }}
        />
      )}

      {jobs.data && <Kpis jobs={jobs.data} />}

      <div className="card tight">
        <div className="row between">
          <div className="row">
            {(["open", "sent", "accepted", "all"] as const).map((f) => (
              <button key={f} className={`small ${filter === f ? "primary" : ""}`} onClick={() => setFilter(f)}>
                {f === "open" ? "Open" : f === "sent" ? "Sent" : f === "accepted" ? "Accepted" : "All"}
              </button>
            ))}
          </div>
          <input style={{ maxWidth: 260 }} placeholder="Search client, site, number…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16, padding: 0 }}>
        {jobs.isLoading ? (
          <div className="empty"><span className="spinner" /></div>
        ) : jobs.error ? (
          <div className="alert error" style={{ margin: 16 }}>{(jobs.error as ApiError).message}</div>
        ) : list.length === 0 ? (
          <div className="empty">
            {search ? "No job matches this search." : "No jobs here yet."}
            {!search && user?.role === "surveyor" ? " Log a request to start." : ""}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Site</th>
                  <th>Job status</th>
                  <th>Next deadline</th>
                  <th>Survey</th>
                  <th>Quote value</th>
                  <th>Surveyor</th>
                  <th>Requested</th>
                </tr>
              </thead>
              <tbody>
                {list.map((j) => (
                  <tr key={j.id} className="clickable" onClick={() => navigate(`/jobs/${j.id}`)}>
                    <td className="mono nowrap"><Link to={`/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>{jobNo(j.number)}</Link></td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{j.siteName || j.clientName}</div>
                      <div className="muted small">{[j.siteName && j.clientName, j.framework, j.sitePostcode].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td><StatusChip status={j.status} />{j.acumaticaQuote && <div className="muted small">Quote {j.acumaticaQuote}</div>}</td>
                    <td><SlaChip sla={j.sla} /></td>
                    <td>{j.surveyedAt ? <span className="chip ok">Completed</span> : j.surveyDirty ? <span className="chip warn">To complete again</span> : <span className="muted small">{j.roomCount ? `${j.roomCount} room${j.roomCount > 1 ? "s" : ""}` : "—"}</span>}</td>
                    <td>
                      {j.revision ? (
                        <div>
                          <span className={`chip ${j.revision.status === "accepted" ? "ok" : j.revision.status === "draft" ? "warn" : "accent"}`}>
                            R{j.revision.revisionNo} · {j.revision.status === "draft" ? "draft" : j.revision.status === "sent" ? "sent" : j.revision.status === "accepted" ? "accepted" : "superseded"}
                          </span>
                          <div className="mono small" style={{ marginTop: 3 }}>{money(j.revision.totals?.subtotal)} <span className="muted">ex VAT</span></div>
                        </div>
                      ) : typeof j.soFar === "number" ? <span className="mono small">{money(j.soFar)} <span className="muted">ex VAT, so far</span></span> : <span className="muted small">Not priced</span>}
                    </td>
                    <td className="small">{j.surveyorName ?? <span className="muted">Unassigned</span>}</td>
                    <td className="small nowrap">{new Date(j.requestedAt).toLocaleDateString("en-GB")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function NewJobForm({ users, canAssign, onCreated }: { users: User[]; canAssign: boolean; onCreated: (job: JobSummary) => void }) {
  const [form, setForm] = useState({
    clientName: "", clientContact: "", clientEmail: "", clientRef: "", framework: FRAMEWORKS[0]!, siteName: "", siteAddress: "", sitePostcode: "",
    region: "england_wales", secureSite: false, surveyorId: "", accessNotes: "", notes: "",
  });
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api<JobSummary>("/jobs", {
        method: "POST",
        body: {
          ...form,
          surveyorId: form.surveyorId || null,
        },
      }),
    onSuccess: (job) => onCreated(job),
    onError: (err) => setError(err instanceof ApiError ? err.message : "Something went wrong"),
  });

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <form className="card" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate(); }}>
      <h2>New request</h2>
      {error && <div className="alert error">{error}</div>}
      <div className="form-grid wide">
        <label className="field"><span>Client *</span><input required value={form.clientName} onChange={(e) => set({ clientName: e.target.value })} /></label>
        <label className="field"><span>Client contact</span><input value={form.clientContact} onChange={(e) => set({ clientContact: e.target.value })} /></label>
        <label className="field"><span>Client e-mail</span><input type="email" value={form.clientEmail} onChange={(e) => set({ clientEmail: e.target.value })} /></label>
        <label className="field"><span>Client reference</span><input value={form.clientRef} onChange={(e) => set({ clientRef: e.target.value })} /></label>
        <label className="field">
          <span>Framework</span>
          <select value={form.framework} onChange={(e) => set({ framework: e.target.value })}>{FRAMEWORKS.map((f) => <option key={f} value={f}>{f}</option>)}</select>
        </label>
        <label className="field"><span>Site name</span><input value={form.siteName} onChange={(e) => set({ siteName: e.target.value })} /></label>
        <label className="field"><span>Address</span><input value={form.siteAddress} onChange={(e) => set({ siteAddress: e.target.value })} /></label>
        <label className="field"><span>Postcode</span><input value={form.sitePostcode} onChange={(e) => set({ sitePostcode: e.target.value })} /></label>
        <label className="field">
          <span>Region (bank holidays for deadlines)</span>
          <select value={form.region} onChange={(e) => set({ region: e.target.value })}>
            {Object.entries(REGIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {canAssign && (
          <label className="field">
            <span>Surveyor</span>
            <select value={form.surveyorId} onChange={(e) => set({ surveyorId: e.target.value })}>
              <option value="">— Unassigned —</option>
              {users.filter((u) => u.active && u.role === "surveyor").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        )}
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={form.secureSite} onChange={(e) => set({ secureSite: e.target.checked })} />
          Secure site (prison: no photos)
        </label>
      </div>
      <div className="form-grid wide" style={{ marginTop: 12 }}>
        <label className="field"><span>Access and visit notes</span><textarea value={form.accessNotes} onChange={(e) => set({ accessNotes: e.target.value })} /></label>
        <label className="field"><span>Internal notes</span><textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
        <button className="primary" type="submit" disabled={create.isPending}>{create.isPending ? "Saving…" : "Log the request"}</button>
      </div>
    </form>
  );
}
