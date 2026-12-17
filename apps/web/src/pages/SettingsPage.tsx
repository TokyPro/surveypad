import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { useSettings } from "./JobPage";
import { money, type Settings } from "../types";

const MARGIN_KEYS = ["Materials", "Labour", "Consumables", "Other"] as const;

interface Template {
  id: string;
  name: string;
  client: string;
  room: { Materials: number; Labour: number; Consumables: number; Other: number };
  stairs: { Materials: number; Labour: number; Consumables: number; Other: number } | null;
}

const PRICE_LABELS: Record<string, string> = {
  vat: "TVA (%)", fitterDay: "Coût jour poseur (£)", van: "Véhicule / jour (£)", otherFitter: "Autre coût poseur (£)",
  employerNi: "NI employeur (%)", pension: "Pension (%)", holiday: "Congés payés (%)", target: "Cible de contribution (%)",
  approval: "Seuil d'approbation (%)", surveyDays: "Délai relevé (jours ouvrés)", quoteHours: "Délai devis (heures)",
};

export default function SettingsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const settings = useSettings();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const effective = draft ?? settings.data ?? null;
  const set = (patch: Partial<Settings>) => effective && setDraft({ ...effective, ...patch });

  const save = useMutation({
    mutationFn: () => api("/settings", { method: "PUT", body: effective }),
    onSuccess: () => {
      setError(null); setNotice("Réglages enregistrés. Les devis déjà envoyés gardent leurs propres réglages.");
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Réglages</h1>
          <div className="sub">TVA, marges, coûts poseurs et seuils — versionnés à chaque enregistrement</div>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}
      {!can("rates") && <div className="alert info">Consultation seule : seul un administrateur peut modifier les réglages et les tarifs.</div>}

      <div className="card">
        <h2>Paramètres de prix</h2>
        {!effective ? <span className="spinner" /> : (
          <form
            className="stack"
            onSubmit={(e) => { e.preventDefault(); save.mutate(); }}
          >
            <div className="form-grid">
              {MARGIN_KEYS.map((k) => (
                <label className="field" key={k}>
                  <span>Marge {k} (%)</span>
                  <input type="number" min={0} max={95} step="0.5" disabled={!can("rates")}
                    value={effective.margins[k]}
                    onChange={(e) => set({ margins: { ...effective.margins, [k]: Math.max(0, Number(e.target.value) || 0) } })} />
                </label>
              ))}
              {(Object.keys(PRICE_LABELS) as (keyof typeof PRICE_LABELS)[]).map((k) => (
                <label className="field" key={k}>
                  <span>{PRICE_LABELS[k]}</span>
                  <input type="number" min={0} step={k === "surveyDays" || k === "quoteHours" ? "1" : "0.5"} disabled={!can("rates")}
                    value={effective[k as keyof Settings] as number}
                    onChange={(e) => set({ [k]: Math.max(0, Number(e.target.value) || 0) } as Partial<Settings>)} />
                </label>
              ))}
            </div>
            {can("rates") && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="submit" className="primary" disabled={save.isPending || !draft}>{save.isPending ? "Enregistrement…" : "Enregistrer les réglages"}</button>
              </div>
            )}
          </form>
        )}
      </div>

      <TemplatesCard />
    </>
  );
}

function TemplatesCard() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canManage = can("approve");
  const templates = useQuery({ queryKey: ["templates"], queryFn: () => api<{ templates: Template[] }>("/templates").then((r) => r.templates) });
  const [form, setForm] = useState({ name: "", client: "", Materials: 0, Labour: 0, Consumables: 0, Other: 0 });
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api("/templates", { method: "POST", body: { name: form.name, client: form.client, room: { Materials: form.Materials, Labour: form.Labour, Consumables: form.Consumables, Other: form.Other }, stairs: null } }),
    onSuccess: () => {
      setError(null);
      setForm({ name: "", client: "", Materials: 0, Labour: 0, Consumables: 0, Other: 0 });
      qc.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/templates/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["templates"] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Modèles à prix fixe</h2>
      <p className="small muted">Prix forfaitaires par pièce (mode « Prix fixe par pièce »). Les tâches hors forfait (mobilier, obstacles) restent en supplément.</p>
      {error && <div className="alert error">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Modèle</th><th>Client</th><th className="num">Materials</th><th className="num">Labour</th><th className="num">Consumables</th><th className="num">Other</th><th /></tr></thead>
          <tbody>
            {(templates.data ?? []).map((t) => (
              <tr key={t.id}>
                <td><strong>{t.name}</strong></td>
                <td className="small">{t.client || "—"}</td>
                <td className="num mono">{money(t.room.Materials)}</td>
                <td className="num mono">{money(t.room.Labour)}</td>
                <td className="num mono">{money(t.room.Consumables)}</td>
                <td className="num mono">{money(t.room.Other)}</td>
                <td>{canManage && <button className="small danger" onClick={() => { if (confirm(`Supprimer le modèle « ${t.name} » ?`)) remove.mutate(t.id); }}>Supprimer</button>}</td>
              </tr>
            ))}
            {(templates.data ?? []).length === 0 && <tr><td colSpan={7} className="muted small">Aucun modèle pour le moment.</td></tr>}
          </tbody>
        </table>
      </div>
      {canManage && (
        <form className="form-grid" style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <label className="field"><span>Nom</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex. Cellule standard" /></label>
          <label className="field"><span>Client</span><input value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })} /></label>
          {MARGIN_KEYS.map((k) => (
            <label className="field" key={k}>
              <span>{k} (£)</span>
              <input type="number" min={0} step="0.01" value={form[k]} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <div style={{ alignSelf: "end" }}>
            <button className="primary" type="submit" disabled={create.isPending || !form.name.trim()}>Ajouter le modèle</button>
          </div>
        </form>
      )}
    </div>
  );
}
