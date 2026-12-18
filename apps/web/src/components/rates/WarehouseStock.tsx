import { materialName } from "@surveypad/engine";
import { api } from "../../api";
import { useMaterials } from "../../hooks";
import { money } from "../../types";
import { pushUndo } from "../../undo";
import { CHECK_BORDER, count, FileButton, formOf, Note, useAction, useLibraryDoc, useRefresh, when } from "./shared";

interface Stock { sample: boolean; items: { id: string; name: string; ftype: string; qty: number; price: number | null; warehouse: string; notes: string }[] }
export const useStock = () => useLibraryDoc<Stock>("stock");

/** Always listed first among the price sources. */
export function StockRow({ onOpen }: { onOpen: () => void }) {
  const doc = useStock().data, sample = doc?.data.sample, uploaded = doc && !sample;
  return (
    <tr>
      <td><b>Local Warehouse Stock Lists</b><div className="muted" style={{ fontSize: 12 }}>Crown's local warehouse{sample && " · sample list for testing"}</div></td>
      <td>Excel file</td>
      <td>Stock and quantities<div className="muted" style={{ fontSize: 12 }}>{count(doc?.data.items.length ?? 0, "product")}</div></td>
      <td>When asked</td>
      <td>{uploaded ? <>{when(doc.updatedAt)}<div className="muted" style={{ fontSize: 12 }}>{doc.updatedByName}</div></> : <span className="muted">{sample ? "Sample list" : "Never"}</span>}</td>
      <td><span className="muted">When asked</span></td>
      <td><div className="row" style={{ gap: 6, flexWrap: "nowrap" }}><button className="btn small" onClick={onOpen}>Update now</button></div></td>
    </tr>
  );
}

export function StockPanel({ onClose }: { onClose: () => void }) {
  const doc = useStock().data, materials = useMaterials().data ?? [], items = doc?.data.items ?? [];
  const refresh = useRefresh(), { busy, message, run, save } = useAction();
  const undo = async () => { await api("/library/stock/undo", { method: "POST" }); await refresh(); };
  const upload = (file: File) => run(async () => {
    const r = await api<{ count: number; skipped: string[] }>("/stock/workbook", { method: "POST", body: formOf(file) });
    pushUndo("Local warehouse stock list", undo);
    await refresh();
    return `${count(r.count, "product")} loaded from ${file.name}.${r.skipped.length ? ` ${r.skipped.length} skipped (finish not recognised or no quantity): ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? "…" : ""}.` : ""}`;
  });
  return (
    <div className="panel stack" style={CHECK_BORDER}>
      <div className="row" style={{ justifyContent: "space-between" }}><h3 style={{ margin: 0 }}>Update Local Warehouse Stock Lists</h3><button className="btn small" onClick={onClose}>Close</button></div>
      <p className="muted" style={{ margin: 0, fontSize: 13, maxWidth: "76ch" }}>One row per product in the local warehouse: product, finish (as named in SurveyPad, such as Carpet tile or Safety vinyl), quantity in stock in m², Crown's cost per m² if known, warehouse and notes. Uploading replaces the whole list. When a surveyor chooses a floorcovering product, stock of the same finish with enough for the room is suggested; a stock item without a price is priced at the rate of the product it replaces.</p>
      <div className="row" style={{ gap: 8 }}>
        <FileButton label="Upload .xlsx" disabled={busy} onFile={upload} />
        <button className="btn small" disabled={busy} onClick={() => save("/stock/workbook", "Template saved with the current list. Edit it in Excel, then upload it here.")}>Download template</button>
        {doc?.hasPrevious && <button className="btn small" disabled={busy} onClick={() => run(async () => { await undo(); return "Last upload undone."; })}>Undo last upload</button>}
      </div>
      <Note message={message} />
      <details><summary style={{ cursor: "pointer", fontSize: 13 }}>Current list ({items.length})</summary>
        <div className="tablewrap"><table>
          <thead><tr><th>Product</th><th>Finish</th><th className="num">In stock</th><th className="num">Cost</th><th>Warehouse</th><th>Notes</th></tr></thead>
          <tbody>{items.map((x) => (
            <tr key={x.id}><td>{x.name}</td><td>{materialName(materials, x.ftype)}</td><td className="num">{x.qty.toFixed(0)} m²</td><td className="num">{x.price ? `${money(x.price)}/m²` : <span className="muted">none</span>}</td><td>{x.warehouse}</td><td>{x.notes}</td></tr>
          ))}</tbody>
        </table></div>
      </details>
    </div>
  );
}
