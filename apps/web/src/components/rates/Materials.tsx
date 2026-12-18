import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BUILT_IN_MATERIALS, materialName, type BuiltInMaterial, type Material } from "@surveypad/engine";
import { api } from "../../api";
import { loadMaterials, useMaterials, useProducts } from "../../hooks";
import { pushUndo } from "../../undo";
import { errorText } from "./shared";

const builtIn = new Set<string>(BUILT_IN_MATERIALS), KEY = ["library", "materials"];

/** A field saved when it is left, as long as what was typed is different. */
function TextCell({ value, label, style, onSave }: { value: string; label: string; style: React.CSSProperties; onSave: (v: string) => Promise<boolean> }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input value={typed ?? value} aria-label={label} maxLength={120} style={{ ...style, textAlign: "left" }} onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      onBlur={async () => { if (typed !== null && typed.trim() !== value) await onSave(typed.trim()); setTyped(null); }} />
  );
}

export default function Materials() {
  const qc = useQueryClient(), query = useMaterials(), products = useProducts().data ?? [], items = query.data ?? [];
  const [message, setMessage] = useState(""), line = useRef<Promise<unknown>>(Promise.resolve());

  /** One change at a time, each made on the list as the server has it. */
  const change = (label: string, edit: (items: Material[]) => Material[], said = ""): Promise<boolean> => {
    const next = line.current.then(async () => {
      const put = async (fn: (items: Material[]) => Material[]) => {
        const now = await qc.fetchQuery({ queryKey: KEY, queryFn: loadMaterials, staleTime: 0 });
        const doc = await api<{ data: { items: Material[] }; updatedAt: string }>("/library/materials", { method: "PUT", body: { data: { items: fn(now.items) }, fileName: "", ...(now.updatedAt && { basedOn: now.updatedAt }) } });
        qc.setQueryData(KEY, { items: doc.data.items, updatedAt: doc.updatedAt });
        return now.items;
      };
      try {
        const before = await put(edit);
        pushUndo(label, () => put(() => before));
        setMessage(said);
        return true;
      } catch (err) { setMessage(errorText(err)); return false; }
    });
    line.current = next;
    return next;
  };
  const set = (m: Material, patch: Partial<Material>) => {
    if (patch.name === "") { setMessage("A material needs a name."); return Promise.resolve(false); }
    return change(patch.name ? `Material renamed: ${patch.name}` : `Material ${m.name}`, (list) => list.map((x) => (x.key === m.key ? { ...x, ...patch } : x)));
  };
  const add = () => change("Material added", (list) => {
    let n = 1;
    while (list.some((x) => x.name.toLowerCase() === `new material ${n}`)) n++;
    return [...list, { key: `m_${Math.random().toString(36).slice(2, 10)}`, name: `New material ${n}`, unit: "m2", group: "FLOORCOVERING MATERIALS", like: "carpet_tile" }];
  }, "Added at the end of the list: name it and choose what it is fitted like.");

  return (
    <section className="panel stack">
      <div><h2>Materials</h2><p className="muted" style={{ margin: "2px 0 0", fontSize: 13, maxWidth: "72ch" }}>The materials that products from price sources and product lists are matched to, and the floor finishes surveyors choose. The name is used for the finish and its line on the quote, the Stock Sheet and the Acumatica rows (category Materials). Added materials are fitted like one of the built-in ones, which sets their labour, adhesive, latex, waste and RAMS. Built-in materials can be renamed but not removed; an added one can be removed when no product or unsent quote uses it.</p></div>
      {query.error && <div className="note bad" style={{ margin: 0 }}>{query.error.message}</div>}
      <div className="tablewrap"><table>
        <thead><tr><th>Material</th><th>Unit</th><th>Group</th><th>Fitted like</th><th className="num">Products</th><th /></tr></thead>
        <tbody>{items.map((m) => (
          <tr key={m.key}>
            <td><TextCell value={m.name} label="Material name" style={{ minWidth: 200 }} onSave={(name) => set(m, { name })} /></td>
            <td><TextCell value={m.unit} label={`Unit for ${m.name}`} style={{ width: 90 }} onSave={(unit) => set(m, { unit })} /></td>
            <td><TextCell value={m.group} label={`Group for ${m.name}`} style={{ minWidth: 250 }} onSave={(group) => set(m, { group })} /></td>
            <td>{builtIn.has(m.key) ? <span className="muted" style={{ fontSize: 13 }}>Built in</span> : (
              <select aria-label={`${m.name} is fitted like`} value={m.like} onChange={(e) => set(m, { like: e.target.value as BuiltInMaterial })}>{BUILT_IN_MATERIALS.map((k) => <option key={k} value={k}>{materialName(items, k)}</option>)}</select>
            )}</td>
            <td className="num">{products.filter((p) => p.finish === m.key).length}</td>
            <td>{!builtIn.has(m.key) && <button className="btn small" onClick={() => change(`Material removed: ${m.name}`, (list) => list.filter((x) => x.key !== m.key))}>Remove</button>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="row" style={{ gap: 8 }}><button className="btn small" onClick={add} disabled={!items.length}>Add a material</button></div>
      {message && <div className="note warn" role="status" style={{ margin: 0 }}>{message}</div>}
    </section>
  );
}
