import { FINISH } from "./finishes.js";
import { roomOutline, type Point } from "./geometry.js";
import type { Room } from "./schema.js";

const BREAKAGE_PCT = 2, TRIM = 0.1, SAMPLES = 8;

function inside(p: Point[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i]!, b = p[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Whole tiles for the cut pieces, letting an offcut serve another cut when the two fit side by side. */
function tilesForCuts(cuts: [number, number][]): number {
  const tiles: { alongX: boolean; used: number }[] = [];
  for (const [fx, fy] of cuts.sort((a, b) => b[0] * b[1] - a[0] * a[1])) {
    const t = tiles.find((b) => b.used + (b.alongX ? fx : fy) <= 1.0001);
    if (t) t.used += t.alongX ? fx : fy;
    else tiles.push({ alongX: fx <= fy, used: Math.min(fx, fy) });
  }
  return tiles.length;
}

function countTiles(p: Point[], size: [number, number]): number {
  const w = Math.max(...p.map((q) => q[0])), h = Math.max(...p.map((q) => q[1]));
  const turns: [number, number][] = size[0] === size[1] ? [size] : [size, [size[1], size[0]]];
  let best = Infinity;
  for (const [tw, th] of turns) for (const centred of [false, true]) {
    const ox = centred ? (Math.ceil(w / tw) * tw - w) / 2 : 0, oy = centred ? (Math.ceil(h / th) * th - h) / 2 : 0;
    const nx = Math.ceil((w + ox) / tw - 1e-9), ny = Math.ceil((h + oy) / th - 1e-9);
    if (nx * ny > 40000) continue;
    let whole = 0;
    const cuts: [number, number][] = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      let n = 0, u0 = SAMPLES, u1 = -1, v0 = SAMPLES, v1 = -1;
      for (let u = 0; u < SAMPLES; u++) for (let v = 0; v < SAMPLES; v++)
        if (inside(p, (i + (u + 0.5) / SAMPLES) * tw - ox, (j + (v + 0.5) / SAMPLES) * th - oy)) {
          n++; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
        }
      if (n === SAMPLES * SAMPLES) whole++;
      else if (n) cuts.push([(u1 - u0 + 1) / SAMPLES, (v1 - v0 + 1) / SAMPLES]);
    }
    best = Math.min(best, whole + tilesForCuts(cuts));
  }
  return best;
}

/** Metres of roll: strips as wide as the roll, each as long as the room within it plus trim, in the better direction. */
function rollLength(p: Point[], roll: number): { metres: number; drops: number } {
  let best = { metres: Infinity, drops: 0 };
  for (const axis of [0, 1] as const) {
    const across = axis === 0 ? 1 : 0;
    const lo = Math.min(...p.map((q) => q[across])), hi = Math.max(...p.map((q) => q[across]));
    let metres = 0, drops = 0;
    for (let s = lo; s < hi - 1e-6; s += roll) {
      const end = Math.min(hi, s + roll);
      let mn = Infinity, mx = -Infinity;
      for (let k = 0; k <= 10; k++) {
        const c = end - ((end - s) * k) / 10;
        p.forEach((a, i) => {
          const b = p[(i + 1) % p.length]!;
          if ((a[across] - c) * (b[across] - c) <= 0 && a[across] !== b[across]) {
            const v = a[axis] + ((b[axis] - a[axis]) * (c - a[across])) / (b[across] - a[across]);
            mn = Math.min(mn, v); mx = Math.max(mx, v);
          }
        });
      }
      if (mx > mn) { metres += mx - mn + TRIM; drops++; }
    }
    if (metres < best.metres) best = { metres, drops };
  }
  return best;
}

/** Waste worked out from the size the product is sold in. Null for stairs and rooms not measured yet. */
export function suggestWaste(r: Room): { pct: number; note: string } | null {
  if (r.kind === "stairs") return null;
  const o = roomOutline(r);
  if (!o.ok || !(o.area > 0)) return null;
  const unit = FINISH[r.finish].unit;
  if ("tile" in unit) {
    const n = countTiles(o.points, unit.tile);
    if (!Number.isFinite(n)) return null;
    return { pct: Math.max(0, Math.round(((n * unit.tile[0] * unit.tile[1]) / o.area - 1) * 100 + BREAKAGE_PCT)), note: `${n} pieces of ${unit.tile[0]} × ${unit.tile[1]} m, plus ${BREAKAGE_PCT}% breakage` };
  }
  const { metres, drops } = rollLength(o.points, unit.roll);
  return { pct: Math.max(0, Math.round(((metres * unit.roll) / o.area - 1) * 100)), note: `${drops} drop${drops === 1 ? "" : "s"} of ${unit.roll} m roll, ${metres.toFixed(1)} m in all with trim` };
}
