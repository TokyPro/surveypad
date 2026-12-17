import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { STATUS_LABEL, money, type JobSummary, type Sla, type User } from "../types";

const REGIONS: Record<string, string> = { england_wales: "England & Wales", scotland: "Scotland", northern_ireland: "Northern Ireland" };

export function SlaChip({ sla }: { sla: Sla }) {
  if (sla.stage === "done" || sla.state === "met" || sla.state === "missed" || sla.stage === "closed") {
    const label = sla.state === "met" ? "Délais respectés" : sla.state === "missed" ? "Délais dépassés" : "Clôturé";
    return <span className={`chip ${sla.state === "missed" ? "late" : sla.state === "met" ? "ok" : ""}`}>{label}</span>;
  }
  const label = sla.state === "late" ? "en retard" : sla.state === "risk" ? "échéance proche" : "à jour";
  const due = sla.due ? new Date(sla.due) : null;
  return (
    <span className={`chip ${sla.state === "ok" ? "accent" : sla.state}`} title={due ? `Échéance ${due.toLocaleString("fr-FR")}` : undefined}>
      {sla.stage === "survey" ? "Relevé" : "Devis"} · {label}{due ? ` · ${due.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" })}` : ""}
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
  const [showNew, setShowNew] = useState(false);
  const [filter, setFilter] = useState<"open" | "all" | "sent" | "accepted">("open");
  const [search, setSearch] = useState("");

  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<{ jobs: JobSummary[] }>("/jobs").then((r) => r.jobs) });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: User[] }>("/users").then((r) => r.users), enabled: can("approve") });

  const list = useMemo(() => {
    let rows = jobs.data ?? [];
    if (filter === "open") rows = rows.filter((j) => !["closed", "cancelled"].includes(j.status));
    if (filter === "sent") rows = rows.filter((j) => j.status === "sent");
    if (filter === "accepted") rows = rows.filter((j) => j.status === "accepted");
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((j) => [j.clientName, j.siteName, j.sitePostcode, String(j.number), j.surveyorName ?? ""].some((v) => v.toLowerCase().includes(q)));
    return rows;
  }, [jobs.data, filter, search]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dossiers</h1>
          <div className="sub">Demandes, relevés et devis — délais suivis sur le premier envoi</div>
        </div>
        <button className="primary" onClick={() => setShowNew((v) => !v)}>{showNew ? "Fermer" : "+ Nouvelle demande"}</button>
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

      <div className="card tight">
        <div className="row between">
          <div className="row">
            {(["open", "sent", "accepted", "all"] as const).map((f) => (
              <button key={f} className={`small ${filter === f ? "primary" : ""}`} onClick={() => setFilter(f)}>
                {f === "open" ? "Ouverts" : f === "sent" ? "Envoyés" : f === "accepted" ? "Acceptés" : "Tous"}
              </button>
            ))}
          </div>
          <input style={{ maxWidth: 260 }} placeholder="Rechercher client, site, n°…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16, padding: 0 }}>
        {jobs.isLoading ? (
          <div className="empty"><span className="spinner" /></div>
        ) : jobs.error ? (
          <div className="alert error" style={{ margin: 16 }}>{(jobs.error as ApiError).message}</div>
        ) : list.length === 0 ? (
          <div className="empty">
            {search ? "Aucun dossier ne correspond à cette recherche." : "Aucun dossier pour le moment."}
            {!search && user?.role === "surveyor" ? " Créez une demande pour commencer." : ""}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>N°</th>
                  <th>Client / site</th>
                  <th>Statut</th>
                  <th>SLA</th>
                  <th>Relevé</th>
                  <th>Devis</th>
                  <th>Surveyor</th>
                  <th>Demandé</th>
                </tr>
              </thead>
              <tbody>
                {list.map((j) => (
                  <tr key={j.id} className="clickable" onClick={() => navigate(`/jobs/${j.id}`)}>
                    <td className="mono"><Link to={`/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>{j.number}</Link></td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{j.clientName}</div>
                      <div className="muted small">{[j.siteName, j.sitePostcode].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td><StatusChip status={j.status} /></td>
                    <td><SlaChip sla={j.sla} /></td>
                    <td>{j.surveyedAt ? <span className="chip ok">Validé</span> : j.surveyDirty ? <span className="chip warn">À revalider</span> : <span className="muted small">{j.roomCount ? `${j.roomCount} pièce${j.roomCount > 1 ? "s" : ""}` : "—"}</span>}</td>
                    <td>
                      {j.revision ? (
                        <div>
                          <span className={`chip ${j.revision.status === "accepted" ? "ok" : j.revision.status === "draft" ? "warn" : "accent"}`}>
                            R{j.revision.revisionNo} · {j.revision.status === "draft" ? "brouillon" : j.revision.status === "sent" ? "envoyé" : j.revision.status === "accepted" ? "accepté" : "remplacé"}
                          </span>
                          <div className="mono small" style={{ marginTop: 3 }}>{money(j.revision.totals?.total)}</div>
                        </div>
                      ) : <span className="muted small">—</span>}
                    </td>
                    <td className="small">{j.surveyorName ?? <span className="muted">Non assigné</span>}</td>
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
    clientName: "", clientContact: "", clientEmail: "", clientRef: "", siteName: "", siteAddress: "", sitePostcode: "",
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
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <form className="card" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate(); }}>
      <h2>Nouvelle demande</h2>
      {error && <div className="alert error">{error}</div>}
      <div className="form-grid wide">
        <label className="field"><span>Client *</span><input required value={form.clientName} onChange={(e) => set({ clientName: e.target.value })} /></label>
        <label className="field"><span>Contact client</span><input value={form.clientContact} onChange={(e) => set({ clientContact: e.target.value })} /></label>
        <label className="field"><span>E-mail client</span><input type="email" value={form.clientEmail} onChange={(e) => set({ clientEmail: e.target.value })} /></label>
        <label className="field"><span>Référence client</span><input value={form.clientRef} onChange={(e) => set({ clientRef: e.target.value })} /></label>
        <label className="field"><span>Nom du site</span><input value={form.siteName} onChange={(e) => set({ siteName: e.target.value })} /></label>
        <label className="field"><span>Adresse</span><input value={form.siteAddress} onChange={(e) => set({ siteAddress: e.target.value })} /></label>
        <label className="field"><span>Code postal</span><input value={form.sitePostcode} onChange={(e) => set({ sitePostcode: e.target.value })} /></label>
        <label className="field">
          <span>Région (jours fériés des délais)</span>
          <select value={form.region} onChange={(e) => set({ region: e.target.value })}>
            {Object.entries(REGIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {canAssign && (
          <label className="field">
            <span>Surveyor</span>
            <select value={form.surveyorId} onChange={(e) => set({ surveyorId: e.target.value })}>
              <option value="">— Non assigné —</option>
              {users.filter((u) => u.active && u.role === "surveyor").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        )}
        <label className="check" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={form.secureSite} onChange={(e) => set({ secureSite: e.target.checked })} />
          Site sécurisé (prison : pas de photos)
        </label>
      </div>
      <div className="form-grid wide" style={{ marginTop: 12 }}>
        <label className="field"><span>Accès / notes de visite</span><textarea value={form.accessNotes} onChange={(e) => set({ accessNotes: e.target.value })} /></label>
        <label className="field"><span>Notes internes</span><textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
        <button className="primary" type="submit" disabled={create.isPending}>{create.isPending ? "Création…" : "Créer le dossier"}</button>
      </div>
    </form>
  );
}
