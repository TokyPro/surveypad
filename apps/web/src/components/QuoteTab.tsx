import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { money, type Costing, type JobDetail, type Line, type Revision } from "../types";

const REV_STATUS: Record<string, string> = { draft: "Brouillon", sent: "Envoyé", accepted: "Accepté", superseded: "Remplacé" };

export default function QuoteTab({ job, onChanged }: { job: JobDetail; onChanged: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [acceptedBy, setAcceptedBy] = useState(job.clientContact || job.clientName);
  const [amendReason, setAmendReason] = useState("");

  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => api<{ templates: { id: string; name: string; client: string }[] }>("/templates").then((r) => r.templates),
  });

  const run = useMutation({
    mutationFn: async ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      api<unknown>(`/jobs/${job.id}${path}`, { method, body }),
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["job", job.id] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      onChanged();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const details = err.details as { missing?: string[]; contributionPct?: number; threshold?: number } | null;
        let msg = err.message;
        if (details?.missing?.length) msg += ` (${details.missing.join(", ")})`;
        if (details?.threshold !== undefined) msg += ` — contribution ${Number(details.contributionPct).toFixed(1)} %, seuil ${details.threshold} %`;
        setError(msg);
      } else setError("Erreur inattendue");
    },
  });

  const rev = job.currentRevision;
  const locked = ["accepted", "closed", "cancelled"].includes(job.status) && job.status !== "accepted"
    ? true
    : ["closed", "cancelled"].includes(job.status);
  const accepted = job.status === "accepted";
  const isDraft = rev?.status === "draft";
  const isSent = rev?.status === "sent";
  const canApproveNow = isDraft && rev?.costing.status === "approval_required" && can("approve")
    && !(rev.approval && rev.approval.total === rev.totals.total);
  const approvalValid = !!rev?.approval && rev.approval.total === rev.totals.total;

  return (
    <div className="stack" style={{ gap: 16 }}>
      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <div className="row between">
          <h2 style={{ margin: 0 }}>Devis {rev ? <span className="muted small">· révision {rev.revisionNo} · {REV_STATUS[rev.status]}</span> : <span className="muted small">· aucun</span>}</h2>
          <div className="row">
            {!rev || isDraft ? (
              <button className="primary" disabled={locked || run.isPending} onClick={() => run.mutate({ path: "/quote/price", method: "POST", body: {} })}>
                {rev ? "Recalculer le prix" : "Chiffrer le devis"}
              </button>
            ) : null}
            {canApproveNow && (
              <button className="primary" disabled={run.isPending} onClick={() => run.mutate({ path: "/quote/approve", method: "POST", body: { note: "Approved in SurveyPad" } })}>
                Approuver (contribution {rev!.costing.contributionPct.toFixed(1)} %)
              </button>
            )}
            {isDraft && (
              <button className="primary" disabled={run.isPending} onClick={() => run.mutate({ path: "/quote/send", method: "POST", body: {} })}>Envoyer au client</button>
            )}
            {isSent && !locked && (
              <>
                <input style={{ width: 190 }} placeholder="Accepté par (nom)" value={acceptedBy} onChange={(e) => setAcceptedBy(e.target.value)} />
                <button className="primary" disabled={run.isPending} onClick={() => run.mutate({ path: "/quote/accept", method: "POST", body: { acceptedBy } })}>Marquer accepté</button>
              </>
            )}
            {isSent && !locked && (
              <button className="small" disabled={run.isPending} onClick={() => run.mutate({ path: "/quote/amend", method: "POST", body: { reason: amendReason || "Client amendment" } })}>
                Créer une révision
              </button>
            )}
            {isDraft && (
              <button className="danger small" disabled={run.isPending} onClick={() => run.mutate({ path: "/quote/revisions/current", method: "DELETE" })}>Supprimer le brouillon</button>
            )}
          </div>
        </div>

        {rev && (
          <div className="stack" style={{ marginTop: 14 }}>
            {job.surveyDirty && <div className="alert warn" style={{ marginBottom: 0 }}>Le relevé a changé depuis sa validation : revalidez-le puis recalculez le devis avant l'envoi.</div>}
            {rev.warnings.length > 0 && (
              <div className="alert warn" style={{ marginBottom: 0 }}>
                {rev.warnings.map((w) => <div key={w}>⚠ {w}</div>)}
              </div>
            )}
            {rev.missing.length > 0 && (
              <div className="alert error" style={{ marginBottom: 0 }}>
                Tarifs manquants : {rev.missing.join(" ; ")}
              </div>
            )}
            {rev.approval && (
              <div className={`alert ${approvalValid ? "ok" : "warn"}`} style={{ marginBottom: 0 }}>
                Approuvé par {rev.approval.byName} le {new Date(rev.approval.at).toLocaleString("fr-FR")} pour {money(rev.approval.total)}
                {!approvalValid && " — ce montant ne correspond plus au prix actuel : une nouvelle approbation est nécessaire."}
              </div>
            )}
            {rev.costing.status === "approval_required" && !approvalValid && (
              <div className="alert error" style={{ marginBottom: 0 }}>
                Contribution {rev.costing.contributionPct.toFixed(1)} % sous le seuil d'approbation : un manager ou un administrateur doit approuver ce prix exact.
              </div>
            )}
            {rev.sent && (
              <div className="small muted">
                Envoyé le {new Date(rev.sent.at).toLocaleString("fr-FR")} par {rev.sent.byName} à {rev.sent.deliveredTo}
              </div>
            )}
            {rev.accepted && <div className="small">Accepté le {new Date(rev.accepted.at).toLocaleString("fr-FR")} par {rev.accepted.byName}</div>}
          </div>
        )}
      </div>

      {rev && <RevisionView rev={rev} />}

      {!rev && (
        <div className="card empty">
          Aucun devis chiffré. Complétez le relevé (onglet Relevé), validez-le, puis cliquez sur <strong>Chiffrer le devis</strong>.
          {locked && <div style={{ marginTop: 8 }}>Ce dossier est verrouillé ({job.status}).</div>}
        </div>
      )}

      <PricingSetup job={job} templates={templates.data ?? []} />

      {job.revisions.length > 0 && (
        <div className="card">
          <h2>Révisions</h2>
          <p className="small muted">* quantité achetée, perte incluse.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>N°</th><th>Statut</th><th className="num">Total</th><th className="num">Contribution</th><th>Créée le</th><th>Envoyée le</th><th>Motif</th></tr>
              </thead>
              <tbody>
                {[...job.revisions].reverse().map((r) => (
                  <tr key={r.id}>
                    <td className="mono">R{r.revisionNo}</td>
                    <td><span className={`chip ${r.status === "accepted" ? "ok" : r.status === "draft" ? "warn" : r.status === "superseded" ? "" : "accent"}`}>{REV_STATUS[r.status]}</span></td>
                    <td className="num mono">{money(r.totals.total)}</td>
                    <td className="num mono">{r.costing.contributionPct.toFixed(1)} %</td>
                    <td className="small">{new Date(r.createdAt).toLocaleDateString("fr-FR")}</td>
                    <td className="small">{r.sent ? new Date(r.sent.at).toLocaleDateString("fr-FR") : "—"}</td>
                    <td className="small muted">{r.amendmentReason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isSent && (
            <div className="row" style={{ marginTop: 12 }}>
              <input className="grow" placeholder="Motif de la révision (visible dans l'historique)" value={amendReason} onChange={(e) => setAmendReason(e.target.value)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RevisionView({ rev }: { rev: Revision }) {
  const c: Costing = rev.costing;
  const byRoom = new Map<string, Line[]>();
  for (const l of rev.lines) {
    const key = l.roomId ?? "—";
    const arr = byRoom.get(key) ?? [];
    arr.push(l);
    byRoom.set(key, arr);
  }
  return (
    <div className="split">
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: "14px 16px 4px" }}><h2 style={{ margin: 0 }}>Lignes du devis</h2></div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Pièce</th><th>Poste</th><th>Cat.</th><th className="num">Qté</th><th className="num">Coût U.</th><th className="num">Prix U.</th><th className="num">Coût</th><th className="num">Vente</th></tr>
            </thead>
            <tbody>
              {rev.lines.map((l, i) => (
                <tr key={i}>
                  <td className="small">{l.room}</td>
                  <td>
                    <div>{l.task}{l.missingRate && <span className="chip late" style={{ marginLeft: 6 }}>tarif manquant</span>}</div>
                    {l.product && <div className="muted small">{l.product}</div>}
                    {l.note && <div className="muted small">{l.note}</div>}
                  </td>
                  <td className="small">{l.category}</td>
                  <td className="num mono" title={l.wastePct > 0 ? `${l.quantity.toFixed(2)} ${l.unit} + ${l.wastePct} % de perte` : undefined}>
                    {l.wastePct > 0 ? `${(l.quantity * (1 + l.wastePct / 100)).toFixed(2)}*` : l.quantity.toFixed(2)} <span className="muted small">{l.unit}</span>
                  </td>
                  <td className="num mono">{money(l.costRate)}</td>
                  <td className="num mono">{money(l.sellRate)}</td>
                  <td className="num mono">{money(l.cost)}</td>
                  <td className="num mono"><strong>{money(l.sell)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="stack">
        <div className="card">
          <h2>Totaux</h2>
          <dl className="dl">
            <dt>Sous-total</dt><dd className="mono">{money(rev.totals.subtotal)}</dd>
            <dt>TVA {rev.totals.reverseCharge ? "(autoliquidation)" : `(${rev.totals.vatPct} %)`}</dt><dd className="mono">{money(rev.totals.vat)}</dd>
            <dt><strong>Total</strong></dt><dd className="mono"><strong>{money(rev.totals.total)}</strong></dd>
            <dt>Surface</dt><dd className="mono">{rev.totals.area.toFixed(2)} m²</dd>
          </dl>
        </div>
        <div className="card">
          <h2>Contribution</h2>
          <div className="stat-row">
            <div className="stat"><div className="label">Coût</div><div className="value">{money(c.cost)}</div></div>
            <div className="stat"><div className="label">Vente HT</div><div className="value">{money(c.sell)}</div></div>
            <div className="stat"><div className="label">Marge brute</div><div className="value">{money(c.margin)}</div></div>
            <div className="stat"><div className="label">Contribution</div><div className="value">{money(c.contribution)}</div></div>
            <div className="stat"><div className="label">Taux</div><div className="value">{c.contributionPct.toFixed(1)} %</div></div>
            <div className="stat">
              <div className="label">Statut</div>
              <div style={{ marginTop: 4 }}>
                <span className={`chip ${c.status === "on_target" ? "ok" : c.status === "below_target" ? "warn" : "late"}`}>
                  {c.status === "on_target" ? "Dans la cible" : c.status === "below_target" ? "Sous la cible" : "Approbation requise"}
                </span>
              </div>
            </div>
          </div>
          <dl className="dl" style={{ marginTop: 12 }}>
            <dt>Frais dossier</dt><dd className="mono">{money(c.jobCosts)}</dd>
            <dt>Charges salariales</dt><dd className="mono">{money(c.employment)}</dd>
            <dt>Véhicules</dt><dd className="mono">{money(c.van)}</dd>
            <dt>Remise</dt><dd className="mono">{money(c.rebate)}</dd>
            <dt>Jours pose{c.daysEstimated ? " (estimés)" : ""}</dt><dd className="mono">{c.days} j × {c.fitters} poseur{c.fitters > 1 ? "s" : ""}</dd>
            <dt>Main d'œuvre</dt><dd className="mono">{money(c.labour)}</dd>
          </dl>
        </div>
        <div className="card">
          <h2>Synthèse par pièce</h2>
          <table>
            <thead><tr><th>Pièce</th><th className="num">Surface</th><th className="num">Vente</th></tr></thead>
            <tbody>
              {rev.rooms.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}{r.count > 1 ? ` ×${r.count}` : ""}</td>
                  <td className="num mono">{(r.area * r.count).toFixed(2)} m²</td>
                  <td className="num mono">{money(r.sell)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function PricingSetup({ job, templates }: { job: JobDetail; templates: { id: string; name: string; client: string }[] }) {
  const qc = useQueryClient();
  const [pricing, setPricing] = useState(() => job.pricing as Record<string, unknown>);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Re-sync the form when the server copy changes (e.g. after another action).
  const pricingKey = JSON.stringify(job.pricing);
  const [lastKey, setLastKey] = useState(pricingKey);
  if (pricingKey !== lastKey) {
    setLastKey(pricingKey);
    setPricing(job.pricing as Record<string, unknown>);
  }

  const save = useMutation({
    mutationFn: () => api(`/jobs/${job.id}`, { method: "PATCH", body: { pricing, version: job.version } }),
    onSuccess: () => {
      setError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      qc.invalidateQueries({ queryKey: ["job", job.id] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Erreur"),
  });

  const basis = (pricing.basis as string) ?? "standard";
  const external = (pricing.external ?? { lines: [], budget: {} }) as {
    lines: { id: string; description: string; category: "Materials" | "Labour" | "Consumables" | "Other"; price: number }[];
    budget: { labour: number; stock: number; floor: number; oneOff: number; subcontract: number };
  };
  const set = (patch: Record<string, unknown>) => setPricing((p) => ({ ...p, ...patch }));
  const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

  return (
    <div className="card">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Mode de prix et réglages du dossier</h2>
        <button className="primary small" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Enregistrement…" : "Enregistrer les réglages"}</button>
      </div>
      {error && <div className="alert error" style={{ marginTop: 10 }}>{error}</div>}
      {saved && <div className="alert ok" style={{ marginTop: 10 }}>Réglages enregistrés. Recalculez le devis pour les prendre en compte.</div>}
      <div className="form-grid wide" style={{ marginTop: 12 }}>
        <label className="field">
          <span>Mode de prix</span>
          <select value={basis} onChange={(e) => set({ basis: e.target.value })}>
            <option value="standard">Standard (coût + marge)</option>
            <option value="fixed">Prix fixe par pièce (modèle)</option>
            <option value="external">Devis préparé sous Excel</option>
          </select>
        </label>
        {basis === "fixed" && (
          <label className="field">
            <span>Modèle de prix fixe</span>
            <select value={(pricing.templateId as string) ?? ""} onChange={(e) => set({ templateId: e.target.value || null })}>
              <option value="">— Aucun —</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.client ? ` · ${t.client}` : ""}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span>Jours de pose (vide = estimé)</span><input type="number" min={0.5} step="0.5" value={(pricing.days as number | null) ?? ""} onChange={(e) => set({ days: e.target.value === "" ? null : Math.max(0.5, Number(e.target.value)) })} /></label>
        <label className="field"><span>Poseurs</span><input type="number" min={1} step={1} value={n(pricing.fitters, 2)} onChange={(e) => set({ fitters: Math.max(1, Math.round(Number(e.target.value) || 1)) })} /></label>
        <label className="field"><span>Hôtels (£)</span><input type="number" min={0} step="0.01" value={n(pricing.hotels)} onChange={(e) => set({ hotels: Number(e.target.value) || 0 })} /></label>
        <label className="field"><span>Parking (£)</span><input type="number" min={0} step="0.01" value={n(pricing.parking)} onChange={(e) => set({ parking: Number(e.target.value) || 0 })} /></label>
        <label className="field"><span>Locations (£)</span><input type="number" min={0} step="0.01" value={n(pricing.hire)} onChange={(e) => set({ hire: Number(e.target.value) || 0 })} /></label>
        <label className="field"><span>Bennes (£)</span><input type="number" min={0} step="0.01" value={n(pricing.skips)} onChange={(e) => set({ skips: Number(e.target.value) || 0 })} /></label>
        <label className="field"><span>Autres frais (£)</span><input type="number" min={0} step="0.01" value={n(pricing.otherCosts)} onChange={(e) => set({ otherCosts: Number(e.target.value) || 0 })} /></label>
        <label className="field"><span>Remise (%)</span><input type="number" min={0} max={100} step="0.5" value={n(pricing.rebatePct)} onChange={(e) => set({ rebatePct: Number(e.target.value) || 0 })} /></label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="check"><input type="checkbox" checked={!!pricing.reverseCharge} onChange={(e) => set({ reverseCharge: e.target.checked })} />Autoliquidation de TVA</label>
        <label className="check"><input type="checkbox" checked={!!pricing.showRoomPrices} onChange={(e) => set({ showRoomPrices: e.target.checked })} />Montrer le prix par pièce sur le devis client</label>
      </div>
      {basis === "external" && (
        <div style={{ marginTop: 14 }}>
          <h3>Lignes du devis Excel</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Description</th><th>Catégorie</th><th className="num">Prix (£)</th><th /></tr></thead>
              <tbody>
                {external.lines.map((l, idx) => (
                  <tr key={l.id}>
                    <td><input value={l.description} onChange={(e) => set({ external: { ...external, lines: external.lines.map((x) => x.id === l.id ? { ...x, description: e.target.value } : x) } })} /></td>
                    <td>
                      <select value={l.category} onChange={(e) => set({ external: { ...external, lines: external.lines.map((x) => x.id === l.id ? { ...x, category: e.target.value as typeof l.category } : x) } })}>
                        {["Materials", "Labour", "Consumables", "Other"].map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td><input type="number" min={0} step="0.01" value={l.price} onChange={(e) => set({ external: { ...external, lines: external.lines.map((x) => x.id === l.id ? { ...x, price: Number(e.target.value) || 0 } : x) } })} /></td>
                    <td><button type="button" className="small ghost" onClick={() => set({ external: { ...external, lines: external.lines.filter((x) => x.id !== l.id) } })}>Retirer</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="small" style={{ marginTop: 8 }} onClick={() => set({ external: { ...external, lines: [...external.lines, { id: crypto.randomUUID(), description: "", category: "Labour", price: 0 }] } })}>+ Ligne</button>
          <h3 style={{ marginTop: 16 }}>Budget de coûts</h3>
          <div className="form-grid">
            {(["labour", "stock", "floor", "oneOff", "subcontract"] as const).map((k) => (
              <label className="field" key={k}>
                <span>{{ labour: "Main d'œuvre", stock: "Stock et consommables", floor: "Revêtements", oneOff: "Achats ponctuels", subcontract: "Sous-traitance" }[k]} (£)</span>
                <input type="number" min={0} step="0.01" value={external.budget?.[k] ?? 0} onChange={(e) => set({ external: { ...external, budget: { ...external.budget, [k]: Number(e.target.value) || 0 } } })} />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
