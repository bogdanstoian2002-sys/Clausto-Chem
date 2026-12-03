/**
 * Potential energy surfaces from scans.
 *
 * A relaxed scan is a list of frames, each optimised with one or two coordinates held at a set value, and each with
 * an energy. Read against the frame number it says little; read against the coordinates it was scanned along, it is
 * the energy surface: a curve for one coordinate, a map for two, with valleys where the stable structures sit and a
 * pass (a saddle point) between them where the transition state is.
 *
 * Gaussian names the scanned coordinates in its ModRedundant input. An .xyz scan from ORCA, xtb or a script does
 * not, so they are found from the frames themselves: a scanned coordinate takes a few evenly spaced values, each
 * held by many frames, while everything else relaxes freely. Nothing here trusts the order of the frames either,
 * because programs nest their loops differently: each frame is placed on the grid by what its coordinates measure.
 */
import { perceiveBonds, type Atom } from './molecule';
import { measureIn, trackKind, type TrackKind } from './follow';

/** One frame of a scan: its atoms, its energy in Hartree, and whether it ends a constrained optimisation. */
export interface PesFrame {
  atoms: Atom[];
  energy?: number;
  optimized?: boolean;
}

/** A coordinate a scan was run along: 2 atoms a distance, 3 an angle, 4 a dihedral (atoms from 0). */
export interface PesAxis {
  atoms: number[];
  kind: TrackKind;
}

/** A point of the surface: the frame it came from, where it sits, and its energy in Hartree. */
export interface PesPoint {
  frame: number;
  x: number;
  y: number;
  energy: number;
}

export type StationaryKind = 'minimum' | 'saddle' | 'maximum' | 'edge';

/**
 * A stationary point: a minimum (a stable structure), a saddle point (on a 2D map, the pass between two valleys:
 * where a transition state is) or a maximum (on a curve, the top: the transition state of that coordinate). `edge`
 * is the lowest point of a valley that runs off the side of the scan, which is no stationary point but is where
 * a path into that valley starts. The position and energy are refined between the grid points by fitting a
 * parabola (a curve) or a quadratic surface (a map) through the point and its neighbours.
 */
export interface StationaryPoint {
  kind: StationaryKind;
  /** "A", "B"… for minima and valley ends, from the lowest up; "TS1", "TS2"… for saddle points and maxima. */
  label: string;
  /** The grid point it was found at, and that point's frame (its geometry). */
  ix: number;
  iy: number;
  frame: number;
  /** Refined position and energy (Hartree). */
  x: number;
  y: number;
  energy: number;
}

export interface Surface {
  /** 1 for a curve, 2 for a map. */
  dims: 1 | 2;
  axes: PesAxis[];
  /** The scanned values along each axis, ascending (one entry in `ys` for a curve). */
  xs: number[];
  ys: number[];
  /** energy[iy][ix] in Hartree, null where the scan has no point (a step that failed, or a grid with holes). */
  energy: (number | null)[][];
  frame: (number | null)[][];
  points: PesPoint[];
  /** The lowest energy on the surface, the zero every relative energy is measured from. */
  lowest: number;
  stationary: StationaryPoint[];
}

export const HARTREE_PER_UNIT = { kcal: 1 / 627.5094740631, kj: 1 / 2625.4996394799, ev: 1 / 27.211386245988 } as const;
export type PesUnit = keyof typeof HARTREE_PER_UNIT;
export const PES_UNIT_LABEL: Record<PesUnit, string> = { kcal: 'kcal/mol', kj: 'kJ/mol', ev: 'eV' };

/** Energy above the lowest point, in the given unit. */
export const relative = (s: Surface, e: number, unit: PesUnit = 'kcal') => (e - s.lowest) / HARTREE_PER_UNIT[unit];

const AXIS_NAME: Record<TrackKind, string> = { distance: 'r', angle: '∠', dihedral: 'φ' };

/** "r(C1–C2)", "∠(H3–C1–O2)", "φ(1–2–3–4)" style name of an axis, with the atoms' elements and numbers from 1. */
export function axisName(axis: PesAxis, atoms?: Atom[]): string {
  return `${AXIS_NAME[axis.kind]}(${axis.atoms.map((i) => `${atoms?.[i]?.element ?? ''}${i + 1}`).join('–')})`;
}

export const axisUnit = (axis: PesAxis) => (axis.kind === 'distance' ? 'Å' : '°');

/* ---------- which coordinates were scanned ---------- */

/** One coordinate measured in every frame (a dihedral unwound so it does not jump by 360°). */
function series(frames: PesFrame[], atoms: number[]): number[] | null {
  const out: number[] = [];
  let last: number | undefined;
  for (const f of frames) {
    let v = measureIn(f.atoms, atoms);
    if (v === undefined || !Number.isFinite(v)) return null;
    if (atoms.length === 4 && last !== undefined) v += 360 * Math.round((last - v) / 360);
    last = v;
    out.push(v);
  }
  return out;
}

interface Levels {
  /** The value of each level, ascending. */
  values: number[];
  /** The level each frame sits on. */
  of: number[];
  /** How evenly the levels are spaced: the spread of the gaps over their mean (0 = perfectly even). */
  unevenness: number;
  /** How far a frame strays from its level, over the mean gap (0 = every frame exactly on its level). */
  spread: number;
}

/**
 * Group the values into levels. A scanned coordinate's values sit in tight clusters an even step apart, so the
 * clusters are split at every gap wider than a third of the widest one. A coordinate that relaxes freely has no
 * such gaps and comes out with about one level per frame.
 */
function levels(values: number[]): Levels | null {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const range = order[order.length - 1][0] - order[0][0];
  if (!(range > 1e-6)) return null;
  let widest = 0;
  for (let k = 1; k < order.length; k++) widest = Math.max(widest, order[k][0] - order[k - 1][0]);
  const cut = Math.max(widest / 3, range * 1e-4);
  const groups: number[][] = [[order[0][1]]];
  for (let k = 1; k < order.length; k++) {
    if (order[k][0] - order[k - 1][0] > cut) groups.push([]);
    groups[groups.length - 1].push(order[k][1]);
  }
  const of = new Array<number>(values.length);
  const vals = groups.map((g, gi) => {
    for (const i of g) of[i] = gi;
    return g.reduce((s, i) => s + values[i], 0) / g.length;
  });
  const gaps = vals.slice(1).map((v, k) => v - vals[k]);
  const mean = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : range;
  const sd = gaps.length ? Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length) : 0;
  let stray = 0;
  values.forEach((v, i) => (stray = Math.max(stray, Math.abs(v - vals[of[i]]))));
  return { values: vals, of, unevenness: mean ? sd / mean : 1, spread: mean ? stray / mean : 1 };
}

/**
 * The coordinates that might have been scanned: every distance in a small molecule (a scan can pull apart atoms
 * that were never bonded), and in a big one the distances between bonded atoms and atoms near each other; plus the
 * angles and dihedrals along the bonds of the first frame.
 */
function candidates(frames: PesFrame[]): number[][] {
  const atoms = frames[0].atoms;
  const n = atoms.length;
  const out: number[][] = [];
  const bonds = perceiveBonds(atoms);
  if (n <= 40) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push([i, j]);
  else {
    const seen = new Set<string>();
    for (const b of bonds) seen.add(`${Math.min(b.a, b.b)},${Math.max(b.a, b.b)}`);
    // a pair that comes close or moves apart somewhere along the scan
    const last = frames[frames.length - 1].atoms;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const d0 = measureIn(atoms, [i, j]) ?? 99;
        const d1 = measureIn(last, [i, j]) ?? 99;
        if (Math.min(d0, d1) < 3.5) seen.add(`${i},${j}`);
      }
    for (const k of seen) out.push(k.split(',').map(Number));
  }
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (const b of bonds) {
    nb[b.a].push(b.b);
    nb[b.b].push(b.a);
  }
  for (let j = 0; j < n && out.length < 4000; j++)
    for (const i of nb[j])
      for (const k of nb[j]) {
        if (i >= k) continue;
        out.push([i, j, k]);
      }
  for (const b of bonds) {
    const [j, k] = [b.a, b.b];
    for (const i of nb[j]) {
      if (i === k) continue;
      for (const l of nb[k]) if (l !== j && l !== i) out.push([i, j, k, l]);
    }
    if (out.length > 8000) break;
  }
  return out;
}

/** The frames a scan's surface is made of: the constrained optimisations' last steps when there are any, with energies. */
export function scanFrames(frames: PesFrame[]): number[] {
  const withE = frames.map((f, i) => (f.energy !== undefined && Number.isFinite(f.energy) ? i : -1)).filter((i) => i >= 0);
  const optimized = withE.filter((i) => frames[i].optimized);
  return optimized.length >= 3 ? optimized : withE;
}

/**
 * Which coordinates a scan was run along, found from the frames. For two, the pair whose levels place every frame
 * on its own grid point of a grid about as big as the scan; for one, the coordinate that steps evenly from frame to
 * frame. Null when no coordinate behaves like a scanned one (an MD run, an optimisation, an IRC).
 */
export function detectScanAxes(frames: PesFrame[]): PesAxis[] | null {
  const use = scanFrames(frames);
  if (use.length < 3) return null;
  const fs = use.map((i) => frames[i]);
  if (fs.some((f) => f.atoms.length !== fs[0].atoms.length)) return null;
  const found: { atoms: number[]; lv: Levels }[] = [];
  for (const atoms of candidates(fs)) {
    const v = series(fs, atoms);
    if (!v) continue;
    const lv = levels(v);
    if (lv && lv.values.length >= 3 && lv.unevenness < 0.2 && lv.spread < 0.2) found.push({ atoms, lv });
  }
  const n = fs.length;
  // two coordinates: each with fewer levels than frames, together giving each frame its own grid point
  const grid = found.filter((c) => c.lv.values.length <= n / 3);
  let best: { a: (typeof found)[0]; b: (typeof found)[0]; score: number } | null = null;
  for (let p = 0; p < grid.length; p++)
    for (let q = p + 1; q < grid.length; q++) {
      const a = grid[p];
      const b = grid[q];
      const cells = a.lv.values.length * b.lv.values.length;
      if (cells < n || cells > 1.5 * n) continue;
      const seen = new Set<number>();
      let unique = true;
      for (let i = 0; i < n && unique; i++) {
        const key = a.lv.of[i] * b.lv.values.length + b.lv.of[i];
        if (seen.has(key)) unique = false;
        seen.add(key);
      }
      if (!unique) continue;
      // a fuller grid, then evener steps, then distances before angles before dihedrals
      const score = cells / n + a.lv.unevenness + b.lv.unevenness + (a.atoms.length + b.atoms.length - 4) * 0.01;
      if (!best || score < best.score) best = { a, b, score };
    }
  if (best) return [best.a, best.b].map((c) => ({ atoms: c.atoms, kind: trackKind(c.atoms)! }));
  // one coordinate: a level per frame, visited in order
  const line = found
    .filter((c) => c.lv.values.length === n)
    .filter((c) => {
      const d = c.lv.of.slice(1).map((l, k) => l - c.lv.of[k]);
      return d.every((x) => x === 1) || d.every((x) => x === -1);
    })
    .sort((a, b) => a.lv.unevenness - b.lv.unevenness || a.atoms.length - b.atoms.length);
  return line.length ? [{ atoms: line[0].atoms, kind: trackKind(line[0].atoms)! }] : null;
}

/* ---------- the surface ---------- */

/**
 * The surface of a scan along these axes (one or two). Returns null when fewer than three frames have an energy
 * or the axes cannot be measured.
 */
export function buildSurface(frames: PesFrame[], axes: PesAxis[]): Surface | null {
  if (axes.length < 1 || axes.length > 2) return null;
  const use = scanFrames(frames);
  if (use.length < 3) return null;
  const fs = use.map((i) => frames[i]);
  const cols = axes.map((a) => series(fs, a.atoms));
  if (cols.some((c) => !c)) return null;
  const dims = axes.length as 1 | 2;
  let xs: number[];
  let ys: number[];
  let ix: number[];
  let iy: number[];
  if (dims === 1) {
    // a curve: every frame its own point, in order along the coordinate
    const order = cols[0]!.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
    xs = order.map((o) => o[0]);
    ys = [0];
    ix = new Array(fs.length);
    order.forEach((o, k) => (ix[o[1]] = k));
    iy = fs.map(() => 0);
  } else {
    const lx = levels(cols[0]!);
    const ly = levels(cols[1]!);
    if (!lx || !ly) return null;
    xs = lx.values;
    ys = ly.values;
    ix = lx.of;
    iy = ly.of;
  }
  const energy: (number | null)[][] = ys.map(() => xs.map(() => null));
  const frame: (number | null)[][] = ys.map(() => xs.map(() => null));
  const points: PesPoint[] = [];
  fs.forEach((f, k) => {
    const e = f.energy!;
    const cur = energy[iy[k]][ix[k]];
    // two frames on one grid point (a scan run twice): the lower one counts
    if (cur === null || e < cur) {
      energy[iy[k]][ix[k]] = e;
      frame[iy[k]][ix[k]] = use[k];
    }
    points.push({ frame: use[k], x: cols[0]![k], y: dims === 2 ? cols[1]![k] : 0, energy: e });
  });
  const lowest = Math.min(...points.map((p) => p.energy));
  const s: Surface = { dims, axes, xs, ys, energy, frame, points, lowest, stationary: [] };
  s.stationary = stationaryPoints(s);
  return s;
}

/** The top or bottom of a parabola through three points: [x, E], or null when the three are in a line. */
function parabola(x0: number, e0: number, x1: number, e1: number, x2: number, e2: number): [number, number] | null {
  const den = (x0 - x1) * (x0 - x2) * (x1 - x2);
  if (!den) return null;
  const a = (x2 * (e1 - e0) + x1 * (e0 - e2) + x0 * (e2 - e1)) / den;
  const b = (x2 * x2 * (e0 - e1) + x1 * x1 * (e2 - e0) + x0 * x0 * (e1 - e2)) / den;
  if (!a) return null;
  const x = -b / (2 * a);
  const c = e0 - a * x0 * x0 - b * x0;
  return [x, a * x * x + b * x + c];
}

/** The eight neighbours of a grid point, in order around it. */
const RING = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const;

/**
 * The quadratic surface through a grid point and its eight neighbours (least squares), and where it is flat:
 * [dx, dy] in grid steps from the point, the energy there, and the signs of its two curvatures.
 */
function quadratic(g: (number | null)[][], ix: number, iy: number): { dx: number; dy: number; e: number; curv: [number, number] } | null {
  // E = a + b·u + c·v + d·u² + e·uv + f·v² over u, v in {-1, 0, 1}; the 3×3 stencil gives each term directly
  const at = (u: number, v: number) => g[iy + v]?.[ix + u];
  const z: number[][] = [];
  for (let v = -1; v <= 1; v++) {
    const row: number[] = [];
    for (let u = -1; u <= 1; u++) {
      const val = at(u, v);
      if (val === null || val === undefined) return null;
      row.push(val);
    }
    z.push(row);
  }
  const sum = (fn: (u: number, v: number) => number) => {
    let t = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) t += fn(u, v) * z[v + 1][u + 1];
    return t;
  };
  const b = sum((u) => u) / 6;
  const c = sum((_, v) => v) / 6;
  const e = sum((u, v) => u * v) / 4;
  // the normal equations of a, d and f on this stencil solve to these
  const all = sum(() => 1);
  const d = sum((u) => u * u) / 2 - all / 3;
  const f = sum((_, v) => v * v) / 2 - all / 3;
  const a = (5 * all) / 9 - (sum((u) => u * u) + sum((_, v) => v * v)) / 3;
  // flat where the gradient is zero: [2d e; e 2f]·[u v] = −[b c]
  const det = 4 * d * f - e * e;
  if (!det) return null;
  const du = (-2 * f * b + e * c) / det;
  const dv = (-2 * d * c + e * b) / det;
  const val = a + b * du + c * dv + d * du * du + e * du * dv + f * dv * dv;
  const tr = 2 * d + 2 * f;
  const disc = Math.sqrt(Math.max(0, tr * tr - 4 * det));
  return { dx: du, dy: dv, e: val, curv: [Math.sign((tr - disc) / 2), Math.sign((tr + disc) / 2)] };
}

/**
 * The stationary points that matter, found the way water fills a landscape. The grid points are taken from the
 * lowest up; a point with no wet neighbour starts a new pool (a valley), and a point that touches two pools joins
 * them there, which is the pass between them: a saddle point on a map, the top of the hill on a curve. The higher
 * of the two pools has then filled as deep as it ever will, and that depth says whether it is a valley or a dent:
 * a scan's own noise (an SCF that landed somewhere else, a step that did not quite converge) makes dents a few
 * tenths of a kcal/mol deep, and every dent would otherwise come with its own saddle point beside it. Only pools
 * deeper than half a percent of the surface's range (and at least 0.3 kcal/mol) count, and only the passes between
 * two that count.
 */
function stationaryPoints(s: Surface): StationaryPoint[] {
  const nx = s.xs.length;
  const ny = s.ys.length;
  const E = (k: number) => s.energy[Math.floor(k / nx)][k % nx] as number;
  const cells: number[] = [];
  for (let k = 0; k < nx * ny; k++) if (s.energy[Math.floor(k / nx)][k % nx] !== null) cells.push(k);
  if (cells.length < 3) return [];
  cells.sort((a, b) => E(a) - E(b));
  const parent = new Int32Array(nx * ny).fill(-1);
  const low = new Int32Array(nx * ny);
  const find = (k: number) => {
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]];
      k = parent[k];
    }
    return k;
  };
  const depth = new Map<number, number>();
  const passes: { cell: number; deeper: number; shallower: number }[] = [];
  const steps = s.dims === 1 ? RING.filter(([, v]) => v === 0) : RING;
  for (const c of cells) {
    parent[c] = c;
    low[c] = c;
    const x = c % nx;
    const y = Math.floor(c / nx);
    const roots = new Set<number>();
    for (const [u, v] of steps) {
      const X = x + u;
      const Y = y + v;
      if (X < 0 || Y < 0 || X >= nx || Y >= ny || parent[Y * nx + X] < 0) continue;
      roots.add(find(Y * nx + X));
    }
    if (!roots.size) continue;
    const pools = [...roots].sort((a, b) => E(low[a]) - E(low[b]));
    parent[c] = pools[0];
    for (const r of pools.slice(1)) {
      depth.set(low[r], E(c) - E(low[r]));
      passes.push({ cell: c, deeper: low[pools[0]], shallower: low[r] });
      parent[r] = pools[0];
    }
  }
  // the pool every other one drained into never fills (one per piece, if holes cut the scan in two)
  for (const c of cells) {
    const r = low[find(c)];
    if (!depth.has(r)) depth.set(r, Infinity);
  }
  const range = E(cells[cells.length - 1]) - E(cells[0]);
  const enough = Math.max(0.3 / 627.5094740631, 0.005 * range);
  const out: StationaryPoint[] = [];
  const edge = (x: number, y: number) => x === 0 || x === nx - 1 || (s.dims === 2 && (y === 0 || y === ny - 1));
  const place = (x: number, y: number, kind: StationaryKind): StationaryPoint => ({ kind, label: '', ix: x, iy: y, frame: s.frame[y][x]!, x: s.xs[x], y: s.ys[y], energy: s.energy[y][x]! });
  for (const [cell, d] of depth) {
    if (d < enough) continue;
    const x = cell % nx;
    const y = Math.floor(cell / nx);
    const p = place(x, y, edge(x, y) ? 'edge' : 'minimum');
    if (p.kind === 'minimum') refine(s, p, s.dims === 1 ? 'maximum' : 'minimum');
    out.push(p);
  }
  for (const pass of passes) {
    if ((depth.get(pass.shallower) ?? 0) < enough) continue;
    const x = pass.cell % nx;
    const y = Math.floor(pass.cell / nx);
    const p = place(x, y, s.dims === 1 ? 'maximum' : 'saddle');
    if (!edge(x, y)) refine(s, p, 'saddle');
    out.push(p);
  }
  return labelled(out, s.dims);
}

/**
 * Move a point found on the grid to where the surface is really flat, between the grid points: a parabola through
 * it and its two neighbours on a curve, a quadratic surface through the 3 × 3 around it (or around a neighbour, when
 * the flat point is nearer that one) on a map. Left where it is when no fit agrees about what kind of point it is.
 */
function refine(s: Surface, p: StationaryPoint, kind: 'minimum' | 'maximum' | 'saddle') {
  const lerp = (vals: number[], t: number) => {
    const i = Math.max(0, Math.min(vals.length - 2, Math.floor(t)));
    return vals[i] + (vals[i + 1] - vals[i]) * (t - i);
  };
  if (s.dims === 1) {
    const e = s.energy[0];
    const [l, c, r] = [e[p.ix - 1], e[p.ix], e[p.ix + 1]];
    if (l == null || c == null || r == null) return;
    const q = parabola(s.xs[p.ix - 1], l, s.xs[p.ix], c, s.xs[p.ix + 1], r);
    if (q && q[0] >= s.xs[p.ix - 1] && q[0] <= s.xs[p.ix + 1]) [p.x, p.energy] = q;
    return;
  }
  const want: [number, number] = kind === 'minimum' ? [1, 1] : kind === 'maximum' ? [-1, -1] : [-1, 1];
  let best: { fx: number; fy: number; e: number; off: number } | null = null;
  for (const [u, v] of [[0, 0], ...RING]) {
    const q = quadratic(s.energy, p.ix + u, p.iy + v);
    if (!q || Math.abs(q.dx) > 1 || Math.abs(q.dy) > 1 || q.curv[0] !== want[0] || q.curv[1] !== want[1]) continue;
    const fx = p.ix + u + q.dx;
    const fy = p.iy + v + q.dy;
    const off = Math.hypot(fx - p.ix, fy - p.iy);
    if (off <= 1.5 && (!best || off < best.off)) best = { fx, fy, e: q.e, off };
  }
  if (!best) return;
  p.x = lerp(s.xs, best.fx);
  p.y = lerp(s.ys, best.fy);
  p.energy = best.e;
  // the geometry shown for it is the scan's step nearest to where it really is
  const ix = Math.round(best.fx);
  const iy = Math.round(best.fy);
  const f = s.frame[iy]?.[ix];
  if (f !== null && f !== undefined) [p.ix, p.iy, p.frame] = [ix, iy, f];
}


/** Minima and valley ends lettered A, B… from the lowest; saddle points (and a curve's tops) TS1, TS2… from the lowest. */
function labelled(points: StationaryPoint[], dims: 1 | 2): StationaryPoint[] {
  const low = points.filter((p) => p.kind === 'minimum' || p.kind === 'edge').sort((a, b) => a.energy - b.energy);
  // on a curve the top of a hill is the transition state of that coordinate; on a map it is the pass, the saddle
  const ts = points.filter((p) => p.kind === 'saddle' || (dims === 1 && p.kind === 'maximum')).sort((a, b) => a.energy - b.energy);
  low.forEach((p, k) => (p.label = k < 26 ? String.fromCharCode(65 + k) : `M${k + 1}`));
  ts.forEach((p, k) => (p.label = `TS${k + 1}`));
  return [...low, ...ts];
}


/* ---------- the lowest path between two points ---------- */

export interface PathStep {
  ix: number;
  iy: number;
  frame: number;
  x: number;
  y: number;
  energy: number;
  /** Distance travelled along the path so far, in grid steps (a diagonal step counts √2). */
  along: number;
}

export interface PesPath {
  steps: PathStep[];
  /** The highest point on the way: the barrier of going from the start to the end along this path. */
  top: PathStep;
}

/**
 * The lowest path across the map from one grid point to another: of all the paths through neighbouring points, the
 * one whose highest point is lowest (the pass a reaction goes through), and among those the one that stays lowest
 * on the way. This is the minimum energy path at the resolution of the grid; its highest point sits next to the
 * saddle point between the two valleys.
 */
export function lowestPath(s: Surface, from: [number, number], to: [number, number]): PesPath | null {
  const nx = s.xs.length;
  const ny = s.ys.length;
  const g = s.energy;
  const id = (x: number, y: number) => y * nx + x;
  const [fx, fy] = from;
  const [tx, ty] = to;
  if (g[fy]?.[fx] == null || g[ty]?.[tx] == null) return null;
  const n = nx * ny;
  const peak = new Float64Array(n).fill(Infinity);
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const start = id(fx, fy);
  peak[start] = g[fy][fx]!;
  cost[start] = 0;
  const steps = s.dims === 1 ? RING.filter(([, v]) => v === 0) : RING;
  // the grid is small (a scan is at most a few thousand points), so a plain scan for the next point is fast enough
  for (;;) {
    let best = -1;
    for (let k = 0; k < n; k++)
      if (!done[k] && peak[k] < Infinity && (best < 0 || peak[k] < peak[best] || (peak[k] === peak[best] && cost[k] < cost[best]))) best = k;
    if (best < 0) break;
    done[best] = 1;
    if (best === id(tx, ty)) break;
    const bx = best % nx;
    const by = Math.floor(best / nx);
    for (const [u, v] of steps) {
      const x = bx + u;
      const y = by + v;
      if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
      const e = g[y][x];
      if (e === null) continue;
      const k = id(x, y);
      if (done[k]) continue;
      const p = Math.max(peak[best], e);
      // weighted by the height above the lowest point, so the path keeps to the valley floor
      const c = cost[best] + Math.hypot(u, v) * (e - s.lowest + 1e-4);
      if (p < peak[k] || (p === peak[k] && c < cost[k])) {
        peak[k] = p;
        cost[k] = c;
        prev[k] = best;
      }
    }
  }
  const end = id(tx, ty);
  if (!done[end]) return null;
  const cells: number[] = [];
  for (let k = end; k >= 0; k = prev[k]) cells.unshift(k);
  let along = 0;
  const out: PathStep[] = cells.map((k, i) => {
    const x = k % nx;
    const y = Math.floor(k / nx);
    if (i) {
      const q = cells[i - 1];
      along += Math.hypot(x - (q % nx), y - Math.floor(q / nx));
    }
    return { ix: x, iy: y, frame: s.frame[y][x]!, x: s.xs[x], y: s.ys[y], energy: g[y][x]!, along };
  });
  return { steps: out, top: out.reduce((a, b) => (b.energy > a.energy ? b : a)) };
}

/* ---------- contour lines ---------- */

/**
 * Contour lines of the map at one energy, as segments in grid coordinates (x along `xs`, y along `ys`, in grid
 * steps). Marching squares: each square of four neighbouring points is crossed where the level falls between two of
 * its corners, at the point a straight line between them puts it. Squares with a missing corner are left out.
 */
export function contourSegments(s: Surface, level: number): [number, number, number, number][] {
  const g = s.energy;
  const out: [number, number, number, number][] = [];
  for (let y = 0; y + 1 < s.ys.length; y++)
    for (let x = 0; x + 1 < s.xs.length; x++) {
      const c = [g[y][x], g[y][x + 1], g[y + 1][x + 1], g[y + 1][x]];
      if (c.some((v) => v === null)) continue;
      const v = c as number[];
      const corner = [
        [x, y],
        [x + 1, y],
        [x + 1, y + 1],
        [x, y + 1],
      ];
      const cross: [number, number][] = [];
      for (let k = 0; k < 4; k++) {
        const a = v[k];
        const b = v[(k + 1) % 4];
        if ((a < level) !== (b < level)) {
          const t = (level - a) / (b - a);
          const [ax, ay] = corner[k];
          const [bx, by] = corner[(k + 1) % 4];
          cross.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
        }
      }
      if (cross.length === 2) out.push([cross[0][0], cross[0][1], cross[1][0], cross[1][1]]);
      else if (cross.length === 4) {
        // a saddle inside the square: join the crossings the way the square's middle value says
        const mid = (v[0] + v[1] + v[2] + v[3]) / 4;
        if ((mid < level) === (v[0] < level)) {
          out.push([cross[0][0], cross[0][1], cross[1][0], cross[1][1]], [cross[2][0], cross[2][1], cross[3][0], cross[3][1]]);
        } else {
          out.push([cross[0][0], cross[0][1], cross[3][0], cross[3][1]], [cross[1][0], cross[1][1], cross[2][0], cross[2][1]]);
        }
      }
    }
  return out;
}

/** Round contour spacing (1, 2 or 5 × a power of ten) giving about `count` lines over the range. */
export function contourStep(range: number, count = 12): number {
  if (!(range > 0)) return 1;
  const raw = range / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= raw)!;
}

/** The surface as tab-separated text: a matrix with the first axis across and the second down (or two columns for a curve). */
export function surfaceTable(s: Surface, unit: PesUnit, atoms?: Atom[]): string {
  const u = PES_UNIT_LABEL[unit];
  const val = (e: number | null) => (e === null ? '' : relative(s, e, unit).toFixed(4));
  if (s.dims === 1) return [`${axisName(s.axes[0], atoms)} (${axisUnit(s.axes[0])})\tE (${u}, vs lowest)`, ...s.xs.map((x, i) => `${x.toFixed(4)}\t${val(s.energy[0][i])}`)].join('\n');
  const head = `${axisName(s.axes[1], atoms)} \\ ${axisName(s.axes[0], atoms)}\t${s.xs.map((x) => x.toFixed(4)).join('\t')}`;
  return [head, ...s.ys.map((y, iy) => `${y.toFixed(4)}\t${s.energy[iy].map(val).join('\t')}`)].join('\n');
}
