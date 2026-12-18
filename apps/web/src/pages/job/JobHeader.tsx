import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../../api";
import { useAuth } from "../../auth";
import { SlaChip, StatusChip } from "../JobsPage";
import { FRAMEWORKS, STATUS_LABEL, money, type JobDetail, type User } from "../../types";

const REGIONS: Record<string, string> = { england_wales: "England & Wales", scotland: "Scotland", northern_ireland: "Northern Ireland" };

/* ------------------------------------------------------------------ details */

export default function JobHeader({ job, onChanged }: { job: JobDetail; onChanged: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const read = () => ({
    clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail, clientRef: job.clientRef, framework: job.framework, acumaticaQuote: job.acumaticaQuote,
    siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode, region: job.region,
    secureSite: job.secureSite, surveyorId: job.surveyorId ?? "", accessNotes: job.accessNotes, notes: job.notes,
  });
  type Form = ReturnType<typeof read>;
  const [form, setForm] = useState(read);
  // The values the form started from: only what was really changed here is sent.
  const [base, setBase] = useState(read);
  const keys = Object.keys(base) as (keyof Form)[];
  const changed = keys.filter((k) => form[k] !== base[k]);
  useEffect(() => {
    const now = read();
    const fresh = Object.fromEntries(keys.filter((k) => form[k] === base[k] || form[k] === now[k]).map((k) => [k, now[k]])) as Partial<Form>;
    setForm((f) => ({ ...f, ...fresh }));
    setBase((b) => ({ ...b, ...fresh }));
  }, [job.version, job.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api<{ users: User[] }>("/users").then((r) => r.users),
    enabled: can("approve"),
  });

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const locked = ["closed", "cancelled"].includes(job.status);

  const action = useMutation({
    mutationFn: async (a: { path: string; method: string; body?: unknown }) => api(`/jobs/${job.id}${a.path}`, { method: a.method, body: a.body }),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] }); onChanged(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Something went wrong"),
  });

  const save = useMutation({
    mutationFn: () =>
      api(`/jobs/${job.id}`, {
        method: "PATCH",
        body: { ...Object.fromEntries(changed.map((k) => [k, k === "surveyorId" ? form[k] || null : form[k]])), version: job.version },
      }),
    onSuccess: () => {
      setError(null); setSaved(true); setTimeout(() => setSaved(false), 2500);
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Something went wrong"),
  });

  return (
    <div className="split">
      <div className="card">
        <h2>Job details</h2>
        {error && <div className="alert error">{error}</div>}
        {saved && <div className="alert ok">Job saved.</div>}
        <form className="stack" onSubmit={(e) => { 
            e.preventDefault();
            const server = read(), theirs = changed.filter((k) => server[k] !== base[k]);
            if (theirs.length && !confirm(`Someone else changed this in the meantime:\n${theirs.map((k) => `“${String(server[k]) || "empty"}”`).join("\n")}\nReplace it with what you typed?`)) return;
            save.mutate();
          }}>
          <div className="form-grid wide">
            <label className="field"><span>Client</span><input value={form.clientName} onChange={(e) => set({ clientName: e.target.value })} required /></label>
            <label className="field"><span>Contact</span><input value={form.clientContact} onChange={(e) => set({ clientContact: e.target.value })} /></label>
            <label className="field"><span>E-mail</span><input type="email" value={form.clientEmail} onChange={(e) => set({ clientEmail: e.target.value })} /></label>
            <label className="field"><span>Client reference</span><input value={form.clientRef} onChange={(e) => set({ clientRef: e.target.value })} /></label>
            <label className="field"><span>Framework</span><input list="frameworks" maxLength={100} value={form.framework} onChange={(e) => set({ framework: e.target.value })} /></label>
            <datalist id="frameworks">{FRAMEWORKS.map((f) => <option key={f} value={f} />)}</datalist>
            <label className="field"><span>Acumatica quote number</span><input maxLength={50} value={form.acumaticaQuote} onChange={(e) => set({ acumaticaQuote: e.target.value })} /></label>
            <label className="field"><span>Site</span><input value={form.siteName} onChange={(e) => set({ siteName: e.target.value })} /></label>
            <label className="field"><span>Address</span><input value={form.siteAddress} onChange={(e) => set({ siteAddress: e.target.value })} /></label>
            <label className="field"><span>Postcode</span><input value={form.sitePostcode} onChange={(e) => set({ sitePostcode: e.target.value })} /></label>
            <label className="field">
              <span>Region</span>
              <select value={form.region} onChange={(e) => set({ region: e.target.value as typeof form.region })}>
                {Object.entries(REGIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {can("approve") && (
              <label className="field">
                <span>Surveyor</span>
                <select value={form.surveyorId} onChange={(e) => set({ surveyorId: e.target.value })}>
                  <option value="">— Unassigned —</option>
                  {(users.data ?? []).filter((u) => u.active && u.role === "surveyor").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="check"><input type="checkbox" checked={form.secureSite} onChange={(e) => set({ secureSite: e.target.checked })} />Secure site (no photos)</label>
          <div className="form-grid wide">
            <label className="field"><span>Access and visit notes</span><textarea value={form.accessNotes} onChange={(e) => set({ accessNotes: e.target.value })} /></label>
            <label className="field"><span>Internal notes</span><textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="primary" type="submit" disabled={save.isPending || locked || !changed.length}>{save.isPending ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </div>

      <div className="stack">
        <div className="card">
          <h2>Progress</h2>
          <dl className="dl">
            <dt>Status</dt><dd><StatusChip status={job.status} /></dd>
            <dt>Requested</dt><dd>{new Date(job.requestedAt).toLocaleString("en-GB")}</dd>
            <dt>Survey</dt><dd>{job.surveyedAt ? new Date(job.surveyedAt).toLocaleString("en-GB") + (job.surveyDirty ? " (to complete again)" : "") : "Not completed yet"}</dd>
            <dt>First sent</dt><dd>{job.firstSentAt ? new Date(job.firstSentAt).toLocaleString("en-GB") : "—"}</dd>
            <dt>Accepted</dt><dd>{job.acceptedAt ? new Date(job.acceptedAt).toLocaleString("en-GB") : "—"}</dd>
            <dt>Surveyor</dt><dd>{job.surveyorName ?? "Unassigned"}</dd>
            <dt>Branch</dt><dd>{job.branchName ?? "—"}</dd>
            <dt>SLA</dt><dd><SlaChip sla={job.sla} /></dd>
          </dl>
          <div className="row" style={{ marginTop: 14 }}>
            {job.status === "requested" && <button className="small" disabled={action.isPending} onClick={() => action.mutate({ path: "/schedule", method: "POST" })}>Book the visit</button>}
            {job.status === "accepted" && <button className="small" disabled={action.isPending} onClick={() => action.mutate({ path: "/close", method: "POST" })}>Close job</button>}
            {!["accepted", "closed", "cancelled"].includes(job.status) && (
              <button className="small danger" disabled={action.isPending} onClick={() => { if (confirm("Cancel this job?")) action.mutate({ path: "/cancel", method: "POST" }); }}>Cancel job</button>
            )}
            <button
              className="small danger" style={{ marginLeft: "auto" }}
              disabled={action.isPending || (job.firstSentAt !== null && !can("admin"))}
              title={job.firstSentAt && !can("admin") ? "A job that has been sent can only be deleted by an administrator" : undefined}
              onClick={async () => {
                if (!confirm("Delete this job, its rooms and its revisions for good?")) return;
                try {
                  await api(`/jobs/${job.id}`, { method: "DELETE" });
                  qc.invalidateQueries({ queryKey: ["jobs"] });
                  navigate("/");
                } catch (err) { setError(err instanceof ApiError ? err.message : "It could not be deleted"); }
              }}
            >
              Delete job
            </button>
          </div>
        </div>

        {job.currentRevision && (
          <div className="card tight">
            <div className="row between">
              <span className="small muted">Current revision</span>
              <span className="chip accent">R{job.currentRevision.revisionNo} · {money(job.currentRevision.totals.total)}</span>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {job.currentRevision.status === "draft" ? "Draft — can be changed" : job.currentRevision.sent ? `Sent on ${new Date(job.currentRevision.sent.at).toLocaleDateString("en-GB")}` : ""}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

