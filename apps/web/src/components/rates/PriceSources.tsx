import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { materialName } from "@surveypad/engine";
import { api } from "../../api";
import { useMaterials, usePriceSources, useProducts } from "../../hooks";
import { money, type PriceSource, type SourceUpdate } from "../../types";
import { pushUndo } from "../../undo";
import { CHECK_BORDER, count, FileButton, formOf, Names, Note, SkippedList, useAction, useRefresh, when, type Message, type Skipped } from "./shared";
import { StockPanel, StockRow } from "./WarehouseStock";

const TYPES = { excel: "Excel file", pdf: "PDF price list", portal: "Supplier portal" };
const COVERS = { products: "Products (floorcoverings, underlay, nosings)", rates: "Task rates workbook" };
const SCHEDULES = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", manual: "When asked" };
const CATEGORIES: [string, string][] = ["Materials", "Labour", "Consumables", "Other"].map((c) => [c, c]);

type Draft = Required<Pick<PriceSource, "name" | "supplier" | "type" | "covers" | "schedule" | "link" | "notes" | "owner" | "login">> & { id?: string };
const NEW: Draft = { name: "", supplier: "", type: "excel", covers: "products", schedule: "monthly", link: "", notes: "", owner: "", login: "" };
const draftOf = (s: PriceSource): Draft => ({
  id: s.id, name: s.name, supplier: s.supplier, type: s.type, covers: s.covers, schedule: s.schedule, link: s.link ?? "", notes: s.notes ?? "", owner: s.owner ?? "", login: s.login ?? "",
});
const isLink = (url = "") => /^https?:\/\//i.test(url);
const Link = ({ url = "" }) => (isLink(url) ? <a href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\//i, "").slice(0, 48)}</a> : <>{url}</>);

type Row = Record<string, unknown> & { name?: string; task?: string };
type Raw = { finish?: string; category?: string };
interface Diff { added: string[]; changed: { name: string; change: string }[]; same: number; removed: string[] }
interface Read { fileName: string; sheet: string; rows: Row[]; skipped: Skipped<Raw>[]; diff: Diff }

export default function PriceSources() {
  const sources = usePriceSources(), list = sources.data ?? [], refresh = useRefresh(), removal = useAction();
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<Draft | null>(null), [open, setOpen] = useState<string | null>(params.get("source")), [remove, setRemove] = useState<string | null>(null), [pending, setPending] = useState<Read | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // Jobs and SLAs links here with the source that is due.
  useEffect(() => { if (params.has("source")) setParams({}, { replace: true }); }, [params, setParams]);
  const show = (id: string | null) => { setOpen(id); setPending(null); setMessage(null); };
  const current = list.find((s) => s.id === open);
  const confirmRemove = (s: PriceSource) => removal.run(async () => {
    await api(`/price-sources/${s.id}`, { method: "DELETE" });
    setRemove(null);
    if (open === s.id) show(null);
    await refresh();
  });
  return (
    <>
      <section className="panel stack" id="price-sources">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <h2>Price sources</h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 13, maxWidth: "76ch" }}>Where product prices come from and how often they should be updated: each supplier, plus Crown's own product list. When a source is due, it shows here and on Jobs and SLAs with Update now. Each source only changes its own products.</p>
          </div>
          {!edit && <button className="btn small primary" onClick={() => setEdit(NEW)}>Add a source</button>}
        </div>
        {edit && <SourceForm key={edit.id ?? "new"} source={edit} onClose={() => setEdit(null)} />}
        <Note message={removal.message} />
        {sources.error && <div className="note bad" style={{ margin: 0 }}>The price sources couldn't be read. {sources.error.message}</div>}
        <div className="tablewrap"><table>
          <thead><tr><th>Source</th><th>Type</th><th>Prices</th><th>Update</th><th>Last updated</th><th>Next due</th><th /></tr></thead>
          <tbody>
            <StockRow onOpen={() => show(open === "stock" ? null : "stock")} />
            {list.map((s) => (
              <tr key={s.id}>
                <td><b>{s.name}</b><div className="muted" style={{ fontSize: 12 }}>{s.supplier}{s.owner && ` · ${s.owner}`}{s.link && <> · <Link url={s.link} /></>}</div></td>
                <td>{TYPES[s.type]}</td>
                <td>{s.covers === "rates" ? "Task rates" : <>Products<div className="muted" style={{ fontSize: 12 }}>{count(s.productCount, "product")}</div></>}</td>
                <td>{SCHEDULES[s.schedule]}</td>
                <td>{s.lastAt ? <>{when(s.lastAt)}<div className="muted" style={{ fontSize: 12 }}>{s.lastByName}</div></> : <span className="muted">Never</span>}</td>
                <td>{s.schedule === "manual" ? <span className="muted">When asked</span> : s.due ? <b style={{ color: "var(--bad)" }}>{s.nextDue ? `Due ${when(s.nextDue)}` : "Due now"}</b> : when(s.nextDue)}</td>
                <td><div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                  <button className={`btn small${s.due ? " primary" : ""}`} onClick={() => show(s.id)}>Update now</button>
                  <button className="btn small" onClick={() => setEdit(draftOf(s))}>Edit</button>
                  {!s.builtIn && (remove === s.id ? <>
                    <button className="btn small danger" style={{ whiteSpace: "nowrap" }} disabled={removal.busy} onClick={() => confirmRemove(s)}>Confirm remove (and its {count(s.productCount, "product")})</button>
                    <button className="btn small" onClick={() => setRemove(null)}>Keep</button>
                  </> : <button className="btn small" onClick={() => setRemove(s.id)}>Remove</button>)}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {open === "stock" && <StockPanel onClose={() => show(null)} />}
        {current && <SourcePanel key={current.id} source={current} message={message} setMessage={setMessage} onRead={setPending} onClose={() => show(null)} />}
        <ProductLookup sources={list} />
      </section>
      {current && pending && <SourcePreview key={pending.fileName} source={current} read={pending} setRead={setPending} onDone={(text) => { setPending(null); setMessage({ text }); }} />}
    </>
  );
}

function SourceForm({ source, onClose }: { source: Draft; onClose: () => void }) {
  const [d, setD] = useState(source), { busy, message, run } = useAction(), refresh = useRefresh();
  const line = (k: "name" | "supplier" | "link" | "owner" | "login" | "notes", placeholder: string) => ({ value: d[k], placeholder, maxLength: k === "notes" ? 1000 : 200, onChange: (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value }) });
  const choice = (k: "type" | "covers" | "schedule", options: Record<string, string>) => (
    <select value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })}>{Object.entries(options).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { id, ...body } = d, { id: _id, ...before } = source;
      const put = (data: typeof body, to: string) => api(`/price-sources/${to}`, { method: "PUT", body: data });
      if (id) { await put(body, id); pushUndo(`Price source ${d.name}`, async () => { await put(before, id); await refresh(); }); }
      else {
        const made = await api<{ source: PriceSource }>("/price-sources", { method: "POST", body });
        pushUndo(`Price source ${d.name} added`, async () => { await api(`/price-sources/${made.source.id}`, { method: "DELETE" }); await refresh(); });
      }
      await refresh();
      onClose();
    });
  };
  return (
    <form className="panel stack" style={CHECK_BORDER} onSubmit={submit}>
      <h3 style={{ margin: 0 }}>{d.id ? "Edit price source" : "Add a price source"}</h3>
      <div className="form">
        <label className="field"><span>Name</span><input {...line("name", "e.g. Heckmondwike trade price list")} /></label>
        <label className="field"><span>Supplier</span><input {...line("supplier", "e.g. Heckmondwike FB")} /></label>
        <label className="field"><span>Type</span>{choice("type", TYPES)}<small className="muted">SurveyPad reads Excel and CSV files, not PDFs. For a PDF price list, put its prices in the template.</small></label>
        <label className="field"><span>Prices</span>{choice("covers", COVERS)}</label>
        <label className="field wide"><span>Link</span><input {...line("link", "Portal web address, or where the file is kept (e.g. SharePoint)")} maxLength={500} /></label>
        <label className="field"><span>Update</span>{choice("schedule", SCHEDULES)}</label>
        <label className="field"><span>Looked after by</span><input {...line("owner", "e.g. Purchasing")} /></label>
        <label className="field wide"><span>Where the log-in is kept</span><input {...line("login", "e.g. Crown password manager, Purchasing folder")} /><small className="muted">Never type a username or password here. SurveyPad doesn't store log-ins.</small></label>
        <label className="field wide"><span>Notes</span><input {...line("notes", "e.g. Use the net trade column, prices per m²")} /></label>
      </div>
      <div className="err" role="alert">{message?.text}</div>
      <div className="row" style={{ gap: 8 }}><button type="submit" className="btn primary" disabled={busy}>Save source</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

interface PanelProps { source: PriceSource; message: Message | null; setMessage: (m: Message | null) => void; onRead: (r: Read | null) => void; onClose: () => void }
function SourcePanel({ source: s, message, setMessage, onRead, onClose }: PanelProps) {
  const action = useAction(), refresh = useRefresh(), products = s.covers === "products", history = s.history ?? [];
  const start = () => { setMessage(null); onRead(null); };
  const upload = (file: File) => { start(); void action.run(async () => { onRead(await api<Read>(`/price-sources/${s.id}/upload`, { method: "POST", body: formOf(file) })); }); };
  const undo = () => { start(); void action.run(async () => { await api(`/price-sources/${s.id}/undo`, { method: "POST" }); await refresh(); return "Last update undone."; }); };
  return (
    <div className="panel stack" style={CHECK_BORDER}>
      <div className="row" style={{ justifyContent: "space-between" }}><h3 style={{ margin: 0 }}>Update {s.name}</h3><button className="btn small" onClick={onClose}>Close</button></div>
      {s.type === "portal" ? (
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
          <li>{isLink(s.link) ? <a className="btn small" href={s.link} target="_blank" rel="noopener noreferrer">Open {s.supplier || "the"} portal</a> : "Open the supplier's portal"} in a new tab and sign in{s.login && ` (log-in kept: ${s.login})`}.</li>
          <li>Download the price list as Excel or CSV.</li>
          <li>Upload it here.</li>
        </ol>
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{s.link && <>File kept at: <Link url={s.link} />. </>}{s.type === "pdf" ? "SurveyPad can't read a PDF: put its prices in the template, then upload the Excel file." : "Upload the latest Excel file."}</p>
      )}
      {products && <p className="muted" style={{ margin: 0, fontSize: 13 }}>The file needs the template's columns: product, finish (as named in the Materials table), cost, supplier, unit for nosings, and manufacturer. It replaces this source's whole list.</p>}
      {s.notes && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Notes: {s.notes}</p>}
      <div className="row" style={{ gap: 8 }}>
        <FileButton label={action.busy ? "Please wait…" : "Upload Excel or CSV"} accept=".xlsx,.xlsm,.csv" disabled={action.busy} onFile={upload} />
        <button className="btn small" disabled={action.busy} onClick={() => action.save(`/price-sources/${s.id}/workbook`)}>Download template{products && s.productCount > 0 && " with its products"}</button>
        {s.hasPrevious && <button className="btn small" disabled={action.busy} onClick={undo}>Undo last update</button>}
      </div>
      <Note message={action.message ?? message} />
      {history.length > 0 && (
        <details><summary style={{ cursor: "pointer", fontSize: 13 }}>Update history ({history.length})</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13 }}>{history.slice(0, 20).map((h) => <li key={h.at}>{when(h.at)} by {h.by}: {h.file}, {h.changed} changed, {h.added} new{h.removed > 0 && `, ${h.removed} removed`}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function SourcePreview({ source: s, read, setRead, onDone }: { source: PriceSource; read: Read; setRead: (r: Read | null) => void; onDone: (text: string) => void }) {
  const materials = useMaterials().data ?? [], refresh = useRefresh(), { busy, message, run } = useAction();
  const products = s.covers === "products", { diff, rows, skipped } = read;
  const include = async (picked: { item: Skipped<Raw>; choice: string; cost: number }[]) => {
    await run(async () => {
      const had = new Set(rows.map((r) => String(r.name ?? r.task).toLowerCase())), fresh = picked.filter((p) => !had.has(p.item.name.toLowerCase()));
      const next = [...rows, ...fresh.map((p): Row => (products ? { ...p.item.raw, name: p.item.name, finish: p.choice, cost: p.cost } : { basis: "cost", ...p.item.raw, task: p.item.name, category: p.choice, cost: p.cost }))];
      const { diff: after } = await api<{ diff: Diff }>(`/price-sources/${s.id}/preview`, { method: "POST", body: { rows: next } });
      setRead({ ...read, rows: next, skipped: skipped.filter((k) => !fresh.some((p) => p.item === k)), diff: after });
    });
  };
  const apply = () => run(async () => {
    const { update: u } = await api<{ update: SourceUpdate }>(`/price-sources/${s.id}/apply`, { method: "POST", body: { fileName: read.fileName, rows } });
    if (products) pushUndo(`Update of ${s.name}`, async () => { await api(`/price-sources/${s.id}/undo`, { method: "POST" }); await refresh(); });
    await refresh();
    onDone(`${s.name} updated: ${u.changed} changed, ${u.added} new${u.removed ? `, ${u.removed} removed` : ""}. Quotes already sent keep their prices.`);
  });
  return (
    <div className="panel stack" style={CHECK_BORDER}>
      <h3 style={{ margin: 0 }}>Check before applying: {read.fileName} for {s.name}</h3>
      <p style={{ margin: 0 }}>{count(rows.length, "row")} read from the “{read.sheet}” sheet: <b>{diff.changed.length} changed</b>, <b>{diff.added.length} new</b>, {diff.same} unchanged{skipped.length > 0 && <>, <b style={{ color: "var(--bad)" }}>{skipped.length} skipped</b></>}.</p>
      <Names title="Changed" items={diff.changed.map((c) => `${c.name}: ${c.change}`)} />
      <Names title="New" items={diff.added} />
      <SkippedList items={skipped} busy={busy} onInclude={include}
        choice={products ? "finish" : "category"} options={products ? materials.map((m) => [m.key, m.name]) : CATEGORIES} chosen={(r) => (products ? r.finish : r.category) ?? ""} zero={!products}
        help={products ? "To include a skipped product, choose or correct its finish and check the price (per m², or per nosing for nosings), then click Include selected. Rows without a finish chosen stay skipped."
          : "To include a skipped task, choose its category and check the cost, then click Include selected. Rows without a category chosen stay skipped."}
        minimum={products ? "Enter a price above £0 for each product you want to include." : "Enter a cost for each task you want to include."} />
      <Names title="Will be removed" items={diff.removed} />
      {diff.removed.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{diff.removed.length === 1 ? "1 product from this source isn't in the file and" : `${diff.removed.length} products from this source aren't in the file and`} will be removed. Rooms already priced keep their prices.</p>}
      {!products && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Tasks that aren't in this file are kept as they are.</p>}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Quotes already sent keep the rates they were quoted at. Unsent quotes pick up the new {products ? "products" : "rates"}.</p>
      <Note message={message} />
      <div className="row" style={{ gap: 8 }}><button className="btn primary" disabled={busy || !rows.length} onClick={apply}>Apply these prices</button><button className="btn" onClick={() => setRead(null)}>Cancel</button></div>
    </div>
  );
}

const SHOWN = 100;
/** Every product surveyors can pick, to check a price without opening a workbook. */
function ProductLookup({ sources }: { sources: PriceSource[] }) {
  const products = useProducts(), materials = useMaterials().data ?? [], [source, setSource] = useState(""), [search, setSearch] = useState("");
  const all = products.data ?? [], q = search.trim().toLowerCase();
  const list = all.filter((p) => (!source || p.source === source) && (!q || [p.name, p.maker, materialName(materials, p.finish)].some((v) => v.toLowerCase().includes(q))));
  return (
    <details>
      <summary style={{ cursor: "pointer", fontSize: 13 }}>Find a product ({all.length})</summary>
      <div className="row" style={{ gap: 8, margin: "8px 0" }}>
        <select aria-label="Price source" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">All sources</option>{sources.filter((s) => s.productCount).map((s) => <option key={s.id} value={s.name}>{s.name} ({s.productCount})</option>)}
        </select>
        <input type="search" style={{ flex: "1 1 220px", maxWidth: 360 }} placeholder="Search products" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {products.error && <div className="note bad" style={{ margin: 0 }}>{products.error.message}</div>}
      <div className="tablewrap" style={{ maxHeight: 420, overflow: "auto" }}><table>
        <thead><tr><th>Product</th><th>Finish</th><th className="num">Cost</th><th>Source</th><th>Manufacturer</th></tr></thead>
        <tbody>
          {list.slice(0, SHOWN).map((p) => (
            <tr key={p.id}><td>{p.name}</td><td>{materialName(materials, p.finish)}</td><td className="num">{money(p.cost)}{p.unit === "m2" ? "/m²" : p.unit === "each" ? " each" : p.unit === "m" ? "/m" : ` per ${p.unit}`}</td><td>{p.source}</td><td>{p.maker || "—"}</td></tr>
          ))}
          {!list.length && !products.isPending && <tr><td colSpan={5} className="muted">No products found.</td></tr>}
        </tbody>
      </table></div>
      {list.length > SHOWN && <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>First {SHOWN} of {list.length} shown: search to narrow the list.</p>}
    </details>
  );
}
