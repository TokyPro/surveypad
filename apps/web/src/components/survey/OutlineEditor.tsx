import { useEffect, useRef, useState, type PointerEvent as Press } from "react";
import {
  applyOutline, cornerName, cornerOnWall, moveCorner, moveWall, removeCorner, removeStairCorner, reshapeStairs, reverseStairs, samePoint, tidyOutline, wallsCross, type Point, type Room,
} from "@surveypad/engine";
import { CELL, Grid, VIEW_BOX, colourOf, gridPoint, panByHand } from "./drawing";

interface Drag { i: number; corner: boolean; added: boolean; before: Point[]; from: Point[]; at: Point }
const equal = (a: Point[], b: Point[]) => a.length === b.length && a.every((p, i) => samePoint(p, b[i]!));

/** Adjusts a finished outline: round dots move walls, square handles move corners, and corners can be added or removed. */
export default function OutlineEditor({ room, onChange, onDone }: { room: Room; onChange: (r: Room) => void; onDone: () => void }) {
  const stair = room.kind === "stairs", saved = stair ? room.stairs.outline : room.outline;
  const [moving, setMoving] = useState<Point[] | null>(null), drag = useRef<Drag | null>(null);
  const [adding, setAdding] = useState(false), [selected, setSelected] = useState<number | null>(null), [note, setNote] = useState(""), [error, setError] = useState("");
  const svg = useRef<SVGSVGElement>(null), points = moving ?? saved, n = points.length, least = stair ? 4 : 3;

  const take = (e: Press, d: Omit<Drag, "at">, at?: Point) => {
    e.preventDefault();
    e.stopPropagation();
    svg.current!.setPointerCapture?.(e.pointerId);
    drag.current = { ...d, at: at ?? gridPoint(svg.current!, e) };
    setError("");
    setMoving(d.from);
  };
  const addCorner = (e: Press, i: number) => {
    const t = cornerOnWall(saved, i, gridPoint(svg.current!, e));
    e.preventDefault();
    e.stopPropagation();
    if (!t) return setError("That wall is too short to take another corner there.");
    setAdding(false);
    setError("");
    if (stair) {
      onChange({ ...room, stairs: { ...room.stairs, outline: saved.toSpliced(i + 1, 0, t, [t[0], t[1]]) } });
      setSelected(null);
      return setNote("The wall is now in two parts. Drag either part to make the turn.");
    }
    setSelected(i + 1);
    take(e, { i: i + 1, corner: true, added: true, before: saved, from: saved.toSpliced(i + 1, 0, t) }, t);
  };
  const move = (e: Press) => {
    const d = drag.current;
    if (!d) return;
    e.preventDefault();
    const g = gridPoint(svg.current!, e), dx = g[0] - d.at[0], dy = g[1] - d.at[1];
    setMoving(d.corner ? moveCorner(d.from, d.i, dx, dy, stair) : moveWall(d.from, d.i, dx, dy));
  };
  const drop = () => {
    const d = drag.current, now = moving;
    drag.current = null;
    setMoving(null);
    if (!d || !now || equal(now, d.before)) return;
    const back = (why: string) => { setSelected(null); setError(why); };
    const next = tidyOutline(now, d.added ? now[d.i] : null);
    if (stair) {
      const s = reshapeStairs(room.stairs, next);
      if (!s) return back("That would no longer read as a stairway, so it has gone back. Try a smaller move.");
      setSelected(null);
      setNote("");
      return onChange({ ...room, stairs: s });
    }
    if (next.length < 3 || wallsCross(next)) return back(`That would make the walls cross, so the ${d.corner ? "corner" : "wall"} has gone back.`);
    const out = applyOutline(room, next, d.added ? { added: d.i } : d.corner ? { corner: d.i } : { wall: d.i });
    if (next.length !== now.length) setSelected(null);
    setNote(out.note);
    onChange(out.room);
  };
  const remove = () => {
    if (selected === null) return;
    const out = stair ? removeStairCorner(room.stairs, selected) : removeCorner(room, selected);
    if (typeof out === "string") return setError(out);
    setError("");
    setSelected(null);
    if ("note" in out) { setNote(out.note); onChange(out.room as Room); }
    else { setNote(""); onChange({ ...room, stairs: out as Room["stairs"] }); }
  };
  useEffect(() => {
    if (selected === null || n <= least) return;
    const key = (e: KeyboardEvent) => {
      if (!["Delete", "Backspace"].includes(e.key) || (e.target as Element).closest?.("input, textarea, select")) return;
      e.preventDefault();
      remove();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  const done = () => {
    if (stair) onChange({ ...room, stairs: { ...room.stairs, outline: tidyOutline(saved) } });
    onDone();
  };

  const route = room.stairs.route, mid: Point = [points.reduce((t, p) => t + p[0], 0) / n, points.reduce((t, p) => t + p[1], 0) / n];
  return (
    <>
      <p className="muted" style={{ margin: 0, fontSize: 14, maxWidth: "62ch" }}>
        {stair
          ? <><b>Round dots move a wall</b> and <b>square handles move a corner</b>; the walls either side follow so the outline stays square. Make a flight longer or shorter, or widen a landing. Add a corner splits a wall so one part can be dragged out to make a turn; Remove corner straightens the step at that corner. Press Done when it looks right.</>
          : <><b>Round dots move a wall:</b> drag one and the walls either side stretch to follow. <b>Square handles move a corner</b> on its own, to any angle. Use Add a corner and Remove corner to change the shape. Wall lengths already entered are kept for the walls that don't change. Press Done when it looks right.</>}
      </p>
      {note && <div className={`note${stair ? "" : " warn"}`} style={{ margin: 0 }}>{note}</div>}
      <svg ref={svg} className="skgrid live" viewBox={VIEW_BOX} style={{ touchAction: "none" }} role="img" aria-label={`Outline of ${room.name}: drag a round dot to move a wall, a square handle to move a corner`}
        onPointerDown={(e) => panByHand(e)} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}>
        <defs><marker id="stArrowE" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" className="starrowhead" /></marker></defs>
        <Grid />
        <polygon points={points.map((p) => `${p[0] * CELL},${p[1] * CELL}`).join(" ")} className="skpath" style={{ fill: colourOf(room), fillOpacity: 0.2 }} />
        {stair && route.length > 1 && <>
          <path d={`M${route.map((p) => `${p[0] * CELL} ${p[1] * CELL}`).join(" L")}`} className="starrow" style={{ fill: "none", strokeDasharray: "6 6" }} markerEnd="url(#stArrowE)" />
          <text x={route[0]![0] * CELL + Math.sign(route[0]![0] - route[1]![0]) * (CELL * 0.5 + 22)} y={route[0]![1] * CELL + Math.sign(route[0]![1] - route[1]![1]) * (CELL * 0.5 + 16) + 4} textAnchor="middle" className="stsmall">UP</text>
        </>}
        {!stair && points.map((p, i) => {
          const dx = p[0] - mid[0], dy = p[1] - mid[1], d = Math.hypot(dx, dy) || 1;
          return <text key={i} x={p[0] * CELL + (dx / d) * 22} y={p[1] * CELL + (dy / d) * 22 + 4} textAnchor="middle" className="stsmall">{cornerName(i)}</text>;
        })}
        {points.map((a, i) => {
          const b = points[(i + 1) % n]!;
          if (samePoint(a, b)) return null;
          const cursor = adding ? "copy" : Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? "ns-resize" : "ew-resize";
          const press = (e: Press) => (adding ? addCorner(e, i) : take(e, { i, corner: false, added: false, before: saved, from: saved }));
          return (
            <g key={i} style={{ cursor }} onPointerDown={press}>
              <line x1={a[0] * CELL} y1={a[1] * CELL} x2={b[0] * CELL} y2={b[1] * CELL} stroke="transparent" strokeWidth={26} />
              {!adding && <circle cx={((a[0] + b[0]) / 2) * CELL} cy={((a[1] + b[1]) / 2) * CELL} r={10} className="skstart" />}
            </g>
          );
        })}
        {points.map((p, i) => (
          <g key={i} style={{ cursor: "move" }} onPointerDown={(e) => { setSelected(i); take(e, { i, corner: true, added: false, before: saved, from: saved }); }}>
            <rect x={p[0] * CELL - 15} y={p[1] * CELL - 15} width={30} height={30} fill="transparent" />
            <rect x={p[0] * CELL - 8} y={p[1] * CELL - 8} width={16} height={16} rx={2} className={`edcorner${i === selected ? " sel" : ""}`} />
          </g>
        ))}
      </svg>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn small primary" onClick={done}>Done</button>
        <button type="button" className={`btn small${adding ? " primary" : ""}`} onClick={() => { setAdding(!adding); setSelected(null); }}>{adding ? "Cancel adding" : "Add a corner"}</button>
        <button type="button" className="btn small danger" disabled={selected === null || n <= least} onClick={remove}>Remove corner</button>
        {stair && <button type="button" className="btn small" onClick={() => onChange({ ...room, stairs: reverseStairs(room.stairs) })}>Reverse direction</button>}
        <span className="muted" style={{ fontSize: 12, flex: "1 1 200px" }}>
          {adding
            ? stair ? "Tap a wall where the new corner goes. The wall splits there into two parts you can drag." : "Tap a wall where the new corner goes, or press and drag it into place."
            : selected !== null
              ? n > least ? `Corner ${stair ? "" : `${cornerName(selected)} `}selected.` : `${stair ? "A stairway" : "A room"} needs at least ${least} corners.`
              : "To remove a corner, tap its square handle first."}
        </span>
      </div>
      {error && <div className="err">{error}</div>}
    </>
  );
}
