import { cornerName, estimateOpenings, openingLabel, wallName, type Opening, type Room } from "@surveypad/engine";
import { NumBox, Tick } from "./inputs";
import { isClosed } from "./drawing";

interface Props { room: Room; onChange: (r: Room) => void }
/** Doorways first, then stairs, so each kind sits in one section. */
const byKind = (r: Room) => [...r.openings].sort((a, b) => Number(a.kind === "stairs") - Number(b.kind === "stairs"));
const change = ({ room, onChange }: Props, id: string, patch: Partial<Opening>) =>
  onChange({ ...room, openings: estimateOpenings({ ...room, openings: room.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)) }) });

/** Where each doorway and stairway stands on its wall. */
export function OpeningRows(p: Props) {
  const { room } = p, n = room.outline.length;
  if (!isClosed(room) || !room.openings.length) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <b style={{ fontSize: 14 }}>Doorways and stairs</b>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Measure each one's width and its distance from the nearer corner of its wall. You can drag them on the drawing, or add more on step 1.</p>
      {byKind(room).map((o) => {
        const label = openingLabel(room.openings, o), stairs = o.kind === "stairs";
        return (
          <div key={o.id} className="oprow" data-dictsec={stairs ? "Stairs positions" : "Doorway positions"}>
            <b className={`opbadge ${o.kind}`}>{label}</b><span>{stairs ? "Stairs" : "Doorway"} on wall</span>
            <select aria-label={`${label} ${stairs ? "stairs" : "doorway"}: wall`} value={o.wall} onChange={(e) => change(p, o.id, { wall: Number(e.target.value), t: 0.5, dist: null, est: false })}>
              {room.outline.map((_, i) => <option key={i} value={i}>{wallName(i, n)}</option>)}
            </select>
            <label>Width <NumBox aria-label={`${label} width (m)`} value={o.width || null} onChange={(v) => change(p, o.id, { width: Math.min(50, v ?? 0) })} /> m</label>
            <label>
              <NumBox aria-label={`${label} distance from the corner (m)`} placeholder="Measure" className={o.dist === null ? "need" : o.est ? "est" : ""} title={o.est ? "Estimated from the sketch: measure to confirm" : ""}
                value={o.dist} onChange={(v) => change(p, o.id, { dist: v, est: false })} /> m from corner{o.est && <> <span className="esttag">estimate</span></>}
            </label>
            <select aria-label={`${label} measured from`} value={o.from} onChange={(e) => change(p, o.id, { from: e.target.value as Opening["from"], ...(o.est ? { t: 1 - o.t } : {}) })}>
              <option value="start">corner {cornerName(o.wall)}</option>
              <option value="end">corner {cornerName((o.wall + 1) % n)}</option>
            </select>
            <button type="button" className="btn small danger" onClick={() => p.onChange({ ...room, openings: room.openings.filter((x) => x.id !== o.id) })}>Remove</button>
          </div>
        );
      })}
    </div>
  );
}

/** Step 3: what each doorway and stairway needs. A room without a sketch only counts its doorways. */
export function DoorsStep(p: Props) {
  const { room, onChange } = p, n = room.outline.length;
  if (room.openings.length) return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        {byKind(room).map((o) => {
          const label = openingLabel(room.openings, o), stairs = o.kind === "stairs", what = stairs ? "stairway" : "doorway", at = n ? `wall ${wallName(o.wall, n)}` : "";
          return (
            <div key={o.id} className="opcheck" data-dictsec={stairs ? "Stairs requirements" : "Doorway requirements"} data-dictq={`${label} ${what}${at && ` on ${at}`}`}>
              <div className="row" style={{ gap: 8 }}>
                <b className={`opbadge ${o.kind}`}>{label}</b><b>{stairs ? "Stairway" : "Doorway"}</b>
                <span className="muted" style={{ fontSize: 13 }}>{[at, o.width > 0 ? `${o.width.toFixed(2)} m wide` : "width not entered"].filter(Boolean).join(" · ")}</span>
              </div>
              <Tick label="Requires threshold strip" checked={o.threshold} onChange={(threshold) => change(p, o.id, { threshold })} />
              {!stairs && <Tick label="Door requires trimming" checked={o.trim} onChange={(trim) => change(p, o.id, { trim })} />}
              {!stairs && <Tick label="Clip-top door edge to fit" checked={o.clip} onChange={(clip) => change(p, o.id, { clip })} />}
              <label className="field"><span>Notes</span>
                <textarea rows={2} maxLength={500} aria-label={`${label} ${what} notes`} placeholder={`Anything else about this ${what}`} value={o.note} onChange={(e) => change(p, o.id, { note: e.target.value })} />
              </label>
            </div>
          );
        })}
      </div>
      {n > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>These come from the sketch. Add, move or remove doorways and stairs on step 1.</p>}
      {!n && <div><button type="button" className="btn small" onClick={() => onChange({ ...room, doors: room.openings.filter((o) => o.kind === "door").length, trims: room.openings.filter((o) => o.trim).length, clips: room.openings.filter((o) => o.clip).length, openings: [] })}>Count the doorways instead</button></div>}
    </>
  );
  if (isClosed(room)) return <p className="muted" style={{ margin: 0, fontSize: 13 }}>No doorways or stairs on the sketch, so none are priced. If the room has any, drag them onto the walls on step 1.</p>;
  const count = (label: string, key: "doors" | "trims" | "clips") => (
    <label className="field"><span>{label}</span><NumBox whole max={1000} value={room[key]} onChange={(v) => onChange({ ...room, [key]: Math.min(1000, v ?? 0) })} /></label>
  );
  return (
    <>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>This room has no sketch, so enter the doorways here. Draw its outline on step 1 to place them on the walls instead.</p>
      <div className="form">{count("Doorways", "doors")}{count("Doors to trim", "trims")}{count("Clip-top door edges", "clips")}</div>
    </>
  );
}
