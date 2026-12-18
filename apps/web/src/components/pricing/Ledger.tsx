import { Fragment, useState, type ReactNode } from "react";
import { PRICE_UNITS, findPriceItem, gbp, orderKey, r2, type Line, type Room } from "@surveypad/engine";
import { queryClient, saveRoom } from "../../sync";
import { pushUndo } from "../../undo";
import { useView } from "../../view";
import type { JobDetail } from "../../types";
import Modal from "./Modal";
import NumberBox from "./NumberBox";
import { roomLabel, when, type JobPricing } from "./usePricing";

const small = { fontSize: 12 };
const inline = { ...small, display: "inline-flex", gap: 4, alignItems: "center" };

/** Every priced line, room by room, with the costs, orders and prices that can be typed. */
export default function Ledger({ p }: { p: JobPricing }) {
  const { priced: q, pricing, locked } = p, { me } = useView(), [noteFor, setNoteFor] = useState<Line | null>(null);
  const ownCosts = pricing.basis === "standard" && !locked, firsts = new Set<string>();

  const setCost = (l: Line, v: number | null) => {
    const key = l.key!, auto = l.own?.auto ?? l.costRate, { [key]: before, ...rest } = pricing.costOwn, label = `${l.room}, ${l.task}: cost`;
    if (v === null || v < 0 || Math.abs(v - auto) < 0.005) {
      if (before) void p.save(`${label} back to automatic`, { costOwn: rest });
      return;
    }
    void p.save(`${label} ${gbp(v)}`, { costOwn: { ...rest, [key]: { rate: r2(v), note: before?.note ?? "", by: me.name, at: Date.now() } } });
    setNoteFor(l);
  };
  const setOrder = (l: Line, field: "min" | "box", v: number | null) => {
    const key = orderKey(l), { [key]: before, ...rest } = pricing.orderRules, next = { min: 0, box: 0, ...before, [field]: Math.max(0, v ?? 0) };
    void p.save(`${field === "min" ? "Minimum order volume" : "Box size"} for ${key}`, { orderRules: next.min || next.box ? { ...rest, [key]: next } : rest });
  };
  const setPrice = async (l: Line, v: number | null) => {
    const r = p.rooms.find((x) => x.id === l.roomId);
    if (!r || !l.key) return;
    const { version, ...room } = r, { [l.key]: _old, ...rest } = room.priceOverrides;
    await saveRoom(p.job.id, { ...room, priceOverrides: v === null ? rest : { ...rest, [l.key]: Math.max(0, v) } }, version);
    pushUndo(`${l.room}, ${l.task}: price`, async () => {
      const now = queryClient.getQueryData<JobDetail>(["job", p.job.id])?.rooms.find((x) => x.id === room.id);
      if (!now) return;
      const { version: current, ...data } = now;
      await saveRoom(p.job.id, { ...(data as Room), priceOverrides: room.priceOverrides }, current);
    });
  };

  const groups: { id: string; lines: Line[] }[] = [];
  for (const l of q.lines) {
    const id = l.roomId ?? l.room;
    if (groups.at(-1)?.id !== id) groups.push({ id, lines: [] });
    groups.at(-1)!.lines.push(l);
  }
  const row = (l: Line, i: number) => {
    const first = l.kind === "material" && !firsts.has(orderKey(l));
    if (first) firsts.add(orderKey(l));
    const source = priceSource(p, l), order = pricing.orderRules[orderKey(l)], changed = l.own ? " ownc" : "";
    const notes: ReactNode[] = [
      l.product && l.product !== l.task && <div className="muted" style={small}>{l.product}</div>,
      l.kind === "order" && <div style={small}><b>+ Extra for minimum order / box size</b></div>,
      l.note && <div className="muted" style={small}>{l.note}</div>,
      first && !locked && (
        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          {([["min", "Min. order volume m²"], ["box", "Box size m²"]] as const).map(([k, label]) => (
            <label key={k} className="muted" style={inline}>
              {label}<NumberBox style={{ width: 70 }} value={order?.[k] ?? 0} aria-label={`${label} for ${l.task}`} onSave={(v) => setOrder(l, k, v)} />
            </label>
          ))}
        </div>
      ),
      l.source === "added" && <div className="muted" style={small}>Added task</div>,
      l.source === "photo" && <div className="muted" style={small}>From a photo</div>,
      source && <div className="muted" style={small}>{source}{l.assumed ? " · assumed cost" : ""}</div>,
      !locked && pricing.basis === "pricelist" && (l.priceSource === "standard" || l.priceSource === "surveyor") && (
        <label className="muted" style={inline}>
          Price per {l.unit} £
          <NumberBox style={{ width: 90 }} value={l.priceSource === "surveyor" ? l.sellRate : null} placeholder={String(l.sellRate)} aria-label={`Price per unit for ${l.task}`} onSave={(v) => void setPrice(l, v)} />
        </label>
      ),
      l.missingRate && <div className="err">Rate needed</div>,
      l.own && <div className="muted" style={small}>Cost changed{l.own.by ? ` by ${l.own.by}` : ""}{l.own.note ? `: ${l.own.note}` : ""}</div>,
    ];
    return (
      <tr key={`${l.key ?? l.task}-${i}`} className={l.missingRate ? "missing" : undefined}>
        <td>{l.task}{notes.map((n, k) => <Fragment key={k}>{n}</Fragment>)}</td>
        <td className="num">{l.quantity}</td><td>{l.unit}</td><td>{l.category}</td>
        {ownCosts && l.kind !== "order" && l.key ? (
          <td className={`num${changed}`}>
            <NumberBox style={{ width: 90, textAlign: "right" }} value={l.costRate} aria-label={`Cost per ${l.unit} for ${l.task}`} onSave={(v) => setCost(l, v)} />
            {l.own && <div><button className="btn small" style={{ marginTop: 4 }} onClick={() => setCost(l, null)}>Automatic {gbp(l.own.auto)}</button></div>}
          </td>
        ) : <td className={`num${changed}`}>{gbp(l.costRate)}</td>}
        <td className="num">{l.wastePct ? `${l.wastePct}%` : ""}</td><td className={`num${changed}`}>{gbp(l.cost)}</td><td className="num">{gbp(l.sell)}</td>
      </tr>
    );
  };

  return (
    <>
      <div className="tablewrap"><table>
        <thead><tr>
          <th>Item</th><th className="num">Qty</th><th>Unit</th><th>Category</th><th className="num">Cost rate</th><th className="num">Waste</th><th className="num">Cost</th><th className="num">Price ex VAT</th>
        </tr></thead>
        <tbody>
          {groups.map((g) => {
            const r = q.rooms.find((x) => x.id === g.id);
            return (
              <Fragment key={g.id}>
                <tr className="grouprow"><td colSpan={8}>{r ? roomLabel(r) : g.id}<span style={{ float: "right" }}>{gbp(r ? r.sell : g.lines.reduce((t, l) => t + l.sell, 0))}</span></td></tr>
                {g.lines.map(row)}
              </Fragment>
            );
          })}
        </tbody>
      </table></div>
      {noteFor && pricing.costOwn[noteFor.key!] && <CostNote p={p} line={noteFor} onClose={() => setNoteFor(null)} />}
    </>
  );
}

/** Asks for a comment on a typed cost. It can be skipped. */
function CostNote({ p, line: l, onClose }: { p: JobPricing; line: Line; onClose: () => void }) {
  const own = p.pricing.costOwn[l.key!]!, [note, setNote] = useState(own.note);
  const save = () => {
    if (note.trim() !== own.note) void p.save(`Comment on the cost of ${l.task}`, { costOwn: { ...p.pricing.costOwn, [l.key!]: { ...own, note: note.trim() } } });
    onClose();
  };
  return (
    <Modal title="Cost changed" onClose={onClose}>
      <p style={{ margin: 0 }}>{l.room}, {l.task}: {gbp(l.own?.auto ?? l.costRate)} automatic → <b>{gbp(own.rate)}</b> per unit.</p>
      <label className="field">
        <span>Please add a comment on the change (optional)</span>
        <textarea autoFocus rows={3} maxLength={1000} placeholder="For example: supplier quote received, subcontractor's price, site conditions" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><button className="btn" onClick={onClose}>Skip</button><button className="btn primary" onClick={save}>Save comment</button></div>
    </Modal>
  );
}

/** Where a price comes from on a job priced from a client template. */
function priceSource({ pricing, priceList }: JobPricing, l: Line): string {
  if (!l.priceSource) return "";
  if (pricing.basis === "fixed") return { room: "Fixed room price", addon: "Add-on: cost + margin", standard: "No fixed price: cost + margin" }[l.priceSource] ?? "";
  if (l.priceSource === "standard") return "Not on the client's price list: Crown's price";
  if (l.priceSource === "surveyor") return "Not on the client's price list: surveyor's price";
  const item = findPriceItem(priceList, l.priceSource);
  return item ? `${item.code} at ${gbp(item.price)}/${PRICE_UNITS[item.unit]}` : l.priceSource;
}

/** The costs that were typed, above the table. */
export function OwnCosts({ lines }: { lines: Line[] }) {
  const own = lines.filter((l) => l.own);
  if (!own.length) return null;
  return (
    <div className="note warn">
      <b>{own.length} cost{own.length > 1 ? "s" : ""} changed from the automatic figure</b> (highlighted below):
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {own.map((l, i) => (
          <li key={i}>{l.room}, {l.task}: {gbp(l.own!.auto)} → {gbp(l.costRate)} per {l.unit}{l.own!.by && ` (${l.own!.by}, ${when(l.own!.at)})`}{l.own!.note && `: ${l.own!.note}`}</li>
        ))}
      </ul>
    </div>
  );
}
