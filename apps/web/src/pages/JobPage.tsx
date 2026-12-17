import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { priceJob, pricingSchema, roomMissing, type Room, type Settings as EngineSettings } from "@surveypad/engine";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import RoomEditor from "../components/RoomEditor";
import QuoteTab from "../components/QuoteTab";
import { SlaChip, StatusChip } from "./JobsPage";
import { STATUS_LABEL, money, type AuditEntry, type JobDetail, type Rate, type RateBook, type Settings, type User } from "../types";

const REGIONS: Record<string, string> = { england_wales: "England & Wales", scotland: "Scotland", northern_ireland: "Northern Ireland" };
type Tab = "details" | "survey" | "quote" | "activity";

export function useActiveRates() {
  return useQuery({
    queryKey: ["active-rates"],
    queryFn: async () => {
      const books = await api<{ books: RateBook[] }>("/rate-books");
      const active = books.books.find((b) => b.status === "active");
      if (!active) return { book: null, rates: [] as Rate[] };
      const detail = await api<{ items: Rate[] }>(`/rate-books/${active.id}`);
      return { book: active, rates: detail.items };
    },
  });
}

export function useSettings() {
  return useQuery({ queryKey: ["settings"], queryFn: () => api<{ settings: Settings }>("/settings").then((r) => r.settings) });
}

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<Tab>("details");
  const qc = useQueryClient();

  const job = useQuery({
    queryKey: ["job", id],
    queryFn: () => api<JobDetail>(`/jobs/${id}`),
    enabled: !!id,
  });

  if (job.isLoading) return <div className="card empty"><span className="spinner" /></div>;
  if (job.error || !job.data) {
    const err = job.error as ApiError | null;
    return (
      <div className="card">
        <div className="alert error">{err?.status === 404 ? "Ce dossier n'existe pas ou ne vous est pas accessible." : err?.message ?? "Erreur de chargement"}</div>
        <Link to="/">← Retour aux dossiers</Link>
      </div>
    );
  }
  const j = job.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["job", id] });
    qc.invalidateQueries({ queryKey: ["jobs"] });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="small"><Link to="/">← Dossiers</Link></div>
          <h1>{j.clientName} <span className="muted">· #{j.number}</span></h1>
          <div className="sub row" style={{ marginTop: 6 }}>
            <StatusChip status={j.status} />
            <SlaChip sla={j.sla} />
            {j.secureSite && <span className="chip warn">Site sécurisé</span>}
            {j.surveyDirty && <span className="chip warn">Relevé à revalider</span>}
            {j.currentRevision && <span className="chip accent">R{j.currentRevision.revisionNo} · {money(j.currentRevision.totals.total)}</span>}
          </div>
        </div>
      </div>

      <div className="tabs">
        <button className={tab === "details" ? "active" : ""} onClick={() => setTab("details")}>Détails</button>
        <button className={tab === "survey" ? "active" : ""} onClick={() => setTab("survey")}>Relevé{j.rooms.length ? ` (${j.rooms.length})` : ""}</button>
        <button className={tab === "quote" ? "active" : ""} onClick={() => setTab("quote")}>Devis</button>
        <button className={tab === "activity" ? "active" : ""} onClick={() => setTab("activity")}>Historique</button>
      </div>

      {tab === "details" && <DetailsTab job={j} onChanged={refresh} />}
      {tab === "survey" && <SurveyTab job={j} onChanged={refresh} />}
      {tab === "quote" && <QuoteTab job={j} onChanged={refresh} />}
      {tab === "activity" && <ActivityTab job={j} />}
    </>
  );
}

/* ------------------------------------------------------------------ details */

function DetailsTab({ job, onChanged }: { job: JobDetail; onChanged: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    clientName: job.clientName, clientContact: job.clientContact, clientEmail: job.clientEmail, clientRef: job.clientRef,
    siteName: job.siteName, siteAddress: job.siteAddress, sitePostcode: job.sitePostcode, region: job.region,
    secureSite: job.secureSite, surveyorId: job.surveyorId ?? "", accessNotes: job.accessNotes, notes: job.notes,
  });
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
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const save = useMutation({
    mutationFn: () =>
      api(`/jobs/${job.id}`, {
        method: "PATCH",
        body: { ...form, surveyorId: form.surveyorId || null, version: job.version },
      }),
    onSuccess: () => {
      setError(null); setSaved(true); setTimeout(() => setSaved(false), 2500);
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  return (
    <div className="split">
      <div className="card">
        <h2>Informations du dossier</h2>
        {error && <div className="alert error">{error}</div>}
        {saved && <div className="alert ok">Dossier enregistré.</div>}
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="form-grid wide">
            <label className="field"><span>Client</span><input value={form.clientName} onChange={(e) => set({ clientName: e.target.value })} required /></label>
            <label className="field"><span>Contact</span><input value={form.clientContact} onChange={(e) => set({ clientContact: e.target.value })} /></label>
            <label className="field"><span>E-mail</span><input type="email" value={form.clientEmail} onChange={(e) => set({ clientEmail: e.target.value })} /></label>
            <label className="field"><span>Référence client</span><input value={form.clientRef} onChange={(e) => set({ clientRef: e.target.value })} /></label>
            <label className="field"><span>Site</span><input value={form.siteName} onChange={(e) => set({ siteName: e.target.value })} /></label>
            <label className="field"><span>Adresse</span><input value={form.siteAddress} onChange={(e) => set({ siteAddress: e.target.value })} /></label>
            <label className="field"><span>Code postal</span><input value={form.sitePostcode} onChange={(e) => set({ sitePostcode: e.target.value })} /></label>
            <label className="field">
              <span>Région</span>
              <select value={form.region} onChange={(e) => set({ region: e.target.value as typeof form.region })}>
                {Object.entries(REGIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {can("approve") && (
              <label className="field">
                <span>Surveyor</span>
                <select value={form.surveyorId} onChange={(e) => set({ surveyorId: e.target.value })}>
                  <option value="">— Non assigné —</option>
                  {(users.data ?? []).filter((u) => u.active && u.role === "surveyor").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="check"><input type="checkbox" checked={form.secureSite} onChange={(e) => set({ secureSite: e.target.checked })} />Site sécurisé (pas de photos)</label>
          <div className="form-grid wide">
            <label className="field"><span>Accès / notes de visite</span><textarea value={form.accessNotes} onChange={(e) => set({ accessNotes: e.target.value })} /></label>
            <label className="field"><span>Notes internes</span><textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="primary" type="submit" disabled={save.isPending || locked}>{save.isPending ? "Enregistrement…" : "Enregistrer"}</button>
          </div>
        </form>
      </div>

      <div className="stack">
        <div className="card">
          <h2>Étapes du dossier</h2>
          <dl className="dl">
            <dt>Statut</dt><dd><StatusChip status={job.status} /></dd>
            <dt>Créé le</dt><dd>{new Date(job.requestedAt).toLocaleString("fr-FR")}</dd>
            <dt>Relevé</dt><dd>{job.surveyedAt ? new Date(job.surveyedAt).toLocaleString("fr-FR") + (job.surveyDirty ? " (à revalider)" : "") : "Pas encore validé"}</dd>
            <dt>1er envoi</dt><dd>{job.firstSentAt ? new Date(job.firstSentAt).toLocaleString("fr-FR") : "—"}</dd>
            <dt>Accepté le</dt><dd>{job.acceptedAt ? new Date(job.acceptedAt).toLocaleString("fr-FR") : "—"}</dd>
            <dt>Surveyor</dt><dd>{job.surveyorName ?? "Non assigné"}</dd>
            <dt>Branche</dt><dd>{job.branchName ?? "—"}</dd>
            <dt>SLA</dt><dd><SlaChip sla={job.sla} /></dd>
          </dl>
          <div className="row" style={{ marginTop: 14 }}>
            {job.status === "requested" && <button className="small" disabled={action.isPending} onClick={() => action.mutate({ path: "/schedule", method: "POST" })}>Planifier la visite</button>}
            {job.status === "accepted" && <button className="small" disabled={action.isPending} onClick={() => action.mutate({ path: "/close", method: "POST" })}>Clôturer</button>}
            {!["accepted", "closed", "cancelled"].includes(job.status) && (
              <button className="small danger" disabled={action.isPending} onClick={() => { if (confirm("Annuler ce dossier ?")) action.mutate({ path: "/cancel", method: "POST" }); }}>Annuler</button>
            )}
            <button
              className="small danger" style={{ marginLeft: "auto" }}
              disabled={action.isPending || (job.firstSentAt !== null && !can("admin"))}
              title={job.firstSentAt && !can("admin") ? "Un dossier envoyé ne peut être supprimé que par un administrateur" : undefined}
              onClick={async () => {
                if (!confirm("Supprimer définitivement ce dossier, ses pièces et ses révisions ?")) return;
                try {
                  await api(`/jobs/${job.id}`, { method: "DELETE" });
                  qc.invalidateQueries({ queryKey: ["jobs"] });
                  navigate("/");
                } catch (err) { setError(err instanceof ApiError ? err.message : "Suppression impossible"); }
              }}
            >
              Supprimer le dossier
            </button>
          </div>
        </div>

        {job.currentRevision && (
          <div className="card tight">
            <div className="row between">
              <span className="small muted">Révision courante</span>
              <span className="chip accent">R{job.currentRevision.revisionNo} · {money(job.currentRevision.totals.total)}</span>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {job.currentRevision.status === "draft" ? "Brouillon — modifiable" : job.currentRevision.sent ? `Envoyée le ${new Date(job.currentRevision.sent.at).toLocaleDateString("fr-FR")}` : ""}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ survey */

const ROOM_TEMPLATE = { name: "", width: 4, length: 4 };

function SurveyTab({ job, onChanged }: { job: JobDetail; onChanged: () => void }) {
  const qc = useQueryClient();
  const rates = useActiveRates();
  const settings = useSettings();
  const [selectedId, setSelectedId] = useState<string | null>(job.rooms[0]?.id as string ?? null);
  const [draft, setDraft] = useState<{ id: string; version: number; data: Room } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ version: number; data: Room } | null>(null);
  const [problems, setProblems] = useState<{ room: string; missing: string[] }[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rooms = job.rooms as unknown as Room[];
  const selected = rooms.find((r) => r.id === selectedId) ?? null;
  const versionOf = (id: string) => (job.rooms as unknown as { id: string; version: number }[]).find((r) => r.id === id)?.version ?? 1;

  // Load the selected room into the editor; keep the local copy while the version is the same.
  useEffect(() => {
    if (!selected) { setDraft(null); return; }
    if (!draft || draft.id !== selected.id) {
      setDraft({ id: selected.id, version: versionOf(selected.id), data: selected });
      setConflict(null);
    }
  }, [selectedId, job.rooms]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveRoom = useMutation({
    mutationFn: async (d: Room) => api<{ room: Room; version: number }>(`/jobs/${job.id}/rooms/${d.id}`, { method: "PUT", body: { data: d, version: draft!.version } }),
    onSuccess: (res) => {
      setError(null); setConflict(null); setNotice("Pièce enregistrée.");
      setTimeout(() => setNotice(null), 2000);
      setDraft({ id: res.room.id, version: res.version, data: res.room });
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] }); onChanged();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "version_conflict") {
        const cur = (err.details as { current?: { version: number; data: Room } })?.current;
        if (cur) setConflict({ version: cur.version, data: cur.data });
        setError("Cette pièce a été modifiée ailleurs (autre appareil ?). Rechargez la version serveur ou écrasez-la.");
      } else setError(err instanceof ApiError ? err.message : "Erreur");
    },
  });

  const addRoom = useMutation({
    mutationFn: () => api<{ room: Room }>(`/jobs/${job.id}/rooms`, { method: "POST", body: { data: { ...ROOM_TEMPLATE, name: `Pièce ${rooms.length + 1}` } } }),
    onSuccess: (res) => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["job", job.id] });
      setSelectedId(res.room.id);
      setDraft({ id: res.room.id, version: 1, data: res.room });
      onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const deleteRoom = useMutation({
    mutationFn: (roomId: string) => api(`/jobs/${job.id}/rooms/${roomId}`, { method: "DELETE" }),
    onSuccess: () => {
      setError(null); setDraft(null); setSelectedId(null);
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] }); onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const complete = useMutation({
    mutationFn: () => api(`/jobs/${job.id}/survey/complete`, { method: "POST" }),
    onSuccess: () => {
      setError(null); setProblems(null); setNotice("Relevé validé.");
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] }); onChanged();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "survey_incomplete") {
        setProblems((err.details as { problems: { room: string; missing: string[] }[] }).problems);
      } else setError(err instanceof ApiError ? err.message : "Erreur");
    },
  });

  const lockedReason = job.status === "accepted" || job.status === "closed" || job.status === "cancelled"
    ? "Ce dossier est verrouillé."
    : job.currentRevision && ["sent", "accepted"].includes(job.currentRevision.status)
      ? "Le devis a été envoyé : créez une révision (onglet Devis) pour modifier le relevé."
      : null;

  const preview = useMemo(() => {
    if (!draft || !rates.data || !settings.data) return null;
    try {
      const pricing = pricingSchema.parse(job.pricing);
      const result = priceJob({
        rooms: [draft.data], pricing, rates: rates.data.rates, settings: settings.data as unknown as EngineSettings,
        template: null, pinnedRates: {},
      });
      const own = result.lines.filter((l) => l.roomId === draft.data.id);
      return {
        cost: own.reduce((t, l) => t + l.cost, 0),
        sell: own.reduce((t, l) => t + l.sell, 0),
        missing: roomMissing(draft.data),
        lines: own,
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Aperçu indisponible", cost: 0, sell: 0, missing: [], lines: [] };
    }
  }, [draft, rates.data, settings.data, job.pricing]);

  return (
    <div className="stack">
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}
      {problems && (
        <div className="alert error">
          Le relevé ne peut pas être validé :
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {problems.map((p) => <li key={p.room}><strong>{p.room}</strong> : {p.missing.join(", ")}</li>)}
          </ul>
        </div>
      )}
      {lockedReason && <div className="alert info">{lockedReason}</div>}
      {!settings.data && <div className="alert warn">Chargement des réglages…</div>}

      <div className="card tight">
        <div className="row between">
          <div className="row">
            <span className="small muted">Relevé :</span>
            {job.surveyedAt ? (
              job.surveyDirty
                ? <span className="chip warn">Modifié après validation — à revalider</span>
                : <span className="chip ok">Validé le {new Date(job.surveyedAt).toLocaleDateString("fr-FR")}</span>
            ) : <span className="chip">Pas encore validé</span>}
            <span className="small muted">{rooms.length} pièce{rooms.length > 1 ? "s" : ""}</span>
          </div>
          <div className="row">
            <button className="small" disabled={!!lockedReason || addRoom.isPending} onClick={() => addRoom.mutate()}>+ Pièce</button>
            <button className="primary small" disabled={!!lockedReason || complete.isPending || !rooms.length} onClick={() => complete.mutate()}>Valider le relevé</button>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          {rooms.length === 0 ? (
            <div className="card empty">
              Aucune pièce. Ajoutez-en une pour commencer le relevé.
            </div>
          ) : (
            <div className="room-list">
              {rooms.map((r) => {
                const miss = roomMissing(r);
                return (
                  <button key={r.id} className={`room-item ${r.id === selectedId ? "active" : ""}`} onClick={() => setSelectedId(r.id)} type="button">
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>{r.name || "Sans nom"} {r.count > 1 && <span className="pill-badge">×{r.count}</span>}</div>
                      <div className="small muted">{r.kind === "stairs" ? "Escalier" : `${(r.width ?? 0)} × ${(r.length ?? 0)} m`} · {r.finish.replace("_", " ")}</div>
                    </div>
                    {miss.length > 0 ? <span className="chip warn">{miss.length} à compléter</span> : <span className="chip ok">Complet</span>}
                  </button>
                );
              })}
            </div>
          )}

          {draft && (
            <div className="card">
              <RoomEditor
                room={draft.data}
                rates={rates.data?.rates ?? []}
                onChange={(r) => setDraft({ ...draft, data: r })}
              />
              {conflict && (
                <div className="alert warn" style={{ marginTop: 12 }}>
                  Version serveur : v{conflict.version}.
                  <button className="small" style={{ marginLeft: 8 }} onClick={() => { setDraft({ id: draft.id, version: conflict.version, data: conflict.data }); setConflict(null); }}>
                    Recharger la version serveur
                  </button>
                  <button className="small danger" style={{ marginLeft: 6 }} onClick={() => { setDraft({ ...draft, version: conflict.version }); setConflict(null); }}>
                    Écraser avec mes modifications
                  </button>
                </div>
              )}
              <div className="row between" style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <button
                  className="danger small" type="button" disabled={!!lockedReason || deleteRoom.isPending}
                  onClick={() => { if (draft && confirm(`Supprimer la pièce « ${draft.data.name} » ?`)) deleteRoom.mutate(draft.id); }}
                >
                  Supprimer la pièce
                </button>
                <div className="row">
                  <button type="button" className="small" disabled={!!lockedReason} onClick={() => setDraft({ ...draft, data: selected ?? draft.data })}>Annuler les modifications</button>
                  <button className="primary" type="button" disabled={!!lockedReason || saveRoom.isPending} onClick={() => saveRoom.mutate(draft.data)}>
                    {saveRoom.isPending ? "Enregistrement…" : "Enregistrer la pièce"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card" style={{ position: "sticky", top: 70 }}>
            <h2>Aperçu du prix de la pièce</h2>
            {!draft ? <p className="muted small">Sélectionnez une pièce pour voir son prix indicatif.</p> : !preview ? <p className="muted small">Chargement…</p> : "error" in preview && preview.error ? (
              <div className="alert error">{preview.error}</div>
            ) : (
              <>
                <div className="stat-row">
                  <div className="stat"><div className="label">Coût</div><div className="value">{money(preview.cost)}</div></div>
                  <div className="stat"><div className="label">Vente HT</div><div className="value">{money(preview.sell)}</div></div>
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>
                  Aperçu calculé sur la tablette avec les tarifs actifs. Le prix qui fait foi est celui du serveur quand le devis est chiffré.
                </p>
                {preview.missing.length > 0 && (
                  <div className="alert warn">À compléter : {preview.missing.join(", ")}</div>
                )}
                <div className="table-wrap" style={{ marginTop: 8 }}>
                  <table>
                    <thead><tr><th>Poste</th><th className="num">Qté</th><th className="num">Vente</th></tr></thead>
                    <tbody>
                      {preview.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="small">{l.task}{l.note ? <div className="muted small">{l.note}</div> : null}</td>
                          <td className="num mono">{l.quantity.toFixed(2)}</td>
                          <td className="num mono">{money(l.sell)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ activity */

function ActivityTab({ job }: { job: JobDetail }) {
  const audit = useQuery({
    queryKey: ["job-audit", job.id],
    queryFn: () => api<{ entries: AuditEntry[] }>(`/jobs/${job.id}/audit`).then((r) => r.entries),
  });

  return (
    <div className="split">
      <div className="card">
        <h2>Journal d'audit</h2>
        {audit.isLoading ? <span className="spinner" /> : audit.error ? <div className="alert error">{(audit.error as ApiError).message}</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Détail</th></tr></thead>
              <tbody>
                {(audit.data ?? []).map((e) => (
                  <tr key={e.id}>
                    <td className="small nowrap">{new Date(e.at).toLocaleString("fr-FR")}</td>
                    <td className="small">{e.userName}</td>
                    <td><span className="pill-badge">{e.action}</span></td>
                    <td className="small mono" style={{ wordBreak: "break-word" }}>{JSON.stringify(e.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="card">
        <h2>Étapes</h2>
        <div className="stack" style={{ gap: 8 }}>
          {job.history.map((h) => (
            <div key={h.id} style={{ borderLeft: "3px solid var(--accent)", paddingLeft: 10 }}>
              <div><strong>{STATUS_LABEL[h.status] ?? h.status}</strong> <span className="muted small">· {new Date(h.at).toLocaleString("fr-FR")} · {h.byName}</span></div>
              {h.note && <div className="small muted">{h.note}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
