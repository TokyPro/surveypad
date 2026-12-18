import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { money, type Rate, type RateBook } from "../../types";
import { pushUndo } from "../../undo";
import { useView } from "../../view";
import { CHECK_BORDER, count, FileButton, formOf, LIST, Names, Note, SkippedList, useAction, useRefresh, when, type Skipped } from "./shared";

type Field = "cost" | "category" | "basis" | "unit" | "group" | "note";
interface Preview { counts: { added: number; changed: number; removed: number; same: number }; added: string[]; removed: string[]; changed: { task: string; changes: { field: Field; from: string | number | null; to: string | number | null }[] }[]; needed: string[] }
interface Raw { unit: string; group: string; note: string; category: string }
interface Read { fileName: string; sheet: string; rows: Rate[]; skipped: Skipped<Raw>[] }
interface Pending extends Read { preview: Preview }

const FIELDS: Record<Field, string> = { cost: "Cost", category: "Category", basis: "Entered as", unit: "Unit", group: "Group", note: "Note" };
const shown = (v: string | number | null) => (v === null ? "per job" : typeof v === "number" ? money(v) : v || "empty");
const CATEGORIES: [string, string][] = ["Materials", "Labour", "Consumables", "Other"].map((c) => [c, c]);
const STATUS = { active: ["In use", "s-ok"], draft: ["Not used yet", "s-warn"], archived: ["Earlier version", "s-idle"] } as const;

export default function TaskRates() {
  const books = useQuery({ queryKey: ["rate-books", "all"], queryFn: () => api<{ books: RateBook[]; previousId: string | null }>("/rate-books") });
  const active = books.data?.books.find((b) => b.status === "active") ?? null, { users } = useView();
  const [pending, setPending] = useState<Pending | null>(null), refresh = useRefresh(), { busy, message, run, save } = useAction();
  const by = (b: RateBook) => users.find((u) => u.id === b.createdBy)?.name;

  const check = async (read: Read) => {
    const preview = await api<Preview>("/rate-books/import/preview", { method: "POST", body: { name: read.fileName, source: read.fileName, rows: read.rows } });
    setPending({ ...read, preview });
  };
  const upload = (file: File) => { setPending(null); void run(async () => check(await api<Read>("/rate-books/import/workbook", { method: "POST", body: formOf(file) }))); };
  const undoOf = (id: string) => async () => { await api("/rate-books/undo", { method: "POST", body: { book: id } }); await refresh(); };
  const store = (p: Pending, use: boolean) => run(async () => {
    const { book } = await api<{ book: RateBook }>(`/rate-books/import/${use ? "apply" : "commit"}`, { method: "POST", body: { name: p.fileName, source: p.fileName, rows: p.rows } });
    if (use) pushUndo("Rates workbook upload", undoOf(book.id));
    setPending(null);
    await refresh();
    return use ? `Rates workbook updated from ${p.fileName}.` : `Version ${book.version} saved from ${p.fileName}. It isn't used until you choose Use this version below.`;
  });
  const activate = (b: RateBook) => run(async () => {
    await api(`/rate-books/${b.id}/activate`, { method: "POST" });
    pushUndo(`Task rates version ${b.version}`, undoOf(b.id));
    await refresh();
    return `Version ${b.version} (${b.name}) is now in use.`;
  });

  return (
    <section className="panel stack">
      <div><h2>Crown FM task rates</h2><p className="muted" style={{ margin: "2px 0 0", fontSize: 13, maxWidth: "72ch" }}>SurveyPad's task rates come from this Excel workbook. Product prices (floorcoverings, underlay, nosings) come from Price sources above. To see or change the task rates, download the workbook, edit it in Excel, save as .xlsx and upload it: the rates become exactly what's in it. You'll see what changes before anything is replaced, and you can undo the last upload. Every upload is kept as a version. Quotes already sent keep the rates they were quoted at.</p></div>
      <div className="pfgrid">
        <div className="pfslot stack">
          <div><h3 style={{ margin: 0 }}>Rates workbook</h3><p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>The task library: Crown's cost rate and category for each task and material. In the downloaded workbook, green rows are added to quotes automatically from the survey (keep their names exactly); amber rows are only used when a surveyor adds them under Other tasks or materials. A CSV file with the same columns can be uploaded too.</p></div>
          {active ? <div className="note ok" style={{ margin: 0, fontSize: 13 }}>In use: <b>{active.name}</b> · version {active.version}, since {when(active.activatedAt)}{by(active) && ` by ${by(active)}`} · {active.itemCount} tasks and materials loaded.</div>
            : books.isPending ? <span className="spinner" /> : <div className="note" style={{ margin: 0, fontSize: 13 }}>{books.error?.message ?? "No task rates yet: upload the rates workbook."}</div>}
          <div className="row" style={{ gap: 8 }}>
            <FileButton label={busy ? "Please wait…" : "Upload .xlsx"} accept=".xlsx,.xlsm,.csv" disabled={busy} onFile={upload} />
            <button className="btn small" disabled={busy} onClick={() => save("/rate-books/active/workbook", "Workbook saved. Edit it in Excel, then upload it here.")}>Download the workbook (.xlsx)</button>
            {active && books.data?.previousId && <button className="btn small" disabled={busy} onClick={() => run(async () => { await undoOf(active.id)(); return "Last rates workbook upload undone."; })}>Undo last upload</button>}
          </div>
        </div>
      </div>
      <Note message={message} />
      {pending && <RatesPreview pending={pending} busy={busy} onCancel={() => setPending(null)} onStore={(use) => store(pending, use)} onInclude={async (rows, left) => { await run(() => check({ ...pending, rows: [...pending.rows, ...rows], skipped: left })); }} />}
      {active && books.data && <Versions books={books.data.books} active={active} by={by} busy={busy} onActivate={activate} />}
    </section>
  );
}

interface PreviewProps { pending: Pending; busy: boolean; onCancel: () => void; onStore: (use: boolean) => void; onInclude: (rows: Rate[], left: Skipped<Raw>[]) => Promise<void> }
function RatesPreview({ pending: p, busy, onCancel, onStore, onInclude }: PreviewProps) {
  const { preview: d, rows, skipped } = p, need = d.needed.length, many = need > 1, gone = d.removed.filter((t) => !d.needed.includes(t));
  return (
    <div className="panel stack" style={CHECK_BORDER}>
      <h3 style={{ margin: 0 }}>Check before applying: {p.fileName}</h3>
      <p style={{ margin: 0 }}>{count(rows.length, "row")} read from the “{p.sheet}” sheet: <b>{d.counts.changed} changed</b>, <b>{d.counts.added} new</b>, {d.counts.same} unchanged{skipped.length > 0 && <>, <b style={{ color: "var(--bad)" }}>{skipped.length} skipped</b></>}.</p>
      <Names title="Changed" items={d.changed.map((c) => `${c.task}: ${c.changes.map((x) => `${FIELDS[x.field]} ${shown(x.from)} → ${shown(x.to)}`).join(", ")}`)} />
      <Names title="New" items={d.added} />
      <SkippedList items={skipped} busy={busy} choice="category" options={CATEGORIES} chosen={(r) => r.category} zero
        help="To include a skipped task, choose its category and check the cost, then click Include selected. Rows without a category chosen stay skipped."
        minimum="Enter a cost for each task you want to include."
        onInclude={(picked) => {
          const had = new Set(rows.map((r) => r.task.toLowerCase())), fresh = picked.filter((x) => !had.has(x.item.name.toLowerCase()));
          return onInclude(fresh.map(({ item, choice, cost }) => ({ task: item.name, unit: item.raw!.unit, group: item.raw!.group, note: item.raw!.note, category: choice as Rate["category"], cost, basis: "cost" })), skipped.filter((s) => !fresh.some((x) => x.item === s)));
        }} />
      {need > 0 && <div className="note bad" style={{ margin: 0 }}>This workbook leaves out {need} task{many && "s"} SurveyPad adds to quotes by itself or that an unsent quote uses, so it can't be applied. Put {many ? "them" : "it"} back (the downloaded workbook has {many ? "them" : "it"}) and upload it again.<ul style={LIST}>{d.needed.map((t) => <li key={t}>{t}</li>)}</ul></div>}
      <Names title="Not in this workbook, will be removed" items={gone} />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Quotes already sent keep the rates they were quoted at. Unsent quotes pick up the new rates.</p>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy || need > 0} onClick={() => onStore(true)}>Apply rates workbook</button>
        <button className="btn" disabled={busy} title="Keeps it in the list of versions without using it" onClick={() => onStore(false)}>Save as a version to use later</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Versions({ books, active, by, busy, onActivate }: { books: RateBook[]; active: RateBook; by: (b: RateBook) => string | undefined; busy: boolean; onActivate: (b: RateBook) => void }) {
  const [open, setOpen] = useState(false), [picked, setPicked] = useState<string | null>(null), [search, setSearch] = useState("");
  const book = books.find((b) => b.id === picked) ?? active, q = search.trim().toLowerCase();
  const detail = useQuery({ queryKey: ["rate-book", book.id], queryFn: () => api<{ items: Rate[] }>(`/rate-books/${book.id}`), enabled: open });
  const items = (detail.data?.items ?? []).filter((r) => !q || [r.task, r.category, r.group].some((v) => v.toLowerCase().includes(q)));
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary style={{ cursor: "pointer", fontSize: 13 }}>Versions ({books.length}) and tasks</summary>
      <div className="tablewrap" style={{ marginTop: 8, maxHeight: 300, overflow: "auto" }}><table>
        <thead><tr><th>Version</th><th>File</th><th>Status</th><th className="num">Tasks</th><th>Uploaded</th><th>Last put in use</th><th /></tr></thead>
        <tbody>{books.map((b) => (
          <tr key={b.id}>
            <td>{b.version}</td><td><b>{b.name}</b>{b.source && b.source !== b.name && <div className="muted" style={{ fontSize: 12 }}>{b.source}</div>}</td>
            <td><span className={`pill ${STATUS[b.status][1]}`}>{STATUS[b.status][0]}</span></td><td className="num">{b.itemCount}</td>
            <td>{when(b.createdAt)}<div className="muted" style={{ fontSize: 12 }}>{by(b)}</div></td><td>{b.activatedAt ? when(b.activatedAt) : <span className="muted">Never</span>}</td>
            <td><div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
              <button className="btn small" aria-pressed={b.id === book.id} onClick={() => setPicked(b.id)}>See its tasks</button>
              {b.status !== "active" && <button className="btn small" disabled={busy} onClick={() => onActivate(b)}>Use this version</button>}
            </div></td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="row" style={{ gap: 8, margin: "12px 0 8px", justifyContent: "space-between" }}>
        <b>Tasks in version {book.version}</b>
        <input type="search" style={{ flex: "1 1 220px", maxWidth: 360 }} placeholder="Search tasks" aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="tablewrap" style={{ maxHeight: 420, overflow: "auto" }}><table>
        <thead><tr><th>Task or material</th><th>Category</th><th>Unit</th><th className="num">Cost</th><th>Note</th></tr></thead>
        <tbody>
          {items.map((r) => <tr key={r.task}><td>{r.task}</td><td>{r.category}</td><td>{r.unit}</td><td className="num">{r.cost === null ? "Per job" : money(r.cost)}{r.basis === "sell" && <div className="muted" style={{ fontSize: 12 }}>price to the client</div>}</td><td className="muted" style={{ fontSize: 12 }}>{r.note}</td></tr>)}
          {!items.length && <tr><td colSpan={5} className="muted">{detail.isPending ? "Loading…" : detail.error?.message ?? "No tasks found."}</td></tr>}
        </tbody>
      </table></div>
    </details>
  );
}
