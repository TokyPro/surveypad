import type { Point } from "./geometry.js";
import type { Room } from "./schema.js";
import { inLine, samePoint, tidyLine, tidyOutline } from "./sketch.js";

/*
 * A stairway is drawn as a band of even width going round square corners. Its walking line gives the flights, and each
 * corner is a landing or a set of winders. Sizes come from the number of steps, the width, one riser and one tread.
 */

export const STAIR_SIDES = { closed: "Walls both sides", one: "One open side (spindles or balustrade)", both: "Open both sides" } as const;

const direction = (a: Point, b: Point): Point => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
const span = (a: Point, b: Point) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);

/** The walking line of a band of even width: its ends are the two shortest sides with square corners at both ends. */
export function stairRoute(p: Point[]): { points: Point[]; width: number } | null {
  const n = p.length;
  if (n < 4 || n % 2) return null;
  const turn = Math.sign(p.reduce((t, a, i) => { const b = p[(i + 1) % n]!; return t + a[0] * b[1] - b[0] * a[1]; }, 0));
  if (!turn) return null;
  const outward = p.map((q, i) => {
    const a = p[(i - 1 + n) % n]!, b = p[(i + 1) % n]!;
    return Math.sign((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) === turn;
  });
  const len = (i: number) => span(p[i]!, p[(i + 1) % n]!);
  const ends = p.map((_, i) => i).filter((i) => outward[i] && outward[(i + 1) % n]).sort((x, y) => len(x) - len(y));
  if (ends.length < 2) return null;
  const a = ends[0]!, b = ends.find((i) => i !== a && (i - a + n) % n !== 1 && (a - i + n) % n !== 1);
  if (b === undefined) return null;
  const left: Point[] = [], right: Point[] = [];
  for (let i = (a + 2) % n; i !== b; i = (i + 1) % n) left.push(p[i]!);
  for (let i = (a - 1 + n) % n; i !== (b + 1) % n; i = (i - 1 + n) % n) right.push(p[i]!);
  if (left.length !== right.length) return null;
  const middle = (q: Point, s: Point): Point => [(q[0] + s[0]) / 2, (q[1] + s[1]) / 2];
  const points = [middle(p[a]!, p[(a + 1) % n]!), ...left.map((q, i) => middle(q, right[i]!)), middle(p[b]!, p[(b + 1) % n]!)];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]![0] - points[i - 1]![0], dy = points[i]![1] - points[i - 1]![1];
    if (!!dx === !!dy) return null;
    if (i > 1) {
      const e = direction(points[i - 2]!, points[i - 1]!), f = direction(points[i - 1]!, points[i]!);
      if (e[0] === -f[0] && e[1] === -f[1]) return null;
    }
  }
  // The end nearest where the surveyor started drawing is the bottom.
  const from = (q: Point) => Math.hypot(q[0] - p[0]![0], q[1] - p[0]![1]);
  if (from(points[points.length - 1]!) < from(points[0]!)) points.reverse();
  return { points, width: len(a) };
}

export interface StairOutline { outline: Point[]; route: ReturnType<typeof stairRoute> }
/** A drawn stair outline tidied and closed square, with its walking line (null when it isn't a stair band). */
export function closeStairs(points: Point[]): StairOutline {
  const p = tidyLine(points);
  while (p.length > 1 && samePoint(p[p.length - 1]!, p[0]!)) p.pop();
  const f = p[0], l = p[p.length - 1], before = p[p.length - 2];
  if (f && l && l[0] !== f[0] && l[1] !== f[1]) {
    if (before && before[1] === l[1]) l[0] = f[0];
    else if (before && before[0] === l[0]) l[1] = f[1];
    else p.push([f[0], l[1]]);
  }
  const outline = tidyOutline(p);
  return { outline, route: outline.length >= 4 ? stairRoute(outline) : null };
}

/**
 * A stairway traced on a drawing, in its pixels, as an outline on the grid: turned so its longest side lies flat, 10 squares
 * long and squared up. When that isn't a stair band, the rectangle round it: a straight flight.
 */
export function stairsFromTrace(q: Point[]): StairOutline & { length: number; width: number } {
  let at = 0, longest = 0;
  q.forEach((p, i) => { const b = q[(i + 1) % q.length]!, d = Math.hypot(b[0] - p[0], b[1] - p[1]); if (d > longest) { longest = d; at = i; } });
  const a = q[at]!, b = q[(at + 1) % q.length]!, turn = -Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(turn), s = Math.sin(turn);
  const r = q.map((p): Point => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]);
  const x0 = Math.min(...r.map((p) => p[0])), y0 = Math.min(...r.map((p) => p[1]));
  const w = Math.max(...r.map((p) => p[0])) - x0, h = Math.max(...r.map((p) => p[1])) - y0, k = 10 / Math.max(w, h, 1e-9);
  const grid = r.map((p): Point => [1 + Math.round((p[0] - x0) * k), 1 + Math.round((p[1] - y0) * k)]);
  for (let i = 1; i < grid.length; i++) {
    const p = grid[i - 1]!, next = grid[i]!;
    if (Math.abs(next[0] - p[0]) >= Math.abs(next[1] - p[1])) next[1] = p[1]; else next[0] = p[0];
  }
  const size = { length: Math.max(w, h), width: Math.min(w, h) }, read = closeStairs(grid);
  if (read.route) return { ...read, ...size };
  const right = 1 + Math.round(w * k), foot = 1 + Math.max(1, Math.round(h * k));
  return { ...closeStairs([[1, 1], [right, 1], [right, foot], [1, foot]]), ...size };
}

type Stairs = Room["stairs"];
/** Puts an outline and its walking line on the stairs. `keep`: turns stay as they were when the flights are the same. */
export function setStairOutline(s: Stairs, outline: Point[], route: { points: Point[]; width: number }, keep = false): Stairs {
  const old = keep && s.route.length === route.points.length ? s.turns : [];
  return {
    ...s, outline, route: route.points, bandWidth: route.width, drawn: true, split: null,
    turns: Array.from({ length: Math.max(0, route.points.length - 2) }, (_, k) => old[k] ?? { type: "landing" as const, steps: 3 }),
  };
}

/** An outline changed by hand. Null when it no longer reads as a stairway. The bottom step stays at the same end. */
export function reshapeStairs(s: Stairs, outline: Point[]): Stairs | null {
  const route = outline.length >= 4 ? stairRoute(outline) : null, old = s.route[0];
  if (!route) return null;
  const from = (p: Point) => (old ? Math.hypot(p[0] - old[0], p[1] - old[1]) : 0);
  if (from(route.points[route.points.length - 1]!) < from(route.points[0]!)) route.points.reverse();
  return setStairOutline(s, outline, route, true);
}

/** Straightens the step of the outline at a corner, so it stays square. A string says why it can't be done. */
export function removeStairCorner(s: Stairs, i: number): Stairs | string {
  const p0 = s.outline, n = p0.length;
  if (n <= 4) return "A stairway needs at least 4 corners.";
  const a = (i - 1 + n) % n, b = (i + 1) % n;
  const u = span(p0[i]!, p0[a]!) <= span(p0[i]!, p0[b]!) ? a : i, v = (u + 1) % n, before = (u - 1 + n) % n, after = (v + 1) % n;
  const ax = p0[u]![0] === p0[v]![0] ? 1 : 0, p = p0.map((q): Point => [q[0], q[1]]);
  if (i === u) p[after]![ax] = p[u]![ax]; else p[before]![ax] = p[v]![ax];
  return reshapeStairs(s, tidyOutline(p.filter((_, k) => k !== u && k !== v)))
    ?? "Removing that corner would no longer read as a stairway, so nothing has changed.";
}

export const reverseStairs = (s: Stairs): Stairs =>
  ({ ...s, route: [...s.route].reverse(), turns: [...s.turns].reverse(), split: s.split && [...s.split].reverse() });

export const winderSteps = (s: Stairs) => s.turns.reduce((t, x) => t + (x.type === "winders" ? x.steps : 0), 0);

/**
 * Steps on each flight: the total less any winders, shared out by the sketched length of each flight. A short flight
 * between two turns (under 3 steps) joins the landings into one half landing, as on a dog-leg stair.
 */
export function flightSteps(s: Stairs): number[] {
  const p = s.route, flights = Math.max(0, p.length - 1), band = s.bandWidth || 1.4;
  if (!flights) return [];
  if (s.split?.length === flights) return [...s.split];
  const steps = Math.max(0, (s.steps ?? 0) - winderSteps(s));
  let weight = Array.from({ length: flights }, (_, k) => Math.max(0, span(p[k]!, p[k + 1]!) - (k > 0 ? band / 2 : 0) - (k < flights - 1 ? band / 2 : 0)));
  if (!weight.some((w) => w > 0)) weight = weight.map(() => 1);
  for (;;) {
    const all = weight.reduce((a, b) => a + b, 0), count = weight.map((w) => Math.floor((steps * w) / all));
    let left = steps - count.reduce((a, b) => a + b, 0);
    weight.map((w, k): [number, number] => [(steps * w) / all - count[k]!, k]).sort((a, b) => b[0] - a[0])
      .forEach(([, k]) => { if (left > 0) { count[k]!++; left--; } });
    const short = count.findIndex((v, i) => i > 0 && i < flights - 1 && v > 0 && v < 3);
    if (short < 0) return count;
    weight[short] = 0;
    if (!weight.some((w) => w > 0)) return count;
  }
}

/** Steps on the flights set by hand, with the total they make. */
export const splitSteps = (s: Stairs, split: number[]): Stairs => ({ ...s, split, steps: split.reduce((a, b) => a + b, 0) + winderSteps(s) });

export interface StairLayout {
  /** In metres once measured, otherwise in squares of the sketch. */
  measured: boolean;
  width: number;
  flights: { from: Point; dir: Point; length: number; treads: number[] }[];
  turns: { centre: Point; before: Point; after: Point; type: "landing" | "winders"; steps: number }[];
}
export function stairLayout(r: Pick<Room, "stairs">): StairLayout | null {
  const s = r.stairs, p = s.route;
  if (p.length < 2) return null;
  const w = s.width ?? 0, tread = s.tread ?? 0, count = flightSteps(s), measured = w > 0 && tread > 0 && (s.steps ?? 0) > 0;
  const width = measured ? w : s.bandWidth || 1.4, flights: StairLayout["flights"] = [], turns: StairLayout["turns"] = [];
  let at: Point = measured ? [0, 0] : [p[0]![0], p[0]![1]];
  for (let k = 0; k < p.length - 1; k++) {
    const dir = direction(p[k]!, p[k + 1]!), n = count[k] ?? 0;
    const length = measured ? n * tread : Math.max(n ? 0.5 : 0, span(p[k]!, p[k + 1]!) - (k > 0 ? width / 2 : 0) - (k < p.length - 2 ? width / 2 : 0));
    flights.push({ from: at, dir, length, treads: n > 0 ? Array<number>(n).fill(measured ? tread : length / n) : [] });
    at = [at[0] + dir[0] * length, at[1] + dir[1] * length];
    if (k < p.length - 2) {
      const after = direction(p[k + 1]!, p[k + 2]!), centre: Point = [at[0] + (dir[0] * width) / 2, at[1] + (dir[1] * width) / 2], t = s.turns[k];
      turns.push({ centre, before: dir, after, type: t?.type ?? "landing", steps: t?.steps ?? 0 });
      at = [centre[0] + (after[0] * width) / 2, centre[1] + (after[1] * width) / 2];
    }
  }
  return { measured, width, flights, turns };
}

export function stairBox(l: StairLayout): { x0: number; y0: number; x1: number; y1: number } {
  const xs: number[] = [], ys: number[] = [], h = l.width / 2;
  for (const f of l.flights) for (const q of [f.from, [f.from[0] + f.dir[0] * f.length, f.from[1] + f.dir[1] * f.length] as Point])
    for (const m of [1, -1]) { xs.push(q[0] - f.dir[1] * m * h); ys.push(q[1] + f.dir[0] * m * h); }
  for (const t of l.turns) { xs.push(t.centre[0] - h, t.centre[0] + h); ys.push(t.centre[1] - h, t.centre[1] + h); }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Turns `i` and `i + 1` are landings with no steps between them: together they are one half landing. */
export const halfLanding = (l: StairLayout, i: number) =>
  i >= 0 && i < l.turns.length - 1 && !l.flights[i + 1]!.treads.length && l.turns[i]!.type !== "winders" && l.turns[i + 1]!.type !== "winders";

export interface StairSizes {
  steps: number; width: number; area: number; stepMetres: number; landingArea: number;
  /** Area plus fitting allowances: 5 cm a step for the nosing wrap and 10 cm on the width. */
  materialArea: number;
  /** Landings as people count them (a half landing once), and the turns made of winders. */
  landings: number; winders: number;
  /** Square turns of either kind: each takes a piece of covering as wide as the stairs. */
  squares: number;
  treadArea: number; riserArea: number;
  /** Sides of the landings that no flight meets, in metres. */
  landingEdge: number;
  length: number; across: number; height: number;
}
export function stairSizes(r: Pick<Room, "stairs">): StairSizes | null {
  const s = r.stairs, n = s.steps ?? 0, w = s.width ?? 0, riser = s.riser ?? 0, tread = s.tread ?? 0;
  if (!(n > 0 && w > 0 && riser > 0 && tread > 0)) return null;
  const l = s.drawn ? stairLayout(r) : null, box = l && stairBox(l);
  const going = l ? l.flights.reduce((t, f) => t + f.length, 0) : n * tread;
  const landings = l ? l.turns.filter((t) => t.type !== "winders").length : s.landings, winders = l ? l.turns.length - landings : 0;
  const halves = l ? l.turns.filter((_, i) => halfLanding(l, i)).length : 0, squares = landings + winders;
  const sides = box ? [box.x1 - box.x0, box.y1 - box.y0] : [going + squares * w, w];
  return {
    steps: n, width: w, stepMetres: n * w, landingArea: landings * w * w, squares, landings: landings - halves, winders,
    area: going * w + n * riser * w + squares * w * w,
    materialArea: (going + n * riser + n * 0.05) * (w + 0.1) + squares * (w + 0.1) * (w + 0.1),
    treadArea: going * w + winders * w * w, riserArea: n * riser * w, landingEdge: landings * 2 * w,
    length: Math.max(...sides), across: Math.min(...sides), height: n * riser,
  };
}

/** What the nosings come to. Null until their cost is known. */
export function nosingCost(s: Stairs): { rate: number; each: number; total: number; perLength: number; lengths: number } | null {
  const rate = s.nosingRate ?? 0, width = s.width ?? 0, n = s.steps ?? 0, pennies = (v: number) => Math.round(v * 100) / 100;
  if (!(rate > 0)) return null;
  if (s.nosingUnit === "len") {
    const perLength = width > 0 ? Math.floor((s.nosingLength ?? 0) / width + 1e-6) : 0;
    const lengths = perLength > 0 ? Math.ceil(n / perLength) : 0, total = pennies(lengths * rate);
    return { rate, perLength, lengths, total, each: n ? total / n : 0 };
  }
  const each = s.nosingUnit === "m" ? pennies(rate * width) : rate;
  return { rate, each, total: pennies(each * n), perLength: 0, lengths: 0 };
}

/** The stairway from 0 to 1 both ways, as polygons, for photo pins. */
export function stairFraction(r: Pick<Room, "stairs">): { shapes: Point[][]; width: number; length: number } | null {
  const l = stairLayout(r);
  if (!l) return null;
  const b = stairBox(l), width = b.x1 - b.x0 || 1, length = b.y1 - b.y0 || 1, h = l.width / 2;
  const at = (x: number, y: number): Point => [(x - b.x0) / width, (y - b.y0) / length];
  const square = (x0: number, y0: number, x1: number, y1: number): Point[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
  return {
    width, length,
    shapes: [
      ...l.flights.filter((f) => f.length > 0).map((f) => {
        const x = f.from[0] + f.dir[0] * f.length, y = f.from[1] + f.dir[1] * f.length, px = Math.abs(f.dir[1]) * h, py = Math.abs(f.dir[0]) * h;
        return square(Math.min(f.from[0], x) - px, Math.min(f.from[1], y) - py, Math.max(f.from[0], x) + px, Math.max(f.from[1], y) + py);
      }),
      ...l.turns.map((t) => square(t.centre[0] - h, t.centre[1] - h, t.centre[0] + h, t.centre[1] + h)),
    ],
  };
}
