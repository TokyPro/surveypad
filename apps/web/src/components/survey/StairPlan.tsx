import type { ReactNode } from "react";
import { halfLanding, stairBox, stairLayout, type Point, type Room } from "@surveypad/engine";
import { CELL, Grid, VIEW_BOX, VIEW_H, VIEW_W, colourOf } from "./drawing";

/** The stairway seen from above: to scale once it is measured, otherwise as sketched. */
export default function StairPlan({ room }: { room: Room }) {
  const l = stairLayout(room), fill = colourOf(room), parts: ReactNode[] = [];
  if (l) {
    const b = stairBox(l), m = l.measured, w = l.width, h = w / 2;
    const k = m ? Math.min((VIEW_W - 120) / (b.x1 - b.x0 || 1), (VIEW_H - 60) / (b.y1 - b.y0 || 1)) : CELL;
    const ox = m ? (VIEW_W - (b.x1 - b.x0) * k) / 2 - b.x0 * k : 0, oy = m ? (VIEW_H - (b.y1 - b.y0) * k) / 2 - b.y0 * k : 0;
    const X = (v: number) => ox + v * k, Y = (v: number) => oy + v * k;
    const shape = (key: string, p: Point[]) => <polygon key={key} points={p.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ")} className="stfl" style={{ fill, fillOpacity: 0.2 }} />;
    const line = (key: string, p: Point, q: Point) => <line key={key} x1={X(p[0])} y1={Y(p[1])} x2={X(q[0])} y2={Y(q[1])} className="stline" />;
    const word = (key: string, x: number, y: number, text: string, cls = "stsmall") => <text key={key} x={x} y={y} textAnchor="middle" className={cls}>{text}</text>;
    l.flights.forEach((f, i) => {
      const side: Point = [-f.dir[1], f.dir[0]], end: Point = [f.from[0] + f.dir[0] * f.length, f.from[1] + f.dir[1] * f.length];
      const off = (q: Point, t: number): Point => [q[0] + side[0] * t * h, q[1] + side[1] * t * h];
      if (f.length > 0) parts.push(shape(`f${i}`, [off(f.from, 1), off(end, 1), off(end, -1), off(f.from, -1)]));
      let at = 0;
      f.treads.forEach((t, j) => {
        at += t;
        if (j === f.treads.length - 1 && i !== l.flights.length - 1) return;
        const q: Point = [f.from[0] + f.dir[0] * at, f.from[1] + f.dir[1] * at];
        parts.push(line(`t${i}-${j}`, off(q, 1), off(q, -1)));
      });
      const n = f.treads.length;
      if (!n && m) return;
      const label = n ? `${n} step${n > 1 ? "s" : ""}` : `Flight ${i + 1}`, away = h + (f.dir[0] ? 14 : label.length * 3.6 + 10) / k;
      const mid: Point = [(f.from[0] + end[0]) / 2, (f.from[1] + end[1]) / 2], cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      const from = (s: number) => Math.hypot(mid[0] + side[0] * away * s - cx, mid[1] + side[1] * away * s - cy), s = from(1) < from(-1) ? -1 : 1;
      parts.push(word(`l${i}`, X(mid[0] + side[0] * away * s), Y(mid[1] + side[1] * away * s) + 4, label, "wlen"));
    });
    l.turns.forEach((t, i) => {
      if (halfLanding(l, i - 1)) return;
      const next = halfLanding(l, i) ? l.turns[i + 1]! : t, c = t.centre, d = next.centre;
      const x0 = Math.min(c[0], d[0]) - h, x1 = Math.max(c[0], d[0]) + h, y0 = Math.min(c[1], d[1]) - h, y1 = Math.max(c[1], d[1]) + h;
      parts.push(shape(`q${i}`, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]));
      if (t.type === "winders" && t.steps > 1) {
        const pivot: Point = [c[0] + (t.after[0] - t.before[0]) * h, c[1] + (t.after[1] - t.before[1]) * h];
        for (let q = 1; q < t.steps; q++) {
          const a = (q * Math.PI) / 2 / t.steps, long = w / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
          parts.push(line(`w${i}-${q}`, pivot, [pivot[0] + (Math.cos(a) * t.before[0] - Math.sin(a) * t.after[0]) * long, pivot[1] + (Math.cos(a) * t.before[1] - Math.sin(a) * t.after[1]) * long]));
        }
        parts.push(word(`n${i}`, X(c[0] + (t.before[0] - t.after[0]) * h * 0.45), Y(c[1] + (t.before[1] - t.after[1]) * h * 0.45) + 4, `${t.steps} winders`));
      } else parts.push(word(`n${i}`, X((c[0] + d[0]) / 2), Y((c[1] + d[1]) / 2) + 4, "Landing"));
    });
    const first = l.flights[0]!, reach = Math.min(first.length * 0.5, m ? 1 : 2);
    parts.push(
      <line key="up" x1={X(first.from[0])} y1={Y(first.from[1])} x2={X(first.from[0] + first.dir[0] * reach)} y2={Y(first.from[1] + first.dir[1] * reach)} className="starrow" markerEnd="url(#stArrow)" />,
      word("upt", X(first.from[0]) - first.dir[0] * 14, Y(first.from[1]) - first.dir[1] * 14 + 4, "UP"),
    );
    if (m) parts.push(word("size", VIEW_W / 2, VIEW_H + 18, `${room.stairs.width!.toFixed(2)} m wide · ${room.stairs.steps} steps`));
  }
  return (
    <svg className="skgrid" viewBox={VIEW_BOX} role="img" aria-label={`Stair plan of ${room.name}`}>
      <defs><marker id="stArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="starrowhead" /></marker></defs>
      {!l?.measured && <Grid />}
      {parts}
    </svg>
  );
}
