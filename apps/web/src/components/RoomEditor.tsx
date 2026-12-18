import { CATEGORIES, FINISH, OBSTACLE, OBSTACLES, roomMissing, roomSize, stairSizes, openingSchema, extraTaskSchema, type Finish, type Room } from "@surveypad/engine";
import type { Product, Rate } from "../types";
import ProductInput from "./ProductInput";

const num = (v: string): number | null => {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

interface FieldProps {
  label: string;
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  step?: string;
  min?: number;
  placeholder?: string;
}

export function NumField({ label, value, onChange, step = "0.01", min = 0, placeholder }: FieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number" inputMode="decimal" step={step} min={min} placeholder={placeholder}
        value={value ?? ""} onChange={(e) => onChange(num(e.target.value))}
      />
    </label>
  );
}

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="check">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

interface Props {
  room: Room;
  rates: Rate[];
  products: Product[];
  onChange: (room: Room) => void;
}

export default function RoomEditor({ room, rates, products, onChange }: Props) {
  const set = <K extends keyof Room>(key: K, value: Room[K]) => onChange({ ...room, [key]: value });
  const info = FINISH[room.finish];
  const size = roomOutlineSafe(room);
  const missing = roomMissing(room);
  const stair = room.kind === "stairs" ? stairSizes(room) : null;
  const obstacleCount = (k: (typeof OBSTACLES)[number]) => room.obstacles[k] ?? 0;

  return (
    <div className="stack">
      <div>
        <h2>{room.name || "Unnamed room"}</h2>
        <div className="row small muted">
          <span>{room.kind === "stairs" ? "Stairs" : "Room"}</span>
          {room.kind === "room" && "area" in size && <span>· {size.area.toFixed(2)} m² · perimeter {size.perimeter.toFixed(2)} m</span>}
          {room.kind === "stairs" && stair && <span>· {stair.steps} steps · {stair.area.toFixed(2)} m²</span>}
          {room.count > 1 && <span>· × {room.count}</span>}
          {room.outline.length > 0 && <span>· sketch with {room.outline.length} corners</span>}
        </div>
      </div>

      {missing.length > 0 && (
        <div className="alert warn" style={{ marginBottom: 0 }}>
          Still to fill in: {missing.join(", ")}
        </div>
      )}

      <fieldset>
        <legend>Room</legend>
        <div className="form-grid">
          <label className="field"><span>Room name</span><input value={room.name} onChange={(e) => set("name", e.target.value)} /></label>
          <label className="field">
            <span>Type</span>
            <select value={room.kind} onChange={(e) => set("kind", e.target.value as Room["kind"])}>
              <option value="room">Room</option>
              <option value="stairs">Stairs</option>
            </select>
          </label>
          <NumField label="Number of identical rooms" value={room.count} step="1" min={1} onChange={(v) => set("count", Math.max(1, Math.round(v ?? 1)))} />
        </div>
      </fieldset>

      {room.kind === "room" ? (
        <fieldset>
          <legend>Dimensions</legend>
          <div className="form-grid">
            <NumField label="Width (m)" value={room.width} onChange={(v) => set("width", v)} />
            <NumField label="Length (m)" value={room.length} onChange={(v) => set("length", v)} />
          </div>
          <OpeningsEditor room={room} onChange={onChange} />
        </fieldset>
      ) : (
        <fieldset>
          <legend>Stairs</legend>
          <div className="form-grid">
            <NumField label="Steps" value={room.stairs.steps} step="1" onChange={(v) => set("stairs", { ...room.stairs, steps: v === null ? null : Math.round(v) })} />
            <NumField label="Width (m)" value={room.stairs.width} onChange={(v) => set("stairs", { ...room.stairs, width: v })} />
            <NumField label="Riser (m)" value={room.stairs.riser} onChange={(v) => set("stairs", { ...room.stairs, riser: v })} />
            <NumField label="Tread (m)" value={room.stairs.tread} onChange={(v) => set("stairs", { ...room.stairs, tread: v })} />
            <NumField label="Landings" value={room.stairs.landings} step="1" onChange={(v) => set("stairs", { ...room.stairs, landings: Math.max(0, Math.round(v ?? 0)) })} />
            <NumField label="Thresholds (0-2)" value={room.stairs.thresholds} step="1" onChange={(v) => set("stairs", { ...room.stairs, thresholds: Math.min(2, Math.max(0, Math.round(v ?? 0))) })} />
            <NumField label="Open ends with edge angles (0-2)" value={room.stairs.edgeAngleSides} step="1" onChange={(v) => set("stairs", { ...room.stairs, edgeAngleSides: Math.min(2, Math.max(0, Math.round(v ?? 0))) })} />
          </div>
          <div style={{ marginTop: 10 }}>
            <Check label="Supply stair nosings" checked={room.stairs.nosings} onChange={(v) => set("stairs", { ...room.stairs, nosings: v })} />
          </div>
          {room.stairs.nosings && (
            <div className="form-grid" style={{ marginTop: 8 }}>
              <label className="field"><span>Nosing product</span><input value={room.stairs.nosingName} onChange={(e) => set("stairs", { ...room.stairs, nosingName: e.target.value })} /></label>
              <NumField label="Cost per nosing (£)" value={room.stairs.nosingRate} onChange={(v) => set("stairs", { ...room.stairs, nosingRate: v })} />
            </div>
          )}
        </fieldset>
      )}

      <fieldset>
        <legend>Floor finish</legend>
        <div className="form-grid">
          <label className="field">
            <span>Finish</span>
            <select value={room.finish} onChange={(e) => set("finish", e.target.value as Finish)}>
              {(Object.keys(FINISH) as Finish[]).map((f) => <option key={f} value={f}>{FINISH[f].label}</option>)}
            </select>
          </label>
          <ProductInput label="Product" value={room.product} products={products} finish={room.finish}
            onChange={(product, p) => onChange({ ...room, product, productId: p?.id ?? null, ...(p ? { rate: p.cost } : {}) })} />
          <NumField label="Floorcovering cost (£/m²)" value={room.rate} onChange={(v) => set("rate", v)} />
          <NumField label="Waste (%)" value={room.wastePct} step="0.1" onChange={(v) => set("wastePct", v ?? 0)} />
          <div style={{ alignSelf: "end" }}>
            <Check label="Waste entered by hand" checked={room.wasteManual} onChange={(v) => set("wasteManual", v)} />
          </div>
          {info.underlay && (
            <>
              <div style={{ alignSelf: "end" }}><Check label="Underlay" checked={room.underlay} onChange={(v) => set("underlay", v)} /></div>
              {room.underlay && (
                <>
                  <ProductInput label="Underlay product" value={room.underlayName} products={products} finish="underlay"
                    onChange={(underlayName, p) => onChange({ ...room, underlayName, ...(p ? { underlayRate: p.cost } : {}) })} />
                  <NumField label="Underlay cost (£/m²)" value={room.underlayRate} onChange={(v) => set("underlayRate", v)} />
                </>
              )}
            </>
          )}
          {room.finish === "broadloom" && (
            <label className="field">
              <span>Carpet fixing</span>
              <select value={room.carpetFix} onChange={(e) => set("carpetFix", e.target.value as Room["carpetFix"])}>
                <option value="gripper">Stretched on gripper</option>
                <option value="stick">Stick down</option>
                <option value="double">Double stick</option>
              </select>
            </label>
          )}
          {room.finish === "loose_lay" && (
            <div style={{ alignSelf: "end" }}><Check label="Tackifier" checked={room.tackifier} onChange={(v) => set("tackifier", v)} /></div>
          )}
          {info.canCove && <div style={{ alignSelf: "end" }}><Check label="Coved skirting (100 mm)" checked={room.cove} onChange={(v) => set("cove", v)} /></div>}
          {info.canSkirt && (
            <>
              <div style={{ alignSelf: "end" }}><Check label="Sit-on skirting" checked={room.sitOn} onChange={(v) => set("sitOn", v)} /></div>
              <div style={{ alignSelf: "end" }}><Check label="Set-in skirting" checked={room.setIn} onChange={(v) => set("setIn", v)} /></div>
            </>
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend>Existing floor and preparation</legend>
        <div className="form-grid">
          <label className="field">
            <span>Existing floor</span>
            <select value={room.existing} onChange={(e) => set("existing", e.target.value as Room["existing"])}>
              <option value="">—</option><option value="none">None</option><option value="carpet">Carpet</option><option value="vinyl">Vinyl</option>
              <option value="lvt">LVT</option><option value="timber">Timber / laminate</option><option value="ceramic">Ceramic tiles</option><option value="other">Other</option>
            </select>
          </label>
          <label className="field">
            <span>Existing subfloor</span>
            <select value={room.subfloorType} onChange={(e) => set("subfloorType", e.target.value as Room["subfloorType"])}>
              <option value="">—</option><option value="timber">Timber</option><option value="metal">Metal</option><option value="concrete">Concrete</option>
              <option value="quarry">Quarry tiles</option><option value="ceramic">Ceramic tiles</option><option value="other">Other</option>
            </select>
          </label>
          <label className="field">
            <span>Subfloor condition</span>
            <select value={room.subfloor} onChange={(e) => set("subfloor", e.target.value as Room["subfloor"])}>
              <option value="">—</option><option value="sound">Sound, ready to lay</option><option value="latex">Minor defects, smooth with latex</option><option value="ply">Timber boards, ply overlay needed</option><option value="screed">Screed damaged, repair and latex</option>
            </select>
          </label>
          <NumField label="Share to repair (%)" value={room.repairPct} step="1" placeholder="auto" onChange={(v) => set("repairPct", v)} />
          <label className="field">
            <span>Asbestos</span>
            <select value={room.asbestos} onChange={(e) => set("asbestos", e.target.value as Room["asbestos"])}>
              <option value="">—</option><option value="clear">Checked, clear</option><option value="post2000">Built after 2000</option><option value="acm">Present (ACM)</option>
            </select>
          </label>
          <NumField label="Moisture (% RH)" value={room.moisture} step="1" onChange={(v) => set("moisture", v)} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <Check label="Uplift existing floor" checked={room.uplift} onChange={(v) => set("uplift", v)} />
          <Check label="Stuck down (+50%)" checked={room.upliftStuck} onChange={(v) => set("upliftStuck", v)} />
          <Check label="Waste disposal" checked={room.wasteDisposal} onChange={(v) => set("wasteDisposal", v)} />
        </div>
        {room.wasteDisposal && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Waste disposal cost (£)" value={room.wasteDisposalCost} onChange={(v) => set("wasteDisposalCost", v)} />
          </div>
        )}
        <div className="row" style={{ marginTop: 8 }}>
          <Check label="Latex smoothing" checked={room.latex} onChange={(v) => set("latex", v)} />
          <Check label="6 mm plywood" checked={room.ply} onChange={(v) => set("ply", v)} />
          <Check label="DPM (epoxy resin)" checked={room.dpm} onChange={(v) => set("dpm", v)} />
        </div>
        {(room.latex || room.dpm) && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Latex depth (% of standard)" value={room.latexDepthPct} step="5" onChange={(v) => set("latexDepthPct", v ?? 100)} />
          </div>
        )}
        {room.ply && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Plywood cost (£/m²)" value={room.plyRate} placeholder="from the rate book" onChange={(v) => set("plyRate", v)} />
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Furniture and obstacles</legend>
        <div className="form-grid">
          <NumField label="Furniture units to move" value={room.furnitureUnits} step="1" onChange={(v) => set("furnitureUnits", Math.max(0, Math.round(v ?? 0)))} />
          <NumField label="People to move them" value={room.furniturePeople} step="1" onChange={(v) => set("furniturePeople", Math.max(1, Math.round(v ?? 1)))} />
          <NumField label="Fixed furniture cost (£)" value={room.furnitureFixed} onChange={(v) => set("furnitureFixed", v ?? 0)} />
          {OBSTACLES.map((k) => (
            <NumField
              key={k} label={OBSTACLE[k].label} value={room.obstacles[k] ?? 0} step="1"
              onChange={(v) => set("obstacles", { ...room.obstacles, [k]: Math.max(0, Math.round(v ?? 0)) })}
            />
          ))}
          <NumField label="Level change width (m)" value={room.rampWidth} onChange={(v) => set("rampWidth", v)} />
        </div>
      </fieldset>

      <fieldset>
        <legend>Other tasks or materials</legend>
        <ExtrasEditor room={room} rates={rates} onChange={onChange} />
      </fieldset>

      <label className="field">
        <span>Survey notes</span>
        <textarea value={room.notes} onChange={(e) => set("notes", e.target.value)} />
      </label>
    </div>
  );
}

function roomOutlineSafe(room: Room) {
  try {
    return roomSize(room);
  } catch {
    return { ok: false as const, reason: "invalid" };
  }
}

function OpeningsEditor({ room, onChange }: { room: Room; onChange: (r: Room) => void }) {
  const openings = room.openings;
  const update = (id: string, patch: Partial<Room["openings"][number]>) =>
    onChange({ ...room, openings: openings.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const add = () => onChange({ ...room, openings: [...openings, openingSchema.parse({ id: crypto.randomUUID() })] });
  const remove = (id: string) => onChange({ ...room, openings: openings.filter((o) => o.id !== id) });

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row between" style={{ marginBottom: 6 }}>
        <strong className="small">Openings / doors ({openings.length})</strong>
        <button type="button" className="small" onClick={add}>+ Opening</button>
      </div>
      {openings.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Wall</th><th>Width (m)</th><th>Threshold</th><th>Trim door</th><th>Clip top</th><th /></tr>
            </thead>
            <tbody>
              {openings.map((o) => (
                <tr key={o.id}>
                  <td><input type="number" min={0} max={60} step={1} style={{ width: 70 }} value={o.wall} onChange={(e) => update(o.id, { wall: Math.max(0, Number(e.target.value) || 0) })} /></td>
                  <td><input type="number" min={0.1} step={0.005} style={{ width: 90 }} value={o.width} onChange={(e) => update(o.id, { width: Math.max(0.1, Number(e.target.value) || 0.9) })} /></td>
                  <td><input type="checkbox" checked={o.threshold} onChange={(e) => update(o.id, { threshold: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={o.trim} onChange={(e) => update(o.id, { trim: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={o.clip} onChange={(e) => update(o.id, { clip: e.target.checked })} /></td>
                  <td><button type="button" className="small ghost" onClick={() => remove(o.id)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ExtrasEditor({ room, rates, onChange }: { room: Room; rates: Rate[]; onChange: (r: Room) => void }) {
  const extras = room.extras;
  const change = (id: string, patch: Partial<Room["extras"][number]>) =>
    onChange({ ...room, extras: extras.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const add = () => onChange({ ...room, extras: [...extras, extraTaskSchema.parse({ id: crypto.randomUUID() })] });
  const remove = (id: string) => onChange({ ...room, extras: extras.filter((x) => x.id !== id) });

  return (
    <div>
      <div className="row between" style={{ marginBottom: 6 }}>
        <span className="small muted">Tasks from the rate book or your own lines, priced on top of the rest.</span>
        <button type="button" className="small" onClick={add}>+ Line</button>
      </div>
      {extras.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Task</th><th>Description</th><th>Qty</th><th>Unit cost</th><th>Category</th><th /></tr>
            </thead>
            <tbody>
              {extras.map((x) => (
                <tr key={x.id}>
                  <td>
                    <select value={x.task ?? ""} onChange={(e) => change(x.id, { task: e.target.value || null })}>
                      <option value="">— Own line —</option>
                      {rates.map((r) => <option key={r.task} value={r.task}>{r.task}</option>)}
                    </select>
                  </td>
                  <td><input value={x.description} onChange={(e) => change(x.id, { description: e.target.value })} /></td>
                  <td><input type="number" step="0.01" min={0} style={{ width: 80 }} value={x.quantity} onChange={(e) => change(x.id, { quantity: Math.max(0, Number(e.target.value) || 0) })} /></td>
                  <td><input type="number" step="0.01" min={0} style={{ width: 100 }} value={x.rate ?? ""} onChange={(e) => change(x.id, { rate: num(e.target.value) })} placeholder="auto" /></td>
                  <td>
                    <select value={x.category} onChange={(e) => change(x.id, { category: e.target.value as (typeof CATEGORIES)[number] })}>
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </td>
                  <td><button type="button" className="small ghost" onClick={() => remove(x.id)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
