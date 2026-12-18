import { FINISH } from "./finishes.js";
import { roomOutline, type Point } from "./geometry.js";
import type { Room } from "./schema.js";
import { stairSizes } from "./stairs.js";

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

/** Pieces as long as `size` needed to cut these lengths, the longest first. */
function piecesFor(lengths: number[], size: number): number {
  const used: number[] = [];
  for (const d of [...lengths].sort((a, b) => b - a)) {
    const i = used.findIndex((u) => u + d <= size + 1e-9);
    if (i < 0) used.push(d); else used[i]! += d;
  }
  return used.length;
}

export interface Waste { pct: number; note: string; /** What to buy, e.g. "84 tiles". Stairways only. */ units?: string }
const sizeText = { tile: (a: number, b: number) => (a === b ? (a >= 1 ? `${a} × ${b} m tiles` : `${a * 100} × ${b * 100} cm tiles`) : a > 1 ? `${a} m × ${Math.round(b * 100)} cm boards` : `${+(a * 100).toFixed(1)} × ${+(b * 100).toFixed(1)} cm planks`) };

/**
 * Every step needs a tread and a riser as wide as the stairs. Tiles: strips are cut across the tile, sharing one when they
 * fit, and narrow side strips are shared between steps. Rolls: tread, riser and nosing wrap are one piece, cut side by side.
 */
function stairWaste(r: Room): Waste | null {
  const g = stairSizes(r), unit = FINISH[r.finish].unit;
  if (!g) return null;
  const w = g.width, tread = r.stairs.tread!, riser = r.stairs.riser!;
  if ("tile" in unit) {
    const [a, b] = unit.tile, turns: [number, number][] = a === b ? [[a, b]] : [[a, b], [b, a]];
    const steps = Math.min(...turns.map(([tw, th]) => {
      const strips = (d: number) => { const out: number[] = []; for (; d > th + 1e-9; d -= th) out.push(th); if (d > 1e-6) out.push(d); return out; };
      const rows = piecesFor(Array.from({ length: g.steps }, () => [...strips(tread), ...strips(riser)]).flat(), th);
      const whole = Math.floor(w / tw + 1e-9), rest = w - whole * tw;
      return whole * rows + (rest > 1e-3 ? Math.ceil(rows / Math.max(1, Math.floor(tw / rest + 1e-9))) : 0);
    }));
    const land = g.squares ? g.squares * countTiles([[0, 0], [w, 0], [w, w], [0, w]], unit.tile) : 0, all = steps + land;
    return {
      pct: Math.max(0, Math.round(((all * a * b) / g.area - 1) * 100 + BREAKAGE_PCT)), units: `${all} tiles`,
      note: `${sizeText.tile(a, b)}: about ${Math.round((steps / g.steps) * 10) / 10} per step${land ? ` and ${land} for landings` : ""}, ${all} in all (${(all * a * b).toFixed(1)} m² for ${g.area.toFixed(1)} m² of treads, risers and landings), plus ${BREAKAGE_PCT}% breakage. Cutting from whole tiles covers the fitting allowances.`,
    };
  }
  const piece = w + TRIM, deep = tread + riser + 0.05;
  let length = piece <= unit.roll ? Math.ceil(g.steps / Math.floor(unit.roll / piece)) * deep : Math.ceil(g.steps / Math.max(1, Math.floor(unit.roll / deep))) * piece;
  if (g.squares) length += Math.ceil(g.squares / Math.max(1, Math.floor(unit.roll / piece))) * piece;
  return {
    pct: Math.max(0, Math.round(((unit.roll * length) / g.area - 1) * 100)), units: `${length.toFixed(1)} m of ${unit.roll} m roll`,
    note: `${unit.roll} m roll: ${length.toFixed(1)} m of roll (${(unit.roll * length).toFixed(1)} m²) for ${g.area.toFixed(1)} m² of treads, risers and landings, with each step's tread, riser and nosing wrap (plus 10 cm trim) cut side by side across it.`,
  };
}

/** Waste worked out from the size the product is sold in. Null until the measurements are in. */
export function suggestWaste(r: Room): Waste | null {
  if (r.kind === "stairs") return stairWaste(r);
  const o = roomOutline(r);
  if (!o.ok || !(o.area > 0)) return null;
  const unit = FINISH[r.finish].unit;
  if ("tile" in unit) {
    const n = countTiles(o.points, unit.tile);
    if (!Number.isFinite(n)) return null;
    return { pct: Math.max(0, Math.round(((n * unit.tile[0] * unit.tile[1]) / o.area - 1) * 100 + BREAKAGE_PCT)), note: `${sizeText.tile(...unit.tile)}: ${n} for ${o.area.toFixed(1)} m², plus ${BREAKAGE_PCT}% breakage.` };
  }
  const { metres, drops } = rollLength(o.points, unit.roll);
  return { pct: Math.max(0, Math.round(((metres * unit.roll) / o.area - 1) * 100)), note: `${unit.roll} m roll: ${drops} drop${drops === 1 ? "" : "s"}, ${metres.toFixed(1)} m of roll including 10 cm trim on each.` };
}
