import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { useSettings } from "../../hooks";
import type { Settings } from "../../types";
import { pushUndo } from "../../undo";
import { Note, errorText, type Message } from "./shared";

type Plain = Exclude<keyof Settings, "margins">;
const MARGINS = ["Materials", "Labour", "Consumables", "Other"] as const;
const FIELDS: [Plain, string, string][] = [
  ["vat", "VAT %", "1"], ["fitterDay", "Fitter day cost £ (to estimate fitter-days)", "1"], ["van", "Van cost per fitter-day £", "1"], ["otherFitter", "Other fitter costs per day £", "1"],
  ["employerNi", "Employer's NI %", "0.1"], ["pension", "Pension %", "0.1"], ["holiday", "Holiday and unproductive %", "0.1"], ["target", "Contribution target %", "1"], ["approval", "Approval below %", "1"],
  ["surveyDays", "Survey within (working days)", "1"], ["quoteHours", "Quote within (hours)", "1"],
];

function Figure({ label, value, step, onSave }: { label: string; value: number; step: string; onSave: (n: number) => Promise<void> }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="field"><span>{label}</span>
      <input type="number" min="0" step={step} value={typed ?? value} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        onBlur={async () => { const n = parseFloat(typed ?? ""); if (typed !== null && n >= 0 && n !== value) await onSave(n); setTyped(null); }} />
    </label>
  );
}

/** Every figure is saved when it is left. The server keeps each save as a new version. */
export default function Margins() {
  const qc = useQueryClient(), query = useSettings(), s = query.data, [message, setMessage] = useState<Message | null>(null), line = useRef<Promise<void>>(Promise.resolve());
  const put = async (edit: (s: Settings) => Settings) => {
    const { settings: now } = await api<{ settings: Settings }>("/settings", { fresh: true });
    const { settings } = await api<{ settings: Settings }>("/settings", { method: "PUT", body: edit(now) });
    qc.setQueryData(["settings"], settings);
    return now;
  };
  const save = (label: string, edit: (s: Settings, from?: Settings) => Settings) => {
    line.current = line.current.then(async () => {
      try {
        const before = await put((now) => edit(now));
        pushUndo(label, () => put((now) => edit(now, before)));
        setMessage({ text: `${label} saved. Quotes already sent keep the figures they were quoted at.` });
      } catch (err) { setMessage({ text: `${label}: ${errorText(err)}`, bad: true }); }
    });
    return line.current;
  };
  return (
    <section className="panel stack">
      <h2>Margins and assumptions</h2>
      {!s ? (query.error ? <div className="note bad" style={{ margin: 0 }}>{query.error.message}</div> : <span className="spinner" />) : (
        <div className="form">
          {MARGINS.map((k) => <Figure key={k} label={`${k} margin %`} step="1" value={s.margins[k]} onSave={(n) => save(`${k} margin`, (now, from) => ({ ...now, margins: { ...now.margins, [k]: from ? from.margins[k] : Math.min(95, n) } }))} />)}
          {FIELDS.map(([k, label, step]) => <Figure key={k} label={label} step={step} value={s[k]} onSave={(n) => save(label, (now, from) => ({ ...now, [k]: from ? from[k] : n }))} />)}
        </div>
      )}
      <Note message={message} />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>SLA clocks skip weekends and the bank holidays of the region each job is in.</p>
    </section>
  );
}
