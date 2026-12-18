import { useState } from "react";
import {
  STAIR_SIDES, flightSteps, gbp, nosingCost, reverseStairs, roomOutline, splitSteps, stairSizes, suggestWaste, wallArrow, wallName, type Room,
} from "@surveypad/engine";
import type { StepProps } from "./context";
import { NameBox, NumBox, Tick, aboveZero } from "./inputs";
import { RoomOutline, isClosed, isSketched } from "./drawing";
import { OpeningRows } from "./Openings";
import { byName, cheapNote, cheaperThan, cheapest, makerOf, nosingPrice, nosingUnit, ofBase } from "./products";
import { fitted } from "./SketchStep";
import StairPlan from "./StairPlan";

const small = { margin: 0, fontSize: 13 } as const, plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** A tape measure reads 1.2 m or 1200 mm: a wall of 100 m or more is a slip of the units. */
const wallLength = (v: number) => aboveZero(v) || (v > 200 ? "Enter metres, not millimetres." : "");

export function RoomSize({ room, onChange, others }: StepProps & { others: string[] }) {
  const closed = isClosed(room), sketched = isSketched(room), n = room.outline.length;
  const set = (patch: Partial<Room>) => onChange({ ...room, ...patch });
  const setWall = (i: number, v: number | null) => {
    const walls = room.outline.map((_, k) => (k === i ? v : room.walls[k] ?? null));
    const next = { ...room, walls, dimNote: room.dimNote && !/edited/.test(room.dimNote) ? `${room.dimNote} (Some lengths since edited.)` : room.dimNote };
    onChange({ ...next, ...fitted(next) });
  };
  return (
    <>
      <div className="form">
        <NameBox label="Room name" value={room.name} others={others} onChange={(name) => set({ name })} />
        {!sketched && <>
          <label className="field"><span>Width (m)</span><NumBox min={0.1} value={room.width} check={wallLength} onChange={(width) => set({ width })} /></label>
          <label className="field"><span>Length (m)</span><NumBox min={0.1} value={room.length} check={wallLength} onChange={(length) => set({ length })} /></label>
        </>}
      </div>
      {sketched && !closed && <div className="note warn">Finish the outline on the Sketch step, then measure each wall here.</div>}
      {room.dimNote && <div className="note warn" style={{ margin: 0 }}>{room.dimNote}</div>}
      {closed && (
        <div className="dims">
          <div id="dimDraw"><RoomOutline room={room} /></div>
          <div className="stack" style={{ gap: 8 }}>
            <p className="muted" style={small}>Measure each wall in metres. The arrows show which way round the sketch each wall goes.</p>
            <div className="form">
              {room.outline.map((_, i) => (
                <label key={i} className="field"><span>Wall {wallName(i, n)} {wallArrow(room.outline, i)}</span><NumBox placeholder="m" value={room.walls[i] ?? null} check={wallLength} onChange={(v) => setWall(i, v)} /></label>
              ))}
            </div>
          </div>
        </div>
      )}
      <div id="wallMsg"><WallMessage room={room} /></div>
      <div id="opRows"><OpeningRows room={room} onChange={onChange} /></div>
    </>
  );
}

function WallMessage({ room }: { room: Room }) {
  if (!isSketched(room)) {
    const w = room.width ?? 0, l = room.length ?? 0;
    return w > 0 && l > 0 ? <p className="muted" style={small}>Rectangle: {(w * l).toFixed(2)} m², perimeter {(2 * (w + l)).toFixed(1)} m.</p>
      : <p className="muted" style={small}>Enter the width and the length of the room.</p>;
  }
  const o = roomOutline(room);
  if (!o.ok) return <div className="note warn" style={{ margin: 0 }}>{o.reason}</div>;
  const skew = o.skewDeg > 0.5;
  return (
    <div className={`note ${skew ? "warn" : "ok"}`} style={{ margin: 0 }}>
      Area {o.area.toFixed(2)} m², perimeter {o.perimeter.toFixed(1)} m.
      {skew && ` These lengths don't fit the corners as sketched, so the walls are drawn at an angle, up to ${o.skewDeg.toFixed(0)}° off the sketch. Wall lengths alone don't fix the angles: if the room really is square, check the measurements.`}
    </div>
  );
}

/* --------------------------------------------------------------- stairways */

/** What has to be bought: the bare surface, the fitting allowances and the waste. */
export function stairCovering(room: Room) {
  const g = stairSizes(room);
  if (!g) return null;
  const allowance = room.wasteOnBare ? 0 : g.materialArea - g.area, waste = ((g.area + allowance) * room.wastePct) / 100;
  return { bare: g.area, allowance, waste, buy: g.area + allowance + waste, units: room.wasteOnBare ? suggestWaste(room)?.units : undefined };
}

export function StairSize({ room, onChange, others }: StepProps & { others: string[] }) {
  const s = room.stairs, set = (patch: Partial<Room["stairs"]>) => onChange({ ...room, stairs: { ...s, ...patch } });
  // Stairways surveyed before they were sketched have their sizes and no outline.
  if (!s.drawn && (s.outline.length > 0 || !stairSizes(room))) return <div className="note warn">Finish the stair outline on the Sketch step first.</div>;
  const count = flightSteps(s), last = count.length - 1, total = s.steps ?? 0;
  const split = (c: number[]) => { if (c.some((v) => v > 0)) onChange({ ...room, stairs: splitSteps(s, c) }); };
  const move = (a: number, b: number) => split(count.map((v, k) => (k === a ? v - 1 : k === b ? v + 1 : v)));
  const turn = (k: number, patch: Partial<(typeof s.turns)[number]>) => {
    const next = { ...s, turns: s.turns.map((t, i) => (i === k ? { ...t, ...patch } : t)) };
    onChange({ ...room, stairs: s.split ? splitSteps(next, s.split) : next });
  };
  return (
    <>
      <div className="form">
        <NameBox label="Name" value={room.name} others={others} onChange={(name) => onChange({ ...room, name })} />
        <label className="field"><span>Number of steps</span>
          <NumBox whole min={1} placeholder="Required" value={s.steps} check={(v) => (v < 1 || v > 500 ? "Enter 1 to 500 steps." : "")} onChange={(steps) => set({ steps, split: null })} />
          <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>Number of steps = number of nosings</span>
        </label>
        <label className="field"><span>Stair width (m)</span><NumBox placeholder="Wall to wall or handrail" value={s.width} check={wallLength} onChange={(width) => set({ width })} /></label>
        <label className="field"><span>Riser height (m)</span><NumBox step={0.005} placeholder="e.g. 0.18" value={s.riser} check={wallLength} onChange={(riser) => set({ riser })} /></label>
        <label className="field"><span>Tread width (m)</span><NumBox step={0.005} placeholder="e.g. 0.25" value={s.tread} check={wallLength} onChange={(tread) => set({ tread })} /></label>
      </div>
      <p className="muted" style={small}>Measure the walkable width, one riser, and one tread from front to back without any existing nosing. Treads and risers are normally all the same.</p>
      {total > 0 && count.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <b>Steps on each flight</b>
          <span className="muted" style={{ fontSize: 13 }}>{s.split ? "Set by hand." : "Shared out by the length of each flight on the sketch."} Add, remove or move a step if it doesn't match the stairs.</span>
          {count.map((c, k) => (
            <div key={k} className="row" style={{ gap: 8, alignItems: "center" }}>
              <b style={{ minWidth: 120 }}>Flight {k + 1}{k === 0 ? " (bottom)" : k === last ? " (top)" : ""}</b>
              <span style={{ minWidth: 70 }}>{c ? plural(c, "step") : k > 0 && k < last ? "landing" : "no steps"}</span>
              <button type="button" className="btn small" disabled={!c || total <= 1} onClick={() => split(count.map((v, i) => (i === k ? v - 1 : v)))}>Remove a step</button>
              <button type="button" className="btn small" disabled={total >= 500} onClick={() => split(count.map((v, i) => (i === k ? v + 1 : v)))}>Add a step</button>
              {k > 0 && c > 0 && <button type="button" className="btn small" onClick={() => move(k, k - 1)}>Move one to flight {k}</button>}
              {k < last && c > 0 && <button type="button" className="btn small" onClick={() => move(k, k + 1)}>Move one to flight {k + 2}</button>}
            </div>
          ))}
          {s.split && <div><button type="button" className="btn small" onClick={() => set({ split: null })}>Share out by the sketch again</button></div>}
        </div>
      )}
      {s.turns.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          {s.turns.map((t, k) => (
            <div key={k} className="row" style={{ gap: 10, alignItems: "flex-end" }}>
              <b style={{ minWidth: 80 }}>Turn {k + 1}</b>
              <label className="field" style={{ flex: "0 0 160px" }}><span>Type</span>
                <select value={t.type} onChange={(e) => turn(k, { type: e.target.value as typeof t.type })}><option value="landing">Landing</option><option value="winders">Winders</option></select>
              </label>
              {t.type === "winders"
                ? <label className="field" style={{ flex: "0 0 160px" }}><span>Winder steps</span><NumBox whole min={2} value={t.steps} check={(v) => (v < 2 || v > 50 ? "Enter 2 to 50 steps." : "")} onChange={(v) => v !== null && turn(k, { steps: v })} /></label>
                : <span className="muted" style={{ fontSize: 12 }}>Flat landing the width of the stairs</span>}
            </div>
          ))}
        </div>
      )}
      {s.drawn && <div className="row" style={{ gap: 8 }}><button type="button" className="btn small" onClick={() => onChange({ ...room, stairs: reverseStairs(s) })}>Reverse direction</button></div>}
      {s.drawn && <div id="stDraw"><StairPlan room={room} /></div>}
      <div id="stMsg"><StairMessage room={room} /></div>
    </>
  );
}

function StairMessage({ room }: { room: Room }) {
  const g = stairSizes(room), q = stairCovering(room), m = (v: number) => v.toFixed(2);
  if (!g || !q) return <p className="muted" style={small}>Enter the number of steps, width, riser and tread to work out the sizes and draw the stairs to scale.</p>;
  return (
    <div className="note ok" style={{ margin: 0 }}>
      {g.steps} steps{g.landings ? `, ${plural(g.landings, "landing")}` : ""}{g.winders ? `, ${plural(g.winders, "winder turn")}` : ""}.<br />
      Overall {m(g.length)} m long × {m(g.across)} m wide × {m(g.height)} m high.<br />
      Treads {m(g.treadArea)} m² · Risers {m(g.riserArea)} m²{g.landingArea ? ` · Landings ${m(g.landingArea)} m²` : ""} · Total {m(g.area)} m².<br />
      Floorcovering to buy about {q.buy.toFixed(1)} m² ({q.bare.toFixed(1)} m² surface{q.allowance ? ` + ${q.allowance.toFixed(1)} m² fitting allowances` : ""} + {q.waste.toFixed(1)} m² waste).
    </div>
  );
}

export function StairDetails({ room, onChange, ctx }: StepProps) {
  const s = room.stairs, n = s.steps ?? 0;
  const set = (patch: Partial<Room["stairs"]>) => {
    const next = { ...s, ...patch };
    onChange({ ...room, stairs: { ...next, thresholds: (next.thresholdTop ? 1 : 0) + (next.thresholdBottom ? 1 : 0), edgeAngleSides: next.edgeAngleSides ? (next.sides === "both" ? 2 : 1) : 0 } });
  };
  return (
    <>
      <div className="stack" style={{ gap: 12 }}>
        <Tick label={`New nosings${n ? ` (${n}, one per step)` : ""}`} checked={s.nosings} onChange={(nosings) => set({ nosings })} />
        {s.nosings && <Nosings room={room} ctx={ctx} set={set} />}
      </div>
      <div className="form"><label className="field" style={{ maxWidth: 420 }}><span>Stair sides</span>
        <select value={s.sides} onChange={(e) => set({ sides: e.target.value as typeof s.sides })}>{Object.entries(STAIR_SIDES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label></div>
      {s.sides !== "closed" && <p className="muted" style={small}>Open sides mean cutting and finishing around spindles or a balustrade. Note how many in the notes below.</p>}
      <Tick label={`Stair edge angles for the open end of each step${n ? ` (${n * (s.sides === "both" ? 2 : 1)}${s.sides === "both" ? ", both sides" : ""})` : ""}`} checked={s.edgeAngleSides > 0} onChange={(v) => set({ edgeAngleSides: v ? 1 : 0 })} />
      {s.edgeAngleSides > 0 && s.sides === "closed" && <p className="muted" style={small}>Sides are set to walls both sides. Check the stair has an open end.</p>}
      <Tick label="Bullnose or shaped bottom step" checked={s.bullnose} onChange={(bullnose) => set({ bullnose })} />
      <Tick label="Threshold strip at the bottom" checked={s.thresholdBottom} onChange={(thresholdBottom) => set({ thresholdBottom })} />
      <Tick label="Threshold strip at the top" checked={s.thresholdTop} onChange={(thresholdTop) => set({ thresholdTop })} />
      <label className="field full"><span>Notes</span>
        <textarea rows={2} maxLength={4000} placeholder="Handrails, stringers, damaged treads, anything else about these stairs" value={room.notes} onChange={(e) => onChange({ ...room, notes: e.target.value })} />
      </label>
    </>
  );
}

function Nosings({ room, ctx, set }: { room: Room; ctx: StepProps["ctx"]; set: (p: Partial<Room["stairs"]>) => void }) {
  const [chosen, setMaker] = useState(""), s = room.stairs;
  const all = cheapest(ofBase(ctx.products, ctx.items, "nosing"), true), makers = [...new Set(all.map(makerOf))].sort(byName), maker = makers.includes(chosen) ? chosen : "";
  const mine = all.find((p) => s.nosingId && p.ids.includes(s.nosingId)), offers = all.filter((p) => !maker || makerOf(p) === maker || p === mine), cheaper = cheaperThan(all, ctx.products, s.nosingId);
  const choose = (id: string) => {
    const p = ctx.products.find((x) => x.id === id);
    if (!p) return set({ nosingId: null });
    const { unit, length } = nosingUnit(p);
    set({ nosingId: p.id, nosingName: p.name.slice(0, 200), nosingRate: p.cost, nosingUnit: unit, nosingLength: length });
  };
  return (
    <>
      <div className="form">
        {makers.length > 1 && <label className="field"><span>Manufacturer</span><select value={maker} onChange={(e) => setMaker(e.target.value)}><option value="">All manufacturers</option>{makers.map((m) => <option key={m}>{m}</option>)}</select></label>}
        <label className="field wide"><span>Nosing</span>
          <select value={mine?.id ?? ""} onChange={(e) => choose(e.target.value)}>
            <option value="">Custom nosing</option>
            {offers.map((p) => <option key={p.id} value={p.id}>{p.name} · {gbp(p.cost)} {nosingPrice(p)}{p.supplier ? ` · ${p.supplier}` : ""}{maker ? "" : ` · ${makerOf(p)}`}{cheapNote(p)}</option>)}
          </select>
          {cheaper && <small className="muted">{cheaper.supplier || "Another supplier"} has this nosing for {gbp(cheaper.cost)}. <button type="button" className="linkbtn" onClick={() => choose(cheaper.id)}>Use {gbp(cheaper.cost)}</button></small>}
          {!all.length && <small className="muted">No nosings in the product price list yet: add rows with Finish = Nosing on the Rates tab.</small>}
        </label>
        {!mine && <>
          <label className="field wide"><span>Nosing product name</span><input maxLength={200} placeholder="Required, e.g. Gradus aluminium stair nosing" value={s.nosingName} onChange={(e) => set({ nosingName: e.target.value, nosingId: null })} /></label>
          <label className="field"><span>Cost (£)</span><NumBox placeholder="Required" value={s.nosingRate} onChange={(nosingRate) => set({ nosingRate, nosingId: null })} /></label>
          <label className="field"><span>Priced</span>
            <select value={s.nosingUnit} onChange={(e) => set({ nosingUnit: e.target.value as typeof s.nosingUnit, nosingId: null })}><option value="each">Per nosing</option><option value="m">Per metre, cut to length</option><option value="len">Per length supplied</option></select>
          </label>
          {s.nosingUnit === "len" && <label className="field"><span>Length supplied (m)</span><NumBox placeholder="e.g. 3.22" value={s.nosingLength} onChange={(nosingLength) => set({ nosingLength, nosingId: null })} /></label>}
        </>}
      </div>
      <NosingCost room={room} />
      <p className="muted" style={small}>Public and commercial stairs need nosings that contrast with the treads. Check the spec.</p>
    </>
  );
}
function NosingCost({ room }: { room: Room }) {
  const s = room.stairs, q = nosingCost(s), n = s.steps ?? 0, w = s.width ?? 0, len = s.nosingLength ?? 0;
  if (!q) return null;
  return (
    <p className="muted" style={small}>
      {s.nosingUnit === "len"
        ? q.perLength > 0 ? `${plural(n, "nosing")} of ${w.toFixed(2)} m: ${q.perLength} from each ${len.toFixed(2)} m length, so ${plural(q.lengths, "length")} at ${gbp(q.rate)}: ${gbp(q.total)}.`
          : w > 0 && len > 0 ? `The stair is wider than one ${len.toFixed(2)} m length. Choose a longer nosing.` : "Enter the stair width and the length supplied to work out how many lengths to buy."
        : `${plural(n, "nosing")} at ${gbp(q.each)} each${s.nosingUnit === "m" ? ` (${gbp(q.rate)} per m × ${w.toFixed(2)} m stair width)` : ""}: ${gbp(q.total)}.`}
    </p>
  );
}
