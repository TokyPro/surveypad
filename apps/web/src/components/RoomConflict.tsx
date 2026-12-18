import type { Room } from "@surveypad/engine";
import { same, type QueueItem } from "../db";
import { discard, retry, takeServer } from "../sync";

const LABEL: Partial<Record<keyof Room, string>> = {
  name: "Name", count: "Identical rooms", width: "Width", length: "Length", openings: "Openings", finish: "Floor finish", product: "Product",
  rate: "Floorcovering cost", wastePct: "Waste (%)", existing: "Existing floor", subfloorType: "Existing subfloor", subfloor: "Subfloor condition",
  moisture: "Moisture", repairPct: "Share to repair", uplift: "Uplift", asbestos: "Asbestos", latex: "Latex", ply: "Plywood",
  extras: "Other tasks", stairs: "Stairs", obstacles: "Obstacles", notes: "Notes", furnitureUnits: "Furniture",
};
const show = (v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : v === true ? "yes" : v === false ? "no"
    : Array.isArray(v) ? `${v.length} line${v.length > 1 ? "s" : ""}` : typeof v === "object" ? "changed" : String(v);

export default function RoomConflict({ item, onKeep, onResolved }: { item: QueueItem; onKeep: () => void; onResolved: () => void }) {
  const act = (f: () => Promise<unknown>) => void f().then(onResolved);
  if (item.state === "error") return (
    <div className="alert error">
      The server refused this room: {item.message}
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" className="small" onClick={() => void retry(item.id)}>Try again</button>
        <button type="button" className="small danger" onClick={() => { if (confirm("Discard your changes to this room?")) act(() => discard(item.id)); }}>Discard my changes</button>
      </div>
    </div>
  );
  if (item.state !== "conflict") return null;
  const mine = item.room!, server = item.current?.data;
  const fields = server ? (Object.keys(mine) as (keyof Room)[]).filter((k) => k !== "id" && !same(mine[k], server[k])) : [];
  return (
    <div className="alert warn">
      <strong>{server ? "This room was changed on another device." : "This room was deleted on another device."}</strong> Nothing was overwritten: choose which version to keep.
      {fields.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>Field</th><th>My version</th><th>Server version</th></tr></thead>
            <tbody>{fields.map((k) => <tr key={k}><td>{LABEL[k] ?? k}</td><td>{show(mine[k])}</td><td>{show(server![k])}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" className="small" onClick={() => act(() => takeServer(item))}>{server ? "Use the server version" : "Accept the deletion"}</button>
        <button type="button" className="small danger" onClick={onKeep}>{server ? "Keep my version" : "Create the room again"}</button>
      </div>
    </div>
  );
}
