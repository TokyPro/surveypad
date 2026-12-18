import { useRef, useState, type PointerEvent as Press, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  FINISH, GRID_H, GRID_W, cornerName, insidePolygon, nearestWall, openingAt, openingLabel, roomOutline, type Opening, type Point, type Room,
} from "@surveypad/engine";

/* The drawing grid on the screen: squares of 20 units, with room round it for the labels. */
export const CELL = 20, VIEW_W = GRID_W * CELL, VIEW_H = GRID_H * CELL, VIEW_BOX = `-32 -32 ${VIEW_W + 64} ${VIEW_H + 64}`;
export const colourOf = (r: Pick<Room, "finish">) => FINISH[r.finish].colour;
/** A sketched room whose outline is closed. A room with neither corners nor an open sketch was entered as width × length. */
export const isSketched = (r: Room) => r.outlineOpen || r.outline.length > 0;
export const isClosed = (r: Room) => !r.outlineOpen && r.outline.length >= 3;

export function Grid() {
  return (
    <g className="gl">
      {Array.from({ length: GRID_W + 1 }, (_, i) => <line key={`v${i}`} x1={i * CELL} y1={0} x2={i * CELL} y2={VIEW_H} />)}
      {Array.from({ length: GRID_H + 1 }, (_, i) => <line key={`h${i}`} x1={0} y1={i * CELL} x2={VIEW_W} y2={i * CELL} />)}
    </g>
  );
}

/** Where a press is, in the drawing's own units. */
export function drawingPoint(svg: SVGSVGElement, e: { clientX: number; clientY: number }): Point {
  const b = svg.getBoundingClientRect(), v = svg.viewBox.baseVal;
  return [((e.clientX - b.left) / b.width) * v.width + v.x, ((e.clientY - b.top) / b.height) * v.height + v.y];
}
export const gridPoint = (svg: SVGSVGElement, e: { clientX: number; clientY: number }): Point => {
  const [x, y] = drawingPoint(svg, e);
  return [x / CELL, y / CELL];
};

/**
 * Follows one finger or the mouse until it lets go, wherever it goes. `done` gets `false` when the browser took the
 * gesture away.
 */
export function followPointer(id: number, move: (e: PointerEvent) => void, done: (kept: boolean, e: PointerEvent) => void) {
  const onMove = (e: PointerEvent) => { if (e.pointerId === id) move(e); };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", end);
    document.removeEventListener("pointercancel", end);
    done(e.type === "pointerup", e);
  };
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
}

/**
 * Tablets ignore "don't scroll here" on shapes inside a drawing, so drawings with parts to drag block scrolling as a
 * whole and a swipe on an empty part scrolls by hand: the drawing's own box first, then the page.
 */
export function panByHand(e: Press, box?: HTMLElement | null, moved?: () => void) {
  if (e.pointerType !== "touch") return;
  let x = e.clientX, y = e.clientY, on = false;
  followPointer(e.pointerId, (m) => {
    const dx = m.clientX - x, dy = m.clientY - y;
    if (!on && Math.hypot(dx, dy) < 8) return;
    on = true; x = m.clientX; y = m.clientY;
    let left = -dx, top = -dy;
    if (box) {
      const l = box.scrollLeft, t = box.scrollTop;
      box.scrollLeft += left; box.scrollTop += top;
      left -= box.scrollLeft - l; top -= box.scrollTop - t;
    }
    window.scrollBy(left, top);
  }, () => { if (on) moved?.(); });
}

/* --------------------------------------------------------------- the room's outline */

/** The outline in drawing units: to scale once the walls are measured and fit, otherwise as sketched. */
export function drawnOutline(r: Room): { measured: boolean; points: Point[] } {
  const o = isClosed(r) ? roomOutline(r) : null;
  if (o?.ok) {
    const k = Math.min((VIEW_W - 120) / o.width, (VIEW_H - 40) / o.length), x = (VIEW_W - o.width * k) / 2, y = (VIEW_H - o.length * k) / 2;
    return { measured: true, points: o.points.map((p): Point => [x + p[0] * k, y + p[1] * k]) };
  }
  return { measured: false, points: r.outline.map((p): Point => [p[0] * CELL, p[1] * CELL]) };
}

/** The way out of the room from the middle of a wall. */
function outward(all: Point[], p: Point, q: Point, reach = 4): Point {
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, x = -(q[1] - p[1]) / long, y = (q[0] - p[0]) / long;
  return insidePolygon(all, (p[0] + q[0]) / 2 + x * reach, (p[1] + q[1]) / 2 + y * reach) ? [-x, -y] : [x, y];
}

type StartOpening = (e: Press, kind: Opening["kind"], id?: string) => void;
function Openings({ room, points, part, onStart }: { room: Room; points: Point[]; part: "gaps" | "marks"; onStart?: StartOpening }) {
  return <>{room.openings.map((o) => {
    if (o.wall >= points.length) return null;
    const a = points[o.wall]!, b = points[(o.wall + 1) % points.length]!, long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, wall = room.walls[o.wall] ?? 0;
    const at = openingAt(room, o), half = wall > 0 && o.width > 0 ? o.width / 2 / wall : Math.min(0.3, (o.kind === "stairs" ? 20 : 16) / long);
    const on = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], from = on(Math.max(0, at - half)), to = on(Math.min(1, at + half)), m = on(at);
    if (part === "gaps") return <line key={o.id} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} className="opline" />;
    let nx = -(b[1] - a[1]) / long, ny = (b[0] - a[0]) / long;
    if (!insidePolygon(points, m[0] + nx * 18, m[1] + ny * 18)) { nx = -nx; ny = -ny; }
    const label = openingLabel(room.openings, o), x = m[0] + nx * 18, y = m[1] + ny * 18;
    return (
      <g key={o.id} className={`opmark ${o.kind}`} role="button" aria-label={`${o.kind === "stairs" ? "Stairs" : "Doorway"} ${label}, drag to move`} onPointerDown={onStart && ((e) => onStart(e, o.kind, o.id))}>
        <circle cx={x} cy={y} r={12} className="opdot" />
        <text x={x} y={y + 4} textAnchor="middle" className="optext">{label}</text>
      </g>
    );
  })}</>;
}

export function RoomOutline({ room, svgRef, onStart }: { room: Room; svgRef?: RefObject<SVGSVGElement | null>; onStart?: StartOpening }) {
  const { measured, points } = drawnOutline(room), n = points.length, closed = isClosed(room);
  return (
    <svg ref={svgRef} className="skgrid" style={closed ? { touchAction: "none" } : undefined} onPointerDown={closed ? (e) => panByHand(e) : undefined} viewBox={VIEW_BOX} role="img"
      aria-label={`${measured ? "To-scale outline" : "Outline sketch"} of ${room.name}`}>
      {!measured && <Grid />}
      {n > 0 && <path d={`M${points.map((p) => p.join(" ")).join(" L")}${closed ? " Z" : ""}`} className="skpath" style={{ fill: closed ? colourOf(room) : "none", fillOpacity: 0.22 }} />}
      {closed && <Openings room={room} points={points} part="gaps" />}
      {closed && points.map((p, i) => {
        const q = points[(i + 1) % n]!, wall = room.walls[i] ?? 0;
        if (!(wall > 0)) return null;
        const [ux, uy] = outward(points, p, q), text = `${wall.toFixed(2)} m`, wide = text.length * 7 + 10;
        return <text key={i} x={(p[0] + q[0]) / 2 + ux * (12 + Math.abs(ux) * (wide / 2 - 6))} y={(p[1] + q[1]) / 2 + uy * 12 + 4} textAnchor="middle" className="wlen">{text}</text>;
      })}
      {closed && points.map((p, i) => {
        const a = outward(points, points[(i - 1 + n) % n]!, p), b = outward(points, p, points[(i + 1) % n]!), dx = a[0] + b[0], dy = a[1] + b[1], d = Math.hypot(dx, dy) || 1;
        const x = p[0] + (dx / d) * 16, y = p[1] + (dy / d) * 16;
        return <g key={i}><circle cx={x} cy={y} r={10} className="wl" /><text x={x} y={y + 4} textAnchor="middle" className="wlt">{cornerName(i)}</text></g>;
      })}
      {closed && <Openings room={room} points={points} part="marks" onStart={onStart} />}
    </svg>
  );
}

/* -------------------------------------------------- doorways and stairs dragged onto the walls */

interface Dragged { kind: Opening["kind"]; id?: string; x: number; y: number }
/** Drags a doorway or stairs onto a wall, or an existing one to another place. A press without a drag adds it to the first wall. */
export function useOpeningDrag(room: Room, place: (o: { kind: Opening["kind"]; id?: string; wall: number; t: number }) => void, say: (message: string) => void) {
  const svg = useRef<SVGSVGElement>(null), [drag, setDrag] = useState<Dragged | null>(null);
  const latest = useRef(room);
  latest.current = room;
  const start: StartOpening = (e, kind, id) => {
    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = [e.clientX, e.clientY] as const;
    let moved = false;
    setDrag({ kind, id, x: e.clientX, y: e.clientY });
    followPointer(e.pointerId, (m) => {
      if (Math.hypot(m.clientX - from[0], m.clientY - from[1]) > 6) moved = true;
      setDrag({ kind, id, x: m.clientX, y: m.clientY });
    }, (kept, end) => {
      setDrag(null);
      if (!kept || !svg.current) return;
      if (!moved) {
        if (id) return;
        place({ kind, wall: 0, t: 0.5 });
        return say("placed");
      }
      const [x, y] = drawingPoint(svg.current, end), near = nearestWall(drawnOutline(latest.current).points, x, y);
      if (near.distance > 45) return say("Drop it on one of the room's walls.");
      say("");
      place({ kind, id, wall: near.wall, t: near.t });
    });
  };
  const known = drag?.id ? room.openings.find((o) => o.id === drag.id) : undefined;
  const ghost: ReactNode = drag && createPortal(
    <div className={`opghost ${drag.kind}`} style={{ left: drag.x, top: drag.y }}>{known ? openingLabel(room.openings, known) : drag.kind === "stairs" ? "Stairs" : "Doorway"}</div>, document.body);
  return { svg, start, ghost };
}

/* ------------------------------------------------------------------- drawing it */

/**
 * The grid to draw on: one line round the walls with a finger or the mouse, or a click on each corner. `onStroke` gets
 * the path of a line, `onTap` a click; both in grid squares. `preview` is the line a click would add.
 */
export function SketchPad({ name, points, onStroke, onTap, preview }: {
  name: string; points: Point[]; onStroke: (path: Point[]) => void; onTap: (at: Point) => void; preview: (to: Point) => Point;
}) {
  const [ink, setInk] = useState<Point[]>([]), path = useRef<Point[] | null>(null), last = points[points.length - 1];
  const on = (p: Point) => `${p[0] * CELL} ${p[1] * CELL}`;
  const end = () => {
    const raw = path.current;
    path.current = null;
    setInk([]);
    if (!raw) return;
    const travel = raw.reduce((t, q, i) => (i ? t + Math.hypot(q[0] - raw[i - 1]![0], q[1] - raw[i - 1]![1]) : 0), 0);
    if (raw.length < 3 || travel < 0.6) onTap(raw[0]!); else onStroke(raw);
  };
  return (
    <svg className="skgrid live" viewBox={VIEW_BOX} role="img" aria-label={`Outline sketch of ${name}`}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        path.current = [gridPoint(e.currentTarget, e)];
        setInk([]);
      }}
      onPointerMove={(e) => {
        const at = gridPoint(e.currentTarget, e);
        if (path.current) { e.preventDefault(); path.current.push(at); setInk([...path.current]); }
        else if (e.pointerType !== "touch" && last) setInk([last, preview(at)]);
      }}
      onPointerUp={end} onPointerCancel={end} onPointerLeave={() => { if (!path.current) setInk([]); }}>
      <Grid />
      {points.length > 0 && <path d={`M${points.map(on).join(" L")}`} className="skpath" style={{ fill: "none" }} />}
      {points[0] && <circle cx={points[0][0] * CELL} cy={points[0][1] * CELL} r={points.length >= 3 ? 8 : 5} className="skstart" />}
      <path className="skink" d={ink.length > 1 ? `M${ink.map(on).join(" L")}` : ""} />
    </svg>
  );
}
