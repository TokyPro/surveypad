import { polygonArea, roomOutline, type Point } from "./geometry.js";
import type { Opening, Room } from "./schema.js";

/*
 * The drawing grid: an outline is drawn freehand, straightened to whole squares and closed; lengths come from the tape.
 * Everything here is plain geometry, so the screen only has to pass on where the finger went.
 */

export const GRID_W = 16, GRID_H = 12;
/** A line less than this far off square is a wobble; beyond it, an angled wall. */
const SNAP = 0.3;

export const cornerName = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `Z${i - 25}`);
export const wallName = (i: number, n: number) => `${cornerName(i)}–${cornerName((i + 1) % n)}`;

const ARROWS = ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"];
/** Which way round the sketch a wall goes. */
export function wallArrow(p: Point[], i: number): string {
  const a = p[i]!, b = p[(i + 1) % p.length]!;
  return ARROWS[((Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) % 8) + 8) % 8]!;
}

export const samePoint = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
export const inLine = (a: Point, p: Point, b: Point) => (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) === 0;
const copy = (p: Point[]): Point[] => p.map((q) => [q[0], q[1]]);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function insidePolygon(p: Point[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
    const [xi, yi] = p[i]!, [xk, yk] = p[k]!;
    if (yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) c = !c;
  }
  return c;
}

/* ---------------------------------------------------------------- freehand */

/** Keeps the corners of a finger's path: points further than `tolerance` from the straight line between two others. */
export function simplify(p: Point[], tolerance: number): Point[] {
  if (p.length < 3) return copy(p);
  const a = p[0]!, b = p[p.length - 1]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  let at = 0, far = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const q = p[i]!, d = Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / len;
    if (d > far) { far = d; at = i; }
  }
  return far > tolerance ? [...simplify(p.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(p.slice(at), tolerance)] : [a, b];
}

/** Drops repeated points, points along a straight line and the one-square jogs a wobbly finger leaves at a corner. */
export function tidyLine(points: Point[]): Point[] {
  const p = copy(points.filter((q, i) => !i || !samePoint(q, points[i - 1]!)));
  for (let i = 1; i < p.length - 1;) if (inLine(p[i - 1]!, p[i]!, p[i + 1]!)) p.splice(i, 1); else i++;
  for (let i = 1; i < p.length - 2; i++) {
    const a = p[i - 1]!, b = p[i]!, c = p[i + 1]!, d = p[i + 2]!;
    const h1 = a[1] === b[1], h3 = c[1] === d[1], v1 = a[0] === b[0], v3 = c[0] === d[0];
    const onward = h1 ? Math.sign(b[0] - a[0]) === Math.sign(d[0] - c[0]) : Math.sign(b[1] - a[1]) === Math.sign(d[1] - c[1]);
    if (Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]) <= 1 && onward && ((h1 && h3 && b[0] === c[0]) || (v1 && v3 && b[1] === c[1]))) {
      if (h1) d[1] = a[1]; else d[0] = a[0];
      p.splice(i, 2);
      return tidyLine(p);
    }
  }
  return p;
}

/** A finger's path as straight walls on the grid, from `start` when the outline goes on. `square`: no angled walls. */
export function strokeToGrid(raw: Point[], start: Point | null, square: boolean): Point[] {
  const s = simplify(raw, 0.9);
  let at: Point = start ?? [Math.round(s[0]![0]), Math.round(s[0]![1])];
  const out: Point[] = [at];
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!, b = s[i]!, dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), next: Point = [at[0], at[1]];
    if (!square && Math.min(dx, dy) > Math.max(dx, dy) * SNAP) { next[0] = Math.round(b[0]); next[1] = Math.round(b[1]); }
    else if (dx >= dy) next[0] = Math.round(b[0]);
    else next[1] = Math.round(b[1]);
    if (!samePoint(next, at)) { out.push(next); at = next; }
  }
  return out;
}

/** Where a click puts the next corner: square to the last one unless clearly at an angle. */
export function snapNext(p: Point[], to: Point, square: boolean): Point {
  const q: Point = [Math.round(to[0]), Math.round(to[1])], last = p[p.length - 1];
  if (!last) return q;
  const dx = Math.abs(q[0] - last[0]), dy = Math.abs(q[1] - last[1]);
  if (square || Math.min(dx, dy) <= Math.max(dx, dy) * SNAP) { if (dx >= dy) q[1] = last[1]; else q[0] = last[0]; }
  return q;
}

/** Added to the outline by one stroke; `closes` when the line came back to where it started. */
export function addStroke(p: Point[], raw: Point[], square: boolean): { points: Point[]; closes: boolean } {
  const add = strokeToGrid(raw, p[p.length - 1] ?? null, square), points = tidyLine(p.length ? [...p, ...add.slice(1)] : add);
  const f = points[0]!, l = points[points.length - 1]!;
  return { points, closes: points.length >= 4 && Math.abs(l[0] - f[0]) + Math.abs(l[1] - f[1]) <= 2 };
}

/** Added to the outline by one click. Null points = nothing to add. */
export function addClick(p: Point[], at: Point, square: boolean): { points: Point[] | null; closes: boolean } {
  const f = p[0];
  if (p.length >= 3 && f && Math.abs(Math.round(at[0]) - f[0]) + Math.abs(Math.round(at[1]) - f[1]) <= 1) return { points: null, closes: true };
  const q = snapNext(p, at, square);
  return p.length && samePoint(q, p[p.length - 1]!) ? { points: null, closes: false } : { points: tidyLine([...p, q]), closes: false };
}

/** Corners of a closed outline without doubles and without points along a wall, except `keep`. */
export function tidyOutline(points: Point[], keep?: Point | null): Point[] {
  let p = points;
  for (let k = 0; k < 3; k++) {
    const now = p;
    p = now.filter((q, i) => {
      const a = now[(i - 1 + now.length) % now.length]!, b = now[(i + 1) % now.length]!;
      return !samePoint(q, a) && (q === keep || !inLine(a, q, b));
    });
  }
  return copy(p);
}

/** Closes a room's outline; null when fewer than three walls are left. */
export function closeOutline(points: Point[]): Point[] | null {
  const p = copy(points);
  while (p.length > 1 && samePoint(p[p.length - 1]!, p[0]!)) p.pop();
  const f = p[0], l = p[p.length - 1], before = p[p.length - 2];
  if (!f || !l) return null;
  const dx = Math.abs(l[0] - f[0]), dy = Math.abs(l[1] - f[1]);
  if (dx && dy && (Math.min(dx, dy) <= Math.max(dx, dy) * SNAP || dx + dy <= 2)) {
    if (dx < dy && before && before[1] === l[1]) l[0] = f[0];
    else if (dx >= dy && before && before[0] === l[0]) l[1] = f[1];
    else p.push([f[0], l[1]]);
  }
  const out = tidyOutline(p);
  return out.length < 3 ? null : out;
}

export function wallsCross(p: Point[]): boolean {
  const n = p.length, side = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {
    if (i === 0 && k === n - 1) continue;
    const a = p[i]!, b = p[(i + 1) % n]!, c = p[k]!, d = p[(k + 1) % n]!;
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}

/* ----------------------------------------------------------------- editing */

/** A wall moved square to itself, or along the nearer axis when it is at an angle, so its angle is kept. */
export function moveWall(o: Point[], i: number, dx: number, dy: number): Point[] {
  const p = copy(o), j = (i + 1) % p.length, a = p[i]!, b = p[j]!, flat = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), ax = flat ? 1 : 0;
  const by = clamp(Math.round(flat ? dy : dx), -Math.min(a[ax], b[ax]), (flat ? GRID_H : GRID_W) - Math.max(a[ax], b[ax]));
  a[ax] += by; b[ax] += by;
  return p;
}

/** A corner moved. `square` (stairways): the walls either side follow, so the outline stays square. */
export function moveCorner(o: Point[], i: number, dx: number, dy: number, square: boolean): Point[] {
  const p = copy(o), n = p.length, c = o[i]!;
  const x = clamp(Math.round(dx), -c[0], GRID_W - c[0]), y = clamp(Math.round(dy), -c[1], GRID_H - c[1]);
  if (square) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const lies = (k: number) => (o[k]![1] === c[1] && o[k]![0] !== c[0] ? "h" : o[k]![0] === c[0] && o[k]![1] !== c[1] ? "v" : "");
    const other = (v: string) => (v === "h" ? "v" : v === "v" ? "h" : "");
    const first = lies(a) || other(lies(b)), second = lies(b) || other(first);
    for (const [k, v] of [[a, first], [b, second]] as const) if (v === "h") p[k]![1] += y; else if (v === "v") p[k]![0] += x;
  }
  p[i] = [c[0] + x, c[1] + y];
  return p;
}

/** Where a new corner goes on wall `i` when it is pressed at `at`. Null when the wall is too short there. */
export function cornerOnWall(p: Point[], i: number, at: Point): Point | null {
  const a = p[i]!, b = p[(i + 1) % p.length]!;
  const t: Point = [clamp(Math.round(at[0]), 0, GRID_W), clamp(Math.round(at[1]), 0, GRID_H)];
  for (const [fixed, along] of [[0, 1], [1, 0]] as const) if (a[fixed] === b[fixed]) {
    if (Math.abs(b[along] - a[along]) < 2) return null;
    t[fixed] = a[fixed];
    t[along] = clamp(t[along], Math.min(a[along], b[along]) + 1, Math.max(a[along], b[along]) - 1);
    break;
  }
  return p.some((q) => samePoint(q, t)) ? null : t;
}

/* ------------------------------------------------- doorways and stairs on the walls */

export const openingLabel = (all: Opening[], o: Opening) => `${o.kind === "stairs" ? "S" : "D"}${all.filter((x) => x.kind === o.kind).indexOf(o) + 1}`;

/** Middle of an opening along its wall, from 0 to 1: measured once the tape has been used, otherwise where it was dropped. */
export function openingAt(r: Pick<Room, "walls">, o: Opening): number {
  const len = r.walls[o.wall] ?? 0;
  if (len > 0 && o.width > 0 && o.dist !== null) {
    const f = (o.dist + o.width / 2) / len;
    return clamp(o.from === "end" ? 1 - f : f, 0, 1);
  }
  return o.t;
}

/** Once a wall is measured, what stands on it gets a distance worked out from the sketch until someone measures it. */
export function estimateOpenings(r: Pick<Room, "walls" | "openings">): Opening[] {
  return r.openings.map((o) => {
    const len = r.walls[o.wall] ?? 0;
    if (!(len > 0) || !(o.dist === null || o.est)) return o;
    const from = o.t <= 0.5 ? "start" as const : "end" as const;
    const dist = Math.max(0, Math.round(((from === "start" ? o.t : 1 - o.t) * len - o.width / 2) * 20) / 20);
    return o.dist === dist && o.est && o.from === from ? o : { ...o, from, dist, est: true };
  });
}

/** Nearest wall to a point of the drawing, and where along it. */
export function nearestWall(p: Point[], x: number, y: number): { wall: number; t: number; distance: number } {
  let best = { wall: 0, t: 0.5, distance: Infinity };
  p.forEach((a, wall) => {
    const b = p[(wall + 1) % p.length]!, dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0.05, 0.95);
    const distance = Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
    if (distance < best.distance) best = { wall, t, distance };
  });
  return best;
}

type Sketched = Pick<Room, "outline" | "walls" | "openings">;
const measured = (r: Sketched) => r.walls.some((w) => w !== null && w > 0);
const moved = (n: number, where: string) =>
  n ? ` The doorway${n > 1 ? "s" : ""} on ${where} ${n > 1 ? "were" : "was"} removed: put ${n > 1 ? "them" : "it"} back.` : "";

/** An edited outline put on a room: wall lengths and openings that still hold are kept, and `note` says what to measure again. */
export function applyOutline<T extends Sketched>(r: T, next: Point[], how: { added?: number; corner?: number; wall?: number }): { room: T; note: string } {
  const n0 = r.outline.length, n = next.length, had = measured(r) || r.openings.length > 0;
  if (how.added !== undefined && n === n0 + 1) {
    const i = how.added, w = i - 1, walls = Array.from({ length: n0 }, (_, k) => r.walls[k] ?? null);
    walls.splice(w, 1, null, null);
    const lost = r.openings.filter((o) => o.wall === w).length;
    const openings = r.openings.filter((o) => o.wall !== w).map((o) => (o.wall > w ? { ...o, wall: o.wall + 1 } : o));
    return {
      room: { ...r, outline: next, walls, openings },
      note: had ? `Corner ${cornerName(i)} was added. Measure walls ${wallName(w, n)} and ${wallName(i, n)} on step 2; the other wall lengths are kept.${moved(lost, "that wall")}` : "",
    };
  }
  if (how.added === undefined && n === n0) {
    const i = how.corner ?? how.wall ?? 0, near = how.corner !== undefined ? [(i - 1 + n) % n, i] : [(i - 1 + n) % n, i, (i + 1) % n];
    return {
      room: { ...r, outline: next },
      note: measured(r) ? `The wall lengths already entered are kept, and the plan is drawn to scale from them. Check walls ${[...new Set(near)].map((k) => wallName(k, n)).join(", ")} on step 2.` : "",
    };
  }
  return {
    room: { ...r, outline: next, walls: next.map(() => null), openings: [] },
    note: "The number of walls changed, so all the wall lengths and the doorways have been cleared. Measure the walls again on step 2 and put the doorways back.",
  };
}

/** Removes a corner: the two walls that met there become one. A string says why it can't be done. */
export function removeCorner<T extends Sketched>(r: T, i: number): { room: T; note: string } | string {
  const p0 = r.outline, n0 = p0.length;
  if (n0 <= 3) return "A room needs at least 3 corners.";
  const next = copy(p0.filter((_, k) => k !== i));
  if (wallsCross(next)) return "Removing that corner would make the walls cross, so nothing has changed.";
  const had = measured(r) || r.openings.length > 0, walls = Array.from({ length: n0 }, (_, k) => r.walls[k] ?? null);
  const before = (i - 1 + n0) % n0, la = walls[before] ?? 0, lb = walls[i] ?? 0;
  const joined = inLine(p0[before]!, p0[i]!, p0[(i + 1) % n0]!) && la > 0 && lb > 0 ? Math.round((la + lb) * 100) / 100 : null;
  if (i > 0) walls.splice(i - 1, 2, joined);
  else { walls.shift(); walls[walls.length - 1] = joined; }
  const lost = r.openings.filter((o) => o.wall === before || o.wall === i).length;
  const openings = r.openings.filter((o) => o.wall !== before && o.wall !== i).map((o) => (o.wall > i ? { ...o, wall: o.wall - 1 } : o));
  const at = wallName(i > 0 ? i - 1 : next.length - 1, next.length);
  return {
    room: { ...r, outline: next, walls, openings },
    note: had
      ? `A corner was removed. ${joined ? `Wall ${at} is the two old lengths added together` : `Measure wall ${at} on step 2`}; the other wall lengths are kept.${moved(lost, "the joined walls")}`
      : "",
  };
}

/* --------------------------------------------------------------- photo pins */

/** A room's outline from 0 to 1 both ways, with its real proportions: a pin on it is kept as two fractions. */
export function outlineFraction(r: Room): { points: Point[]; width: number; length: number } {
  const o = roomOutline(r);
  if (o.ok) return { points: o.points.map((p): Point => [p[0] / o.width, p[1] / o.length]), width: o.width, length: o.length };
  if (r.outline.length >= 3 && polygonArea(r.outline) > 0) {
    const xs = r.outline.map((p) => p[0]), ys = r.outline.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
    const width = Math.max(...xs) - x0 || 1, length = Math.max(...ys) - y0 || 1;
    return { points: r.outline.map((p): Point => [(p[0] - x0) / width, (p[1] - y0) / length]), width, length };
  }
  return { points: [[0, 0], [1, 0], [1, 1], [0, 1]], width: r.width || 4, length: r.length || 4 };
}
