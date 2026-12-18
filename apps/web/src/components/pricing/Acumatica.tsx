import { useState } from "react";
import { ACUMATICA_FORMATS, acumatica, type AcumaticaFormat, type Table } from "@surveypad/engine";
import { download } from "../../api";
import type { JobPricing } from "./usePricing";

const BLOCKED = "Copy was blocked here. Select the table and copy it instead.";
const cell = (v: string) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function Rows({ t }: { t: Table }) {
  return (
    <div className="tablewrap"><table className="out">
      <thead><tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k} style={{ whiteSpace: v.includes("\n") ? "pre-line" : undefined }}>{v}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

/** The rows Acumatica takes: the quote in one of its formats, and the project's cost budget. */
export default function Acumatica({ p }: { p: JobPricing }) {
  const [format, setFormat] = useState<AcumaticaFormat>("E"), [message, setMessage] = useState({ lines: "", budget: "" });
  const lines = acumatica(p.priced, format), budget = acumatica(p.priced, "budget");
  const copy = async (kind: "lines" | "budget", t: Table) => {
    const n = t.rows.length;
    let said = `Copied ${n} row${n > 1 ? "s" : ""}. Paste into the Acumatica grid.`;
    try { await navigator.clipboard.writeText(t.rows.map((r) => r.map(cell).join("\t")).join("\n")); } catch { said = BLOCKED; }
    setMessage((all) => ({ ...all, [kind]: said }));
  };
  const csv = () => p.run(async () => {
    if (!p.locked) await p.ensurePriced();
    await download(`/jobs/${p.job.id}/exports/acumatica?format=${format}`);
  });
  return (
    <details className="panel">
      <summary style={{ cursor: "pointer", fontWeight: 600, listStylePosition: "inside" }}>Upload to Acumatica <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>· show the rows</span></summary>
      <div className="stack" style={{ marginTop: 12 }}>
        <div className="row">
          <label className="field" style={{ flex: "0 1 320px" }}>
            <span>Quote lines format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as AcumaticaFormat)}>
              {Object.entries(ACUMATICA_FORMATS).filter(([k]) => k !== "budget").map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
            </select>
          </label>
          <button className="btn" onClick={() => void copy("lines", lines)}>Copy {lines.rows.length} row{lines.rows.length > 1 ? "s" : ""}</button>
          <button className="btn" disabled={p.busy} onClick={csv}>Download CSV</button>
          {message.lines && <span className="muted" style={{ fontSize: 13 }}>{message.lines}</span>}
        </div>
        <Rows t={lines} />
        <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
          <div>
            <h3>Project cost budget</h3>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 13, maxWidth: "72ch" }}>
              Matches the live project template (task 04 uses WIPBGHTIN, as in Acumatica, not WIPOTHCOST as in the sheet). Revenue sits on task 70. Post actual labour with inventory ID LABOURSTD so it lands on this budget line.
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => void copy("budget", budget)}>Copy {budget.rows.length} rows</button>
            {message.budget && <span className="muted" style={{ fontSize: 13 }}>{message.budget}</span>}
          </div>
        </div>
        <Rows t={budget} />
      </div>
    </details>
  );
}
