import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { money, type Rate, type RateBook } from "../types";

interface Preview {
  name: string;
  activeBook: RateBook | null;
  counts: { rows: number; added: number; changed: number; removed: number };
  added: string[];
  removed: string[];
  changed: { task: string; from: number | null; to: number | null }[];
  missingAutomatic: string[];
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const CATEGORIES = ["Materials", "Labour", "Consumables", "Other"];

function csvToRates(text: string): { rows: Record<string, unknown>[]; problems: string[] } {
  const table = parseCsv(text);
  const problems: string[] = [];
  if (!table.length) return { rows: [], problems: ["Fichier vide"] };
  const header = table[0]!.map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  if (col("task") === -1) return { rows: [], problems: ["Colonne « task » introuvable en première ligne (task,unit,category,cost,basis,group,note)"] };
  const rows: Record<string, unknown>[] = [];
  table.slice(1).forEach((r, idx) => {
    const get = (name: string) => { const i = col(name); return i === -1 ? "" : (r[i] ?? "").trim(); };
    const task = get("task");
    if (!task) { problems.push(`Ligne ${idx + 2} : tâche vide`); return; }
    const costRaw = get("cost").replace(/[£,\s]/g, "");
    const cost = costRaw === "" ? null : Number(costRaw);
    if (cost !== null && !Number.isFinite(cost)) { problems.push(`Ligne ${idx + 2} : coût invalide « ${get("cost")} »`); return; }
    const category = CATEGORIES.includes(get("category")) ? get("category") : "Labour";
    const basis = get("basis") === "sell" ? "sell" : "cost";
    rows.push({ task, unit: get("unit") || "m2", category, cost, basis, group: get("group"), note: get("note") });
  });
  return { rows, problems };
}

export default function RatesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [csvText, setCsvText] = useState("");
  const [bookName, setBookName] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  const books = useQuery({ queryKey: ["rate-books"], queryFn: () => api<{ books: RateBook[] }>("/rate-books").then((r) => r.books) });
  const active = books.data?.find((b) => b.status === "active") ?? null;
  const bookId = selectedId ?? active?.id ?? null;
  const detail = useQuery({
    queryKey: ["rate-book", bookId],
    queryFn: () => api<{ book: RateBook; items: Rate[] }>(`/rate-books/${bookId}`),
    enabled: !!bookId,
  });

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (detail.data?.items ?? []).filter((r) => !q || r.task.toLowerCase().includes(q) || r.category.toLowerCase().includes(q));
  }, [detail.data, search]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["rate-books"] });
    qc.invalidateQueries({ queryKey: ["rate-book"] });
    qc.invalidateQueries({ queryKey: ["active-rates"] });
  };

  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : "Erreur");

  const runPreview = useMutation({
    mutationFn: async () => {
      const parsed = csvToRates(csvText);
      setProblems(parsed.problems);
      if (!parsed.rows.length) throw new ApiError(422, "empty", "Aucune ligne exploitable dans le CSV");
      const name = bookName.trim() || `Import ${new Date().toLocaleDateString("en-GB")}`;
      return api<Preview>("/rate-books/import/preview", { method: "POST", body: { name, source, rows: parsed.rows } });
    },
    onSuccess: (p) => { setError(null); setPreview(p); },
    onError: fail,
  });

  const commit = useMutation({
    mutationFn: async () => {
      const parsed = csvToRates(csvText);
      const name = bookName.trim() || preview?.name || "Import";
      return api<{ book: RateBook }>("/rate-books/import/commit", { method: "POST", body: { name, source, rows: parsed.rows } });
    },
    onSuccess: (r) => {
      setError(null);
      setNotice(`Version brouillon ${r.book.version} créée. Activez-la pour l'utiliser.`);
      setPreview(null);
      setSelectedId(r.book.id);
      invalidate();
    },
    onError: fail,
  });

  const activate = useMutation({
    mutationFn: (id: string) => api(`/rate-books/${id}/activate`, { method: "POST" }),
    onSuccess: () => { setError(null); setNotice("Tarif activé."); invalidate(); },
    onError: fail,
  });

  const loadActiveCsv = async () => {
    if (!active) return;
    try {
      const d = await api<{ book: RateBook; items: Rate[] }>(`/rate-books/${active.id}`);
      const header = "task,unit,category,cost,basis,group,note";
      const lines = d.items.map((r) => [r.task, r.unit, r.category, r.cost === null ? "" : String(r.cost), r.basis, r.group, r.note]
        .map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(","));
      setCsvText([header, ...lines].join("\n"));
      setBookName(`Copie de ${d.book.name} (v${d.book.version})`);
      setPreview(null);
      setNotice("Tarif actif chargé dans l'éditeur. Modifiez les coûts puis prévisualisez.");
    } catch (err) { fail(err); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tarifs</h1>
          <div className="sub">Books versionnés — un import crée une nouvelle version, l'ancienne reste consultable</div>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Version</th><th>Nom</th><th>Statut</th><th className="num">Tâches</th><th>Créé</th><th>Activé</th><th>Source</th><th /></tr></thead>
            <tbody>
              {(books.data ?? []).map((b) => (
                <tr key={b.id} className="clickable" onClick={() => setSelectedId(b.id)} style={{ background: b.id === bookId ? "var(--surface-2)" : undefined }}>
                  <td className="mono">v{b.version}</td>
                  <td><strong>{b.name}</strong></td>
                  <td><span className={`chip ${b.status === "active" ? "ok" : b.status === "draft" ? "warn" : ""}`}>{b.status === "active" ? "Actif" : b.status === "draft" ? "Brouillon" : "Archivé"}</span></td>
                  <td className="num">{b.itemCount ?? "—"}</td>
                  <td className="small">{new Date(b.createdAt).toLocaleDateString("fr-FR")}</td>
                  <td className="small">{b.activatedAt ? new Date(b.activatedAt).toLocaleDateString("fr-FR") : "—"}</td>
                  <td className="small muted">{b.source || "—"}</td>
                  <td>
                    {can("rates") && b.status !== "active" && (
                      <button className="small primary" onClick={(e) => { e.stopPropagation(); activate.mutate(b.id); }}>Activer</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {detail.data && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row between">
            <h2 style={{ margin: 0 }}>{detail.data.book.name} <span className="muted small">· v{detail.data.book.version}</span></h2>
            <input style={{ maxWidth: 280 }} placeholder="Rechercher une tâche…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>Tâche</th><th>Catégorie</th><th>Unité</th><th className="num">Coût</th><th>Base</th><th>Note</th></tr></thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.task}>
                    <td>{r.task}</td>
                    <td className="small">{r.category}</td>
                    <td className="small mono">{r.unit}</td>
                    <td className="num mono">{r.basis === "sell" ? <span title="Prix de vente : le coût est déduit de la marge">{money(r.cost)} <span className="pill-badge">sell</span></span> : money(r.cost)}</td>
                    <td className="small">{r.basis}</td>
                    <td className="small muted">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {can("rates") && (
        <div className="card" style={{ marginTop: 16 }}>
          <h2>Importer une grille de tarifs (CSV)</h2>
          <p className="small muted">
            Colonnes : <code>task,unit,category,cost,basis,group,note</code> — même format que le classeur Export Excel de Crown (enregistrer l'onglet en CSV).
            Un import ne remplace jamais le tarif actif : il crée une version brouillon à prévisualiser puis activer.
          </p>
          <div className="form-grid wide">
            <label className="field"><span>Nom de la version</span><input value={bookName} onChange={(e) => setBookName(e.target.value)} placeholder="Ex. Tarif fournisseur avril 2027" /></label>
            <label className="field"><span>Source</span><input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Ex. Grille fournisseur / fichier Excel" /></label>
          </div>
          <label className="field" style={{ marginTop: 10 }}>
            <span>CSV</span>
            <textarea style={{ minHeight: 160, fontFamily: "var(--font-mono)", fontSize: 12.5 }} value={csvText} onChange={(e) => { setCsvText(e.target.value); setPreview(null); }} placeholder="task,unit,category,cost,basis,group,note" />
          </label>
          <div className="row" style={{ marginTop: 10 }}>
            <input
              type="file" accept=".csv,text/csv" style={{ maxWidth: 260 }}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setCsvText(await f.text());
                setPreview(null);
                if (!bookName) setBookName(f.name.replace(/\.csv$/i, ""));
              }}
            />
            <button className="small" onClick={loadActiveCsv} disabled={!active}>Charger le tarif actif comme base</button>
            <button className="small primary" onClick={() => runPreview.mutate()} disabled={runPreview.isPending || !csvText.trim()}>{runPreview.isPending ? "Analyse…" : "Prévisualiser"}</button>
            {preview && (
              <button className="small primary" onClick={() => commit.mutate()} disabled={commit.isPending}>{commit.isPending ? "Création…" : "Créer la version brouillon"}</button>
            )}
          </div>
          {problems.length > 0 && (
            <div className="alert warn" style={{ marginTop: 10 }}>
              Lignes ignorées :<ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}
          {preview && (
            <div className="alert info" style={{ marginTop: 10 }}>
              <strong>{preview.counts.rows}</strong> lignes : {preview.counts.added} ajoutées, {preview.counts.changed} modifiées, {preview.counts.removed} retirées par rapport au tarif actif.
              {preview.added.length > 0 && <div className="small">Ajoutées : {preview.added.slice(0, 8).join(", ")}{preview.added.length > 8 ? "…" : ""}</div>}
              {preview.changed.length > 0 && <div className="small">Modifiées : {preview.changed.slice(0, 6).map((c) => `${c.task} (${money(c.from)} → ${money(c.to)})`).join(" ; ")}{preview.changed.length > 6 ? "…" : ""}</div>}
              {preview.removed.length > 0 && <div className="small">Retirées : {preview.removed.slice(0, 8).join(", ")}{preview.removed.length > 8 ? "…" : ""}</div>}
              {preview.missingAutomatic.length > 0 && (
                <div className="alert warn" style={{ marginTop: 8, marginBottom: 0 }}>
                  Tâches automatiques absentes de l'import ({preview.missingAutomatic.length}) : ces relevés ne pourront pas être chiffrés entièrement — {preview.missingAutomatic.slice(0, 6).join(", ")}{preview.missingAutomatic.length > 6 ? "…" : ""}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
