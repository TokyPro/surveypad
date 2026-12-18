import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CATEGORIES, type FixedPrices, type PriceList, type TemplateDetails } from "@surveypad/engine";
import { api } from "../../api";
import { money } from "../../types";
import { pushUndo } from "../../undo";
import { CHECK_BORDER, count, FileButton, formOf, LIST, Note, useAction, useLibraryDoc, useRefresh, when } from "./shared";

interface Template { id: string; name: string; client: string; room: FixedPrices; stairs: FixedPrices | null; ready: boolean; details: TemplateDetails }
interface Upload { fileName: string; byName: string; at: string; hasPrevious: boolean }
interface Common { name: string; client: string; replaces: boolean }
interface Read<T> { items: (T & Common)[]; removed: string[]; warnings: string[] }

const prices = (p: FixedPrices) => CATEGORIES.map((c) => money(p[c])).join(" / ");
const small = { fontSize: 12 }, LINE = { margin: 0, fontSize: 13, maxWidth: "76ch" };

export default function ClientTemplates() {
  const templates = useQuery({ queryKey: ["templates", "page"], queryFn: () => api<{ templates: Template[]; upload: Upload | null }>("/templates") }), fixed = templates.data?.templates ?? [];
  const doc = useLibraryDoc<{ lists: PriceList[] }>("pricelists"), lists = (doc.data?.data.lists ?? []).filter((l) => !l.retired);
  return (
    <section className="panel stack">
      <div><h2>Client templates</h2><p className="muted" style={{ margin: "2px 0 0", fontSize: 13, maxWidth: "76ch" }}>A job uses one client template or none (cost + margin), chosen on the job. Photos and moisture readings are always taken on site.</p></div>
      <Kind<Template> title="Fixed price room templates" one="template" path="/templates/workbook" undoPath="/templates/undo" size={fixed.length} upload={templates.data?.upload ?? null} error={templates.error}
        text="Clients with an agreed fixed price per room, such as a prison cell: the template fills in every room on the job and prices it at the fixed materials, labour, consumables and other, whatever its size. Add-on works (steps 6 and 7) are priced the standard way."
        head={<><th>Template</th><th>Client</th><th>Room: materials / labour / consumables / other</th><th>Stairway</th></>}
        rows={fixed.map((t) => (
          <tr key={t.id}>
            <td><b>{t.name}</b>{t.details.desc && <div className="muted" style={small}>{t.details.desc}</div>}{t.details.quoteText && <div className="muted" style={{ ...small, whiteSpace: "pre-wrap" }}>Quote text: {t.details.quoteText}</div>}</td>
            <td>{t.client}</td>
            <td>{t.ready ? prices(t.room) : <span className="err">Fixed prices missing: an admin must add them before it can be used</span>}</td>
            <td>{t.stairs && CATEGORIES.some((c) => t.stairs![c] > 0) ? prices(t.stairs) : <span className="muted">Cost + margin</span>}</td>
          </tr>
        ))}
        describe={(t) => <>{t.ready ? `room ${prices(t.room)}` : <span className="err">no room fixed prices</span>} · {count(Object.keys(t.details.room).length + CATEGORIES.filter((c) => t.room[c] > 0).length, "field")} · {count(t.details.tasks.length, "task")}</>} />
      <hr style={{ border: 0, borderTop: "1px solid var(--line,#ddd)", width: "100%" }} />
      <Kind<{ rebate: number; count: number }> title="Client price lists" one="price list" path="/price-lists/workbook" undoPath="/library/pricelists/undo" size={lists.length} error={doc.error}
        upload={doc.data ? { fileName: doc.data.fileName, byName: doc.data.updatedByName, at: doc.data.updatedAt, hasPrevious: doc.data.hasPrevious } : null}
        text="Clients with agreed rates per task and material: each room or stairway is priced from the rates (the surveyor picks the floor item on step 5). Anything not on the list is priced at Crown's price, which the surveyor can change."
        head={<><th>Price list</th><th>Client</th><th className="num">Items</th><th className="num">Rebate</th></>}
        rows={lists.map((l) => (
          <tr key={l.id}>
            <td><b>{l.name}</b><div className="muted" style={small}>{l.items.slice(0, 8).map((i) => i.code).join(", ")}{l.items.length > 8 && "…"}</div></td>
            <td>{l.client}</td><td className="num">{l.items.length}</td><td className="num">{l.rebate}%</td>
          </tr>
        ))}
        describe={(l) => `${count(l.count, "item")} · rebate ${l.rebate}%`} />
    </section>
  );
}

interface KindProps<T> {
  title: string; one: string; text: string; path: string; undoPath: string; size: number; upload: Upload | null; error: Error | null;
  head: ReactNode; rows: ReactNode; describe: (item: T & Common) => ReactNode;
}
/** One workbook holds every template of a kind. It is read once to say what it holds, then sent again to be used. */
function Kind<T>({ title, one, text, path, undoPath, size, upload, error, head, rows, describe }: KindProps<T>) {
  const [pending, setPending] = useState<{ file: File; read: Read<T> } | null>(null), refresh = useRefresh(), { busy, message, run, save } = useAction();
  const undo = async () => { await api(undoPath, { method: "POST" }); await refresh(); };
  const open = (file: File) => { setPending(null); void run(async () => setPending({ file, read: await api<Read<T>>(path, { method: "POST", body: formOf(file) }) })); };
  const apply = (p: { file: File }) => run(async () => {
    const { items } = await api<Read<T>>(`${path}?apply=1`, { method: "POST", body: formOf(p.file) });
    pushUndo(title, undo);
    setPending(null);
    await refresh();
    return `${count(items.length, one)} from ${p.file.name} now in use.`;
  });
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>{title}</h3>
      <p className="muted" style={LINE}>{text} One workbook holds them all, one sheet each: download it, edit it in Excel and upload it again. Uploading replaces everything from the workbook before.</p>
      {error ? <div className="note bad" style={{ margin: 0 }}>{error.message}</div> : size > 0 ? <>
        <div className="tablewrap"><table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div>
        {upload?.fileName && <p className="muted" style={{ margin: 0, fontSize: 12 }}>In use: {upload.fileName}, uploaded {when(upload.at)} by {upload.byName}.</p>}
      </> : <div className="note" style={{ margin: 0, fontSize: 13 }}>None uploaded yet.</div>}
      <div className="row" style={{ gap: 8 }}>
        <FileButton label="Upload .xlsx" disabled={busy} onFile={open} />
        <button className="btn small" disabled={busy} onClick={() => save(path, "Workbook saved. Edit it in Excel, then upload it here.")}>{size ? "Download the workbook" : "Download the blank workbook"}</button>
        {upload?.hasPrevious && <button className="btn small" disabled={busy} onClick={() => run(async () => { await undo(); return "Last upload undone."; })}>Undo last upload</button>}
      </div>
      <Note message={message} />
      {pending && (
        <div className="panel stack" style={CHECK_BORDER}>
          <h3 style={{ margin: 0 }}>Check before applying: {pending.file.name}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{pending.read.items.map((x) => <li key={x.name}><b>{x.name}</b>{x.client && ` for ${x.client}`}: {describe(x)}{x.replaces ? " (replaces the one with this name)" : " (new)"}</li>)}</ul>
          {pending.read.removed.length > 0 && <div className="note warn" style={{ margin: 0, fontSize: 13 }}>Not in this workbook, so no longer offered: {pending.read.removed.join(", ")}. Jobs already using them keep their prices.</div>}
          {pending.read.warnings.length > 0 && <div className="note warn" style={{ margin: 0 }}><b>{count(pending.read.warnings.length, "thing")} to check</b><ul style={LIST}>{pending.read.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
          <div className="row" style={{ gap: 8 }}><button className="btn primary" disabled={busy} onClick={() => apply(pending)}>Use this workbook</button><button className="btn" onClick={() => setPending(null)}>Cancel</button></div>
        </div>
      )}
    </div>
  );
}
