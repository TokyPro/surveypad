import { useRef, useState, type ReactNode } from "react";
import {
  addClick, addStroke, closeOutline, closeStairs, cornerName, estimateOpenings, openingSchema, reverseStairs, roomOutline, setStairOutline, snapNext, wallName,
  type Opening, type Point, type Room,
} from "@surveypad/engine";
import { RoomOutline, SketchPad, isClosed, isSketched, useOpeningDrag } from "./drawing";
import OutlineEditor from "./OutlineEditor";
import StairPlan from "./StairPlan";

interface Props { room: Room; onChange: (r: Room) => void; doorDefaults?: Partial<Opening> }
const SIZES = { width: null, length: null } as const;

function StartAgain({ what, onClear }: { what: string; onClear: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking
    ? <>
        <span className="err" style={{ fontSize: 13 }}>{what}</span>
        <button type="button" className="btn small danger" onClick={() => { setAsking(false); onClear(); }}>Yes, start again</button>
        <button type="button" className="btn small" onClick={() => setAsking(false)}>Keep it</button>
      </>
    : <button type="button" className="btn small" onClick={() => setAsking(true)}>Start again</button>;
}

/** Places doorways and stairs on the walls, and keeps the distances worked out from the sketch in step. */
export function usePlacing({ room, onChange, doorDefaults }: Props) {
  const [message, setMessage] = useState("");
  const drag = useOpeningDrag(room, (o) => {
    const at = { wall: o.wall, t: o.t, from: o.t <= 0.5 ? "start" as const : "end" as const, dist: null, est: false };
    const openings = o.id
      ? room.openings.map((x) => (x.id === o.id ? { ...x, ...at } : x))
      : [...room.openings, openingSchema.parse({
          id: crypto.randomUUID(), kind: o.kind, width: o.kind === "stairs" ? 1 : 0.9, threshold: o.kind === "door", ...(o.kind === "door" ? doorDefaults : {}), ...at,
        })];
    onChange({ ...room, openings: estimateOpenings({ ...room, openings }) });
  }, (m) => setMessage(m === "placed" ? `Added to wall ${wallName(0, room.outline.length)}. Drag it to the right wall, or change it below.` : m));
  return { ...drag, message };
}

export function RoomSketch({ room, onChange, doorDefaults, drawing }: Props & { /** Reads the room off a drawing instead. */ drawing?: ReactNode }) {
  const [editing, setEditing] = useState(false), [error, setError] = useState(""), history = useRef<Point[][]>([]);
  const placing = usePlacing({ room, onChange, doorDefaults });
  const sketched = isSketched(room), closed = isClosed(room), n = room.outline.length, size = roomOutline(room);

  const close = (points: Point[]) => {
    const outline = closeOutline(points);
    if (!outline) return setError("A room needs at least 3 walls. Keep drawing round the room.");
    setError("");
    history.current = [];
    onChange({ ...room, ...SIZES, outline, outlineOpen: false, walls: outline.map(() => null), openings: [] });
  };
  const draw = (points: Point[]) => {
    setError("");
    history.current.push(room.outline);
    onChange({ ...room, outline: points, outlineOpen: true, walls: [], openings: [] });
  };
  if (closed && editing) return <OutlineEditor room={room} onChange={(r) => onChange({ ...r, openings: estimateOpenings(r), ...fitted(r) })} onDone={() => setEditing(false)} />;
  return (
    <>
      <p className="muted" style={{ margin: 0, fontSize: 14, maxWidth: "62ch" }}>
        {!sketched
          ? `This room was entered as a ${room.width ?? 0} × ${room.length ?? 0} m rectangle. Draw its outline to replace that, or move on to keep it.`
          : closed
            ? `Outline finished: ${n} walls, corners labelled A to ${cornerName(n - 1)}. Drag doorways and stairs onto the walls where they enter the room, or press Adjust outline to move a wall or a corner, or to add or remove corners. Their widths and positions are entered on step 2.${size.ok ? " The outline is drawn to scale from the wall lengths." : " Enter the wall lengths on the next step and the outline redraws to scale."}`
            : n
              ? "Keep drawing from the end of the line, round the room and back to where you started. It finishes itself when the line meets the start, or press Finish outline."
              : "Draw the room's outline with your finger or mouse, going round the walls and back to where you started. With a mouse you can also click each corner in turn. SurveyPad straightens the lines. A line that is nearly square snaps square; draw a clearly angled line for an angled wall. It doesn't need to be to scale: you measure each wall next."}
      </p>
      {sketched && !closed && !n && drawing}
      {closed
        ? <RoomOutline room={room} svgRef={placing.svg} onStart={placing.start} />
        : <SketchPad name={room.name} points={room.outline} preview={(to) => snapNext(room.outline, to, false)}
            onStroke={(path) => { const { points, closes } = addStroke(room.outline, path, false); if (closes) close(points); else draw(points); }}
            onTap={(at) => { const { points, closes } = addClick(room.outline, at, false); if (closes) close(room.outline); else if (points) draw(points); }} />}
      {placing.ghost}
      {closed && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row oppal" style={{ gap: 8 }}>
            <span className="muted" style={{ fontSize: 13 }}>Drag onto a wall:</span>
            <button type="button" className="btn small opchip door" onPointerDown={(e) => placing.start(e, "door")}>+ Doorway</button>
            <button type="button" className="btn small opchip stairs" onPointerDown={(e) => placing.start(e, "stairs")}>+ Stairs</button>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>{placing.message}</div>
          {room.openings.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{room.openings.length} placed. Enter each one's width and distance from the corner on step 2.</p>}
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        {sketched && !closed && n > 0 && <button type="button" className="btn small" onClick={() => { setError(""); onChange({ ...room, outline: history.current.pop() ?? [] }); }}>Undo last line</button>}
        {sketched && !closed && n >= 3 && <button type="button" className="btn small" onClick={() => close(room.outline)}>Finish outline</button>}
        {!closed && (
          <button type="button" className="btn small" onClick={() => {
            const { width: w, length: l } = room, known = !sketched && !!w && !!l;
            history.current = [];
            onChange({ ...room, outlineOpen: false, outline: [[2, 2], [14, 2], [14, 10], [2, 10]], openings: [], walls: known ? [w, l, w, l] : [null, null, null, null], ...(known ? {} : SIZES) });
          }}>Simple rectangle</button>
        )}
        {closed && <button type="button" className="btn small" onClick={() => setEditing(true)}>Adjust outline</button>}
        {sketched && (n > 0 || closed) && <StartAgain what="Clear the outline and its wall lengths?" onClear={() => { history.current = []; setError(""); onChange({ ...room, ...SIZES, outline: [], outlineOpen: true, walls: [], openings: [] }); }} />}
      </div>
      {error && <div className="err">{error}</div>}
    </>
  );
}

/** Width and length of the box round a measured outline: what the plan and the lists show. */
export function fitted(r: Room): Pick<Room, "width" | "length"> {
  const o = roomOutline(r), two = (v: number) => Math.round(v * 100) / 100;
  return o.ok ? { width: two(o.width), length: two(o.length) } : { width: r.width, length: r.length };
}

export function StairSketch({ room, onChange }: Props) {
  const s = room.stairs, n = s.outline.length, flights = Math.max(0, s.route.length - 1), turns = Math.max(0, flights - 1);
  const [editing, setEditing] = useState(false), [error, setError] = useState(""), history = useRef<Point[][]>([]);
  const set = (stairs: Room["stairs"]) => { setError(""); onChange({ ...room, stairs }); };
  const close = (points: Point[]) => {
    const { outline, route } = closeStairs(points);
    if (!route) {
      onChange({ ...room, stairs: { ...s, outline: points } });
      return setError("SurveyPad can't read that as a stairway. Draw it as a straight, L-shaped or U-shaped band the same width all the way, or press Start again.");
    }
    history.current = [];
    set(setStairOutline(s, outline, route));
  };
  const draw = (points: Point[]) => { history.current.push(s.outline); set({ ...s, outline: points, drawn: false }); };
  if (s.drawn && editing) return <OutlineEditor room={room} onChange={onChange} onDone={() => setEditing(false)} />;
  return (
    <>
      <p className="muted" style={{ margin: 0, fontSize: 14, maxWidth: "62ch" }}>
        {s.drawn
          ? `Outline finished: ${flights} flight${flights > 1 ? "s" : ""}${turns ? ` and ${turns} turn${turns > 1 ? "s" : ""}` : ""}. UP marks the bottom step: press Reverse direction if the stairs go up the other way. Press Adjust outline to move a wall or a corner, or to add or remove corners. Enter the steps, width, riser and tread on the next step and the plan redraws to scale.`
          : n
            ? "Keep drawing round the stairway and back to where you started. It finishes itself when the line meets the start, or press Finish outline."
            : "Draw round the outline of the stairway with your finger or mouse, starting at the bottom step and going back to where you started. Include any landings. Straight, L-shaped and U-shaped stairs work. It snaps square to the grid and doesn't need to be to scale."}
      </p>
      {s.drawn ? <StairPlan room={room} />
        : <SketchPad name={room.name} points={s.outline} preview={(to) => snapNext(s.outline, to, true)}
            onStroke={(path) => { const { points, closes } = addStroke(s.outline, path, true); if (closes) close(points); else draw(points); }}
            onTap={(at) => { const { points, closes } = addClick(s.outline, at, true); if (closes) close(s.outline); else if (points) draw(points); }} />}
      <div className="row" style={{ gap: 8 }}>
        {s.drawn && <button type="button" className="btn small" onClick={() => setEditing(true)}>Adjust outline</button>}
        {!s.drawn && n > 0 && <button type="button" className="btn small" onClick={() => set({ ...s, outline: history.current.pop() ?? [] })}>Undo last line</button>}
        {!s.drawn && n >= 4 && <button type="button" className="btn small primary" onClick={() => close(s.outline)}>Finish outline</button>}
        {!s.drawn && <button type="button" className="btn small" onClick={() => { history.current = []; set(setStairOutline(s, [[2, 5], [14, 5], [14, 7], [2, 7]], { points: [[2, 6], [14, 6]], width: 2 })); }}>Straight flight</button>}
        {s.drawn && <button type="button" className="btn small" onClick={() => set(reverseStairs(s))}>Reverse direction</button>}
        {n > 0 && <StartAgain what="Clear the outline and its measurements?" onClear={() => { history.current = []; set({ ...s, outline: [], route: [], bandWidth: 0, turns: [], split: null, drawn: false }); }} />}
      </div>
      {error && <div className="err">{error}</div>}
    </>
  );
}
