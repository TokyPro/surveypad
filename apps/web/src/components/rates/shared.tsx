import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, download } from "../../api";

/** "17 Dec, 19:11" */
export const when = (t: string | null) => (t ? new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
export const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong");
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const CHECK_BORDER = { borderColor: "var(--accent,var(--ink))" };
export const LIST = { margin: "6px 0 0", paddingLeft: 18, fontSize: 13 };

export function FileButton({ label, accept = ".xlsx,.xlsm", disabled, onFile }: { label: string; accept?: string; disabled?: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn small primary" disabled={disabled} onClick={() => input.current?.click()}>{label}</button>
      <input ref={input} type="file" accept={accept} hidden aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
    </>
  );
}
export const formOf = (file: File) => { const body = new FormData(); body.append("file", file); return body; };

export interface Message { text: string; bad?: boolean }
export const Note = ({ message }: { message: Message | null }) => (message ? <div role="status" className={`note${message.bad ? " bad" : ""}`} style={{ margin: 0 }}>{message.text}</div> : null);

/** One action at a time on a panel, with what it says when it is done or refused. */
export function useAction() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState<Message | null>(null);
  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try { const text = await action(); if (text) setMessage({ text }); return true; }
    catch (err) { setMessage({ text: errorText(err), bad: true }); return false; }
    finally { setBusy(false); }
  };
  const save = (path: string, said = "Template saved. Edit it in Excel, then upload it here.") => run(async () => { await download(path); return said; });
  return { busy, message, setMessage, run, save };
}

/** Rates, products and templates are read on several screens: all of them read again after a change. */
export function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(["rate-books", "rate-book", "active-rates", "products", "price-sources", "library", "templates", "settings"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export interface LibraryDoc<T> { data: T; fileName: string; updatedByName: string; updatedAt: string; hasPrevious: boolean }
/** Null when nothing was uploaded yet. */
export function useLibraryDoc<T>(kind: string) {
  return useQuery({
    queryKey: ["library", kind, "document"],
    queryFn: () => api<LibraryDoc<T>>(`/library/${kind}`).catch((err: unknown) => { if (err instanceof ApiError && err.status === 404) return null; throw err; }),
  });
}

export const Foldout = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details open={open}><summary style={{ cursor: "pointer" }}>{title}</summary>{children}</details>
);
/** The first 200 names of a list. */
export function Names({ title, items, open }: { title: string; items: string[]; open?: boolean }) {
  if (!items.length) return null;
  return <Foldout title={`${title} (${items.length})`} open={open}><ul style={LIST}>{items.slice(0, 200).map((x, i) => <li key={i}>{x}</li>)}{items.length > 200 && <li className="muted">and {items.length - 200} more</li>}</ul></Foldout>;
}

export interface Skipped<T> { where: string; name: string; why: string; raw?: T & { cost: number | null } }
interface SkippedProps<T> {
  items: Skipped<T>[];
  /** What has to be chosen by hand: the finish of a product, the category of a task. */
  choice: string;
  options: [string, string][];
  chosen: (raw: T) => string;
  help: string;
  /** Adds the rows put right, or says what is wrong with them. */
  onInclude: (rows: { item: Skipped<T>; choice: string; cost: number }[]) => Promise<void>;
  busy: boolean;
  minimum: string;
  /** A cost of nothing is allowed for tasks, not for products. */
  zero?: boolean;
}
export function SkippedList<T>({ items, choice, options, chosen, help, onInclude, busy, minimum, zero }: SkippedProps<T>) {
  const [typed, setTyped] = useState<Record<string, { choice?: string; cost?: string }>>({}), [error, setError] = useState("");
  const id = (s: Skipped<T>) => `${s.where} ${s.name}`, can = items.some((s) => s.raw);
  const read = (s: Skipped<T>) => ({ choice: typed[id(s)]?.choice ?? chosen(s.raw!), cost: typed[id(s)]?.cost ?? (s.raw!.cost === null ? "" : String(s.raw!.cost)) });
  const set = (s: Skipped<T>, v: { choice?: string; cost?: string }) => { setError(""); setTyped((t) => ({ ...t, [id(s)]: { ...t[id(s)], ...v } })); };
  const include = () => {
    const picked = items.filter((s) => s.raw && read(s).choice), good = picked.flatMap((item) => {
      const v = read(item), cost = Math.round(parseFloat(v.cost) * 100) / 100;
      return cost > 0 || (zero && cost === 0) ? [{ item, choice: v.choice, cost }] : [];
    });
    if (good.length) void onInclude(good);
    else setError(picked.length ? minimum : `Choose a ${choice} for the rows you want to include.`);
  };
  if (!items.length) return null;
  return (
    <Foldout title={`Skipped (${items.length})`} open>
      {can && <p className="muted" style={{ margin: "6px 0", fontSize: 13 }}>{help}</p>}
      <div className="stack" style={{ gap: 6, marginTop: 6, fontSize: 13 }}>
        {items.slice(0, 300).map((s) => (s.raw ? (
          <div className="row" style={{ gap: 8, alignItems: "center" }} key={id(s)}>
            <span style={{ flex: "1 1 260px" }}><b>{s.name}</b> <span className="muted">({s.where}: {s.why})</span></span>
            <select aria-label={`${choice} for ${s.name}`} value={read(s).choice} onChange={(e) => set(s, { choice: e.target.value })}>
              <option value="">Choose {choice}</option>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <label className="row" style={{ gap: 4 }}>£<input type="number" min="0" step="0.01" style={{ width: 86 }} aria-label={`Price for ${s.name}`} value={read(s).cost} onChange={(e) => set(s, { cost: e.target.value })} /></label>
          </div>
        ) : <div key={id(s)}>{s.where}, {s.name}: {s.why}</div>))}
        {items.length > 300 && <div className="muted">and {items.length - 300} more</div>}
      </div>
      {can && <div className="row" style={{ gap: 8, marginTop: 8 }}><button className="btn small primary" disabled={busy} onClick={include}>Include selected</button><span className="err">{error}</span></div>}
    </Foldout>
  );
}
