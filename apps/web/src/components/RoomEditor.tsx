import { CATEGORIES, FINISH, OBSTACLE, OBSTACLES, roomMissing, roomSize, stairSizes, type Finish, type Room } from "@surveypad/engine";
import type { Rate } from "../types";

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
  onChange: (room: Room) => void;
}

export default function RoomEditor({ room, rates, onChange }: Props) {
  const set = <K extends keyof Room>(key: K, value: Room[K]) => onChange({ ...room, [key]: value });
  const info = FINISH[room.finish];
  const size = roomOutlineSafe(room);
  const missing = roomMissing(room);
  const stair = room.kind === "stairs" ? stairSizes(room) : null;
  const obstacleCount = (k: (typeof OBSTACLES)[number]) => room.obstacles[k] ?? 0;

  return (
    <div className="stack">
      <div>
        <h2>{room.name || "Pièce sans nom"}</h2>
        <div className="row small muted">
          <span>{room.kind === "stairs" ? "Escalier" : "Pièce"}</span>
          {room.kind === "room" && "area" in size && <span>· {size.area.toFixed(2)} m² · périmètre {size.perimeter.toFixed(2)} m</span>}
          {room.kind === "stairs" && stair && <span>· {stair.steps} marches · {stair.area.toFixed(2)} m²</span>}
          {room.count > 1 && <span>· × {room.count}</span>}
          {room.outline.length > 0 && <span>· croquis {room.outline.length} sommets</span>}
        </div>
      </div>

      {missing.length > 0 && (
        <div className="alert warn" style={{ marginBottom: 0 }}>
          À compléter : {missing.join(", ")}
        </div>
      )}

      <fieldset>
        <legend>Identification</legend>
        <div className="form-grid">
          <label className="field"><span>Nom de la pièce</span><input value={room.name} onChange={(e) => set("name", e.target.value)} /></label>
          <label className="field">
            <span>Type</span>
            <select value={room.kind} onChange={(e) => set("kind", e.target.value as Room["kind"])}>
              <option value="room">Pièce</option>
              <option value="stairs">Escalier</option>
            </select>
          </label>
          <NumField label="Nombre identique" value={room.count} step="1" min={1} onChange={(v) => set("count", Math.max(1, v ?? 1))} />
        </div>
      </fieldset>

      {room.kind === "room" ? (
        <fieldset>
          <legend>Dimensions</legend>
          <div className="form-grid">
            <NumField label="Largeur (m)" value={room.width} onChange={(v) => set("width", v)} />
            <NumField label="Longueur (m)" value={room.length} onChange={(v) => set("length", v)} />
          </div>
          <OpeningsEditor room={room} onChange={onChange} />
        </fieldset>
      ) : (
        <fieldset>
          <legend>Escalier</legend>
          <div className="form-grid">
            <NumField label="Marches" value={room.stairs.steps} step="1" onChange={(v) => set("stairs", { ...room.stairs, steps: v === null ? null : Math.round(v) })} />
            <NumField label="Largeur (m)" value={room.stairs.width} onChange={(v) => set("stairs", { ...room.stairs, width: v })} />
            <NumField label="Hauteur de marche (m)" value={room.stairs.riser} onChange={(v) => set("stairs", { ...room.stairs, riser: v })} />
            <NumField label="Giron (m)" value={room.stairs.tread} onChange={(v) => set("stairs", { ...room.stairs, tread: v })} />
            <NumField label="Paliers" value={room.stairs.landings} step="1" onChange={(v) => set("stairs", { ...room.stairs, landings: Math.max(0, Math.round(v ?? 0)) })} />
            <NumField label="Seuils (0-2)" value={room.stairs.thresholds} step="1" onChange={(v) => set("stairs", { ...room.stairs, thresholds: Math.min(2, Math.max(0, Math.round(v ?? 0))) })} />
            <NumField label="Nez de marche : côtés (0-2)" value={room.stairs.edgeAngleSides} step="1" onChange={(v) => set("stairs", { ...room.stairs, edgeAngleSides: Math.min(2, Math.max(0, Math.round(v ?? 0))) })} />
          </div>
          <div style={{ marginTop: 10 }}>
            <Check label="Nez de marches à fournir" checked={room.stairs.nosings} onChange={(v) => set("stairs", { ...room.stairs, nosings: v })} />
          </div>
          {room.stairs.nosings && (
            <div className="form-grid" style={{ marginTop: 8 }}>
              <label className="field"><span>Produit nez de marche</span><input value={room.stairs.nosingName} onChange={(e) => set("stairs", { ...room.stairs, nosingName: e.target.value })} /></label>
              <NumField label="Coût unitaire nez de marche" value={room.stairs.nosingRate} onChange={(v) => set("stairs", { ...room.stairs, nosingRate: v })} />
            </div>
          )}
        </fieldset>
      )}

      <fieldset>
        <legend>Revêtement</legend>
        <div className="form-grid">
          <label className="field">
            <span>Finition</span>
            <select value={room.finish} onChange={(e) => set("finish", e.target.value as Finish)}>
              {(Object.keys(FINISH) as Finish[]).map((f) => <option key={f} value={f}>{FINISH[f].label}</option>)}
            </select>
          </label>
          <label className="field"><span>Produit</span><input value={room.product} placeholder="Réf. / nom du produit" onChange={(e) => set("product", e.target.value)} /></label>
          <NumField label="Coût revêtement (£/m²)" value={room.rate} onChange={(v) => set("rate", v)} />
          <NumField label="Perte (%)" value={room.wastePct} step="0.1" onChange={(v) => set("wastePct", v ?? 0)} />
          <div style={{ alignSelf: "end" }}>
            <Check label="Perte saisie à la main" checked={room.wasteManual} onChange={(v) => set("wasteManual", v)} />
          </div>
          {info.underlay && (
            <>
              <div style={{ alignSelf: "end" }}><Check label="Sous-couche" checked={room.underlay} onChange={(v) => set("underlay", v)} /></div>
              {room.underlay && (
                <>
                  <label className="field"><span>Nom sous-couche</span><input value={room.underlayName} onChange={(e) => set("underlayName", e.target.value)} /></label>
                  <NumField label="Coût sous-couche (£/m²)" value={room.underlayRate} onChange={(v) => set("underlayRate", v)} />
                </>
              )}
            </>
          )}
          {room.finish === "broadloom" && (
            <label className="field">
              <span>Fixation moquette</span>
              <select value={room.carpetFix} onChange={(e) => set("carpetFix", e.target.value as Room["carpetFix"])}>
                <option value="gripper">Tendue sur gripper</option>
                <option value="stick">Collée</option>
                <option value="double">Double encollage</option>
              </select>
            </label>
          )}
          {room.finish === "loose_lay" && (
            <div style={{ alignSelf: "end" }}><Check label="Tackifier" checked={room.tackifier} onChange={(v) => set("tackifier", v)} /></div>
          )}
          {info.canCove && <div style={{ alignSelf: "end" }}><Check label="Plinthe cintrée (cove 100 mm)" checked={room.cove} onChange={(v) => set("cove", v)} /></div>}
          {info.canSkirt && (
            <>
              <div style={{ alignSelf: "end" }}><Check label="Plinthe rapportée (sit-on)" checked={room.sitOn} onChange={(v) => set("sitOn", v)} /></div>
              <div style={{ alignSelf: "end" }}><Check label="Plinthe encastrée (set-in)" checked={room.setIn} onChange={(v) => set("setIn", v)} /></div>
            </>
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend>Support existant et préparation</legend>
        <div className="form-grid">
          <label className="field">
            <span>Revêtement existant</span>
            <select value={room.existing} onChange={(e) => set("existing", e.target.value as Room["existing"])}>
              <option value="">—</option><option value="none">Aucun</option><option value="carpet">Moquette</option><option value="vinyl">Vinyle</option>
              <option value="lvt">LVT</option><option value="timber">Bois / stratifié</option><option value="ceramic">Carrelage</option><option value="other">Autre</option>
            </select>
          </label>
          <label className="field">
            <span>Type de support</span>
            <select value={room.subfloorType} onChange={(e) => set("subfloorType", e.target.value as Room["subfloorType"])}>
              <option value="">—</option><option value="timber">Bois</option><option value="metal">Métal</option><option value="concrete">Béton</option>
              <option value="quarry">Quarry tiles</option><option value="ceramic">Carrelage</option><option value="other">Autre</option>
            </select>
          </label>
          <label className="field">
            <span>État du support</span>
            <select value={room.subfloor} onChange={(e) => set("subfloor", e.target.value as Room["subfloor"])}>
              <option value="">—</option><option value="sound">Sain</option><option value="latex">À ragréer</option><option value="ply">Contreplaqué</option><option value="screed">Chape</option>
            </select>
          </label>
          <NumField label="Part à réparer (%)" value={room.repairPct} step="1" placeholder="auto" onChange={(v) => set("repairPct", v)} />
          <label className="field">
            <span>Amiante</span>
            <select value={room.asbestos} onChange={(e) => set("asbestos", e.target.value as Room["asbestos"])}>
              <option value="">—</option><option value="clear">Absente / contrôlée</option><option value="post2000">Post-2000</option><option value="acm">Présente (ACM)</option>
            </select>
          </label>
          <NumField label="Humidité (%)" value={room.moisture} step="1" onChange={(v) => set("moisture", v)} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <Check label="Dépose de l'existant" checked={room.uplift} onChange={(v) => set("uplift", v)} />
          <Check label="Collé au support (+50 %)" checked={room.upliftStuck} onChange={(v) => set("upliftStuck", v)} />
          <Check label="Évacuation des déchets" checked={room.wasteDisposal} onChange={(v) => set("wasteDisposal", v)} />
        </div>
        {room.wasteDisposal && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Coût évacuation (£)" value={room.wasteDisposalCost} onChange={(v) => set("wasteDisposalCost", v)} />
          </div>
        )}
        <div className="row" style={{ marginTop: 8 }}>
          <Check label="Ragréage (latex)" checked={room.latex} onChange={(v) => set("latex", v)} />
          <Check label="Contreplaqué 6 mm" checked={room.ply} onChange={(v) => set("ply", v)} />
          <Check label="DPM (résine époxy)" checked={room.dpm} onChange={(v) => set("dpm", v)} />
        </div>
        {(room.latex || room.dpm) && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Épaisseur ragrage (% standard)" value={room.latexDepthPct} step="5" onChange={(v) => set("latexDepthPct", v ?? 100)} />
          </div>
        )}
        {room.ply && (
          <div className="form-grid" style={{ marginTop: 8 }}>
            <NumField label="Coût contreplaqué (£/m²)" value={room.plyRate} placeholder="tarif du book" onChange={(v) => set("plyRate", v)} />
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Mobilier et obstacles</legend>
        <div className="form-grid">
          <NumField label="Unités de mobilier à déplacer" value={room.furnitureUnits} step="1" onChange={(v) => set("furnitureUnits", Math.max(0, Math.round(v ?? 0)))} />
          <NumField label="Personnes pour le déplacement" value={room.furniturePeople} step="1" onChange={(v) => set("furniturePeople", Math.max(1, Math.round(v ?? 1)))} />
          <NumField label="Forfait mobilier (£)" value={room.furnitureFixed} onChange={(v) => set("furnitureFixed", v ?? 0)} />
          {OBSTACLES.map((k) => (
            <NumField
              key={k} label={OBSTACLE[k].label} value={room.obstacles[k] ?? 0} step="1"
              onChange={(v) => set("obstacles", { ...room.obstacles, [k]: Math.max(0, Math.round(v ?? 0)) })}
            />
          ))}
          <NumField label="Largeur rampe / niveau (m)" value={room.rampWidth} onChange={(v) => set("rampWidth", v)} />
        </div>
      </fieldset>

      <fieldset>
        <legend>Tâches supplémentaires</legend>
        <ExtrasEditor room={room} rates={rates} onChange={onChange} />
      </fieldset>

      <label className="field">
        <span>Notes de relevé</span>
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
  const add = () => onChange({ ...room, openings: [...openings, { id: crypto.randomUUID(), wall: 0, width: 0.9, threshold: true, trim: false, clip: false }] });
  const remove = (id: string) => onChange({ ...room, openings: openings.filter((o) => o.id !== id) });

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row between" style={{ marginBottom: 6 }}>
        <strong className="small">Ouvertures / portes ({openings.length})</strong>
        <button type="button" className="small" onClick={add}>+ Ouverture</button>
      </div>
      {openings.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Mur</th><th>Largeur (m)</th><th>Seuil</th><th>Bas de porte</th><th>Clip top</th><th /></tr>
            </thead>
            <tbody>
              {openings.map((o) => (
                <tr key={o.id}>
                  <td><input type="number" min={0} max={60} step={1} style={{ width: 70 }} value={o.wall} onChange={(e) => update(o.id, { wall: Math.max(0, Number(e.target.value) || 0) })} /></td>
                  <td><input type="number" min={0.1} step={0.005} style={{ width: 90 }} value={o.width} onChange={(e) => update(o.id, { width: Math.max(0.1, Number(e.target.value) || 0.9) })} /></td>
                  <td><input type="checkbox" checked={o.threshold} onChange={(e) => update(o.id, { threshold: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={o.trim} onChange={(e) => update(o.id, { trim: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={o.clip} onChange={(e) => update(o.id, { clip: e.target.checked })} /></td>
                  <td><button type="button" className="small ghost" onClick={() => remove(o.id)}>Retirer</button></td>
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
  const add = () => onChange({ ...room, extras: [...extras, { id: crypto.randomUUID(), task: null, description: "", quantity: 1, rate: null, category: "Labour" }] });
  const remove = (id: string) => onChange({ ...room, extras: extras.filter((x) => x.id !== id) });

  return (
    <div>
      <div className="row between" style={{ marginBottom: 6 }}>
        <span className="small muted">Tâches du book ou lignes libres, chiffrées en plus du reste.</span>
        <button type="button" className="small" onClick={add}>+ Ligne</button>
      </div>
      {extras.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Tâche</th><th>Description</th><th>Qté</th><th>Coût unitaire</th><th>Catégorie</th><th /></tr>
            </thead>
            <tbody>
              {extras.map((x) => (
                <tr key={x.id}>
                  <td>
                    <select value={x.task ?? ""} onChange={(e) => change(x.id, { task: e.target.value || null })}>
                      <option value="">— Ligne libre —</option>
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
                  <td><button type="button" className="small ghost" onClick={() => remove(x.id)}>Retirer</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
