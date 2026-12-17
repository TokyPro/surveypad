import type { Room } from "./schema.js";

export type Point = [number, number];
export type Outline =
  | { ok: true; points: Point[]; area: number; perimeter: number; width: number; length: number; skewDeg: number }
  | { ok: false; reason: string };

const polygonArea = (p: Point[]) =>
  Math.abs(p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;

/**
 * Turns a sketch (directions) and tape measurements (lengths) into a closed room. When the lengths do not close at the
 * sketched angles, walls are turned by the smallest amounts that make them meet (least squares); beyond 30 degrees the
 * measurements are refused rather than silently bent.
 */
export function solveOutline(sketch: Point[], walls: (number | null)[]): Outline {
  const n = sketch.length;
  if (n < 3) return { ok: false, reason: "Draw at least three walls." };
  const len = sketch.map((_, i) => walls[i] ?? 0);
  const done = len.filter((v) => v > 0).length;
  if (done < n) return { ok: false, reason: `Enter every wall length (${done} of ${n} done).` };

  const start = sketch.map((p, i) => { const q = sketch[(i + 1) % n]!; return Math.atan2(q[1] - p[1], q[0] - p[0]); });
  const angle = [...start];
  const gap = (): Point => angle.reduce<Point>((t, a, i) => [t[0] + len[i]! * Math.cos(a), t[1] + len[i]! * Math.sin(a)], [0, 0]);
  let g = gap();
  let skewDeg = 0;
  if (Math.max(Math.abs(g[0]), Math.abs(g[1])) > 0.1) {
    for (let k = 0; k < 60 && Math.hypot(...g) > 1e-7; k++) {
      const J = angle.map((a, i): Point => [-len[i]! * Math.sin(a), len[i]! * Math.cos(a)]);
      const A = J.reduce((t, j) => t + j[0] * j[0], 0), B = J.reduce((t, j) => t + j[0] * j[1], 0), C = J.reduce((t, j) => t + j[1] * j[1], 0);
      const det = A * C - B * B;
      if (Math.abs(det) < 1e-9) break;
      const lx = (B * g[1] - C * g[0]) / det, ly = (B * g[0] - A * g[1]) / det;
      const step = J.map((j) => j[0] * lx + j[1] * ly);
      const biggest = Math.max(...step.map(Math.abs));
      const damp = biggest > 0.25 ? 0.25 / biggest : 1;
      step.forEach((s, i) => { angle[i]! += s * damp; });
      g = gap();
    }
    skewDeg = (Math.max(...angle.map((a, i) => Math.abs(a - start[i]!))) * 180) / Math.PI;
    if (Math.hypot(...g) > 1e-4 || skewDeg > 30)
      return { ok: false, reason: "These wall lengths can't make the shape that was sketched. Check the measurements or redraw the outline." };
  }
  let x = 0, y = 0;
  const raw = angle.map((a, i): Point => { const p: Point = [x, y]; x += len[i]! * Math.cos(a); y += len[i]! * Math.sin(a); return p; });
  const mx = Math.min(...raw.map((p) => p[0])), my = Math.min(...raw.map((p) => p[1]));
  const points = raw.map((p): Point => [p[0] - mx, p[1] - my]);
  return {
    ok: true, points, area: polygonArea(points), perimeter: len.reduce((a, b) => a + b, 0),
    width: Math.max(...points.map((p) => p[0])), length: Math.max(...points.map((p) => p[1])), skewDeg,
  };
}

export const rectangle = (w: number, l: number): Point[] => [[0, 0], [w, 0], [w, l], [0, l]];

export function roomOutline(r: Room): Outline {
  if (r.outline.length) return solveOutline(r.outline, r.walls);
  const w = r.width ?? 0, l = r.length ?? 0;
  if (!(w > 0 && l > 0)) return { ok: false, reason: "Enter the width and length." };
  return { ok: true, points: rectangle(w, l), area: w * l, perimeter: 2 * (w + l), width: w, length: l, skewDeg: 0 };
}

export interface StairSizes {
  steps: number; width: number; area: number; stepMetres: number; landingArea: number;
  /** Area plus fitting allowances: 5 cm a step for the nosing wrap and 10 cm on the width. */
  materialArea: number;
}
export function stairSizes(r: Room): StairSizes | null {
  const s = r.stairs, n = s.steps ?? 0, w = s.width ?? 0, riser = s.riser ?? 0, tread = s.tread ?? 0;
  if (!(n > 0 && w > 0 && riser > 0 && tread > 0)) return null;
  const going = n * tread;
  return {
    steps: n, width: w, stepMetres: n * w, landingArea: s.landings * w * w,
    area: going * w + n * riser * w + s.landings * w * w,
    materialArea: (going + n * riser + n * 0.05) * (w + 0.1) + s.landings * (w + 0.1) * (w + 0.1),
  };
}

export function roomSize(r: Room): { area: number; perimeter: number } {
  if (r.kind === "stairs") return { area: stairSizes(r)?.area ?? 0, perimeter: 0 };
  const o = roomOutline(r);
  return o.ok ? { area: o.area, perimeter: o.perimeter } : { area: 0, perimeter: 0 };
}
