import { element, isDummySymbol } from './elements';
import type { Molecule } from './molecule';
import { symmetricEigen } from './transform';
import { type Vec3, add, cross, dot, length, normalize, scale, sub } from './vec';

/** A 3×3 matrix, row by row. */
type M3 = [number, number, number, number, number, number, number, number, number];

const apply = (m: M3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const applyT = (m: M3, v: Vec3): Vec3 => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
const mul = (a: M3, b: M3): M3 => {
  const r = new Array(9).fill(0) as M3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const INVERSION: M3 = [-1, 0, 0, 0, -1, 0, 0, 0, -1];

/** Rotation by `angle` (radians) about the unit `axis` (Rodrigues). */
function rotation(axis: Vec3, angle: number): M3 {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
/** Reflection through the plane through the origin with unit normal `n`. */
const reflection = (n: Vec3): M3 => [1 - 2 * n[0] * n[0], -2 * n[0] * n[1], -2 * n[0] * n[2], -2 * n[1] * n[0], 1 - 2 * n[1] * n[1], -2 * n[1] * n[2], -2 * n[2] * n[0], -2 * n[2] * n[1], 1 - 2 * n[2] * n[2]];

export interface SymmetryOperation {
  /** E, Cn (proper rotation), Sn (improper), σ (mirror) or i (inversion). */
  kind: 'E' | 'C' | 'S' | 'sigma' | 'i';
  n?: number;
  /** Rotation axis or mirror-plane normal (unit), in the molecule's frame. */
  axis?: Vec3;
  matrix: M3;
  /** Atom i goes to atom perm[i]. */
  perm: number[];
}

export interface PointGroup {
  /** Schoenflies symbol: C1, Cs, Ci, Cn, Cnv, Cnh, Dn, Dnh, Dnd, S2n, T, Td, Th, O, Oh, I, Ih, C∞v, D∞h, or K for one atom. */
  name: string;
  /** Centre of mass, through which every element passes. */
  center: Vec3;
  /** The principal axis (highest-order rotation axis), when there is one. */
  axis?: Vec3;
  /** Every operation found (identity included), each mapping the molecule onto itself within the tolerance. */
  operations: SymmetryOperation[];
  linear: boolean;
}

interface Frame {
  pos: Vec3[];
  el: string[];
  center: Vec3;
  tol: number;
}

/** Atom i → atom perm[i] under `m`, each atom matched to a different one of the same element within `tol`; null if not. */
function permutation(f: Frame, m: M3, subset?: number[]): number[] | null {
  const idx = subset ?? f.pos.map((_, i) => i);
  const used = new Set<number>();
  const perm: number[] = [];
  for (const i of idx) {
    const p = apply(m, f.pos[i]);
    let best = -1;
    let bestD = f.tol;
    for (let j = 0; j < f.pos.length; j++) {
      if (used.has(j) || f.el[j] !== f.el[i]) continue;
      const d = length(sub(p, f.pos[j]));
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best < 0) return null;
    used.add(best);
    perm[i] = best;
  }
  return perm;
}

/** Unit vectors with a canonical sign, without near-duplicates (parallel or antiparallel). */
function uniqueDirections(list: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const v of list) {
    const l = length(v);
    if (l < 1e-6) continue;
    let u = scale(v, 1 / l);
    const k = Math.abs(u[0]) > 1e-6 ? 0 : Math.abs(u[1]) > 1e-6 ? 1 : 2;
    if (u[k] < 0) u = scale(u, -1);
    if (!out.some((o) => Math.abs(dot(o, u)) > 0.9995)) out.push(u);
  }
  return out;
}

/**
 * Find the point group of a molecule, GaussView style: every rotation axis, mirror plane, inversion centre and
 * improper axis that maps the atoms onto atoms of the same element within `tolerance` Å.
 * Dummy atoms (X, Bq) are left out.
 */
export function pointGroup(mol: Molecule, tolerance = 0.05): PointGroup {
  const atoms = mol.atoms.map((a, i) => ({ a, i })).filter(({ a }) => !isDummySymbol(a.element));
  const masses = atoms.map(({ a }) => element(a.element)?.mass ?? 1);
  const total = masses.reduce((s, m) => s + m, 0) || 1;
  let center: Vec3 = [0, 0, 0];
  atoms.forEach(({ a }, k) => (center = add(center, scale(a.position, masses[k] / total))));
  const f: Frame = { pos: atoms.map(({ a }) => sub(a.position, center)), el: atoms.map(({ a }) => a.element), center, tol: tolerance };
  const back = (perm: number[]) => {
    // operations act on the full atom list: dummy atoms stay put
    const full = mol.atoms.map((_, i) => i);
    perm.forEach((j, k) => (full[atoms[k].i] = atoms[j].i));
    return full;
  };
  const identity: SymmetryOperation = { kind: 'E', matrix: IDENTITY, perm: mol.atoms.map((_, i) => i) };
  if (atoms.length <= 1) return { name: atoms.length ? 'K' : 'C1', center, operations: [identity], linear: false };

  // inertia tensor: principal axes, and whether the molecule is linear
  const I = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  f.pos.forEach((p, k) => {
    const m = masses[k];
    const r2 = dot(p, p);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) I[a][b] += m * ((a === b ? r2 : 0) - p[a] * p[b]);
  });
  const eig = symmetricEigen(I);
  const principal = eig.vectors;
  // a linear molecule lies along the axis of the smallest moment (eigenvalues come largest first)
  const along = principal[2];
  const linear = f.pos.every((p) => length(cross(p, along)) < tolerance);

  const ops: SymmetryOperation[] = [identity];
  const tryOp = (kind: SymmetryOperation['kind'], matrix: M3, axis?: Vec3, n?: number) => {
    const perm = permutation(f, matrix);
    if (!perm) return false;
    ops.push({ kind, matrix, axis, n, perm: back(perm) });
    return true;
  };
  const hasInversion = tryOp('i', INVERSION);
  if (linear) {
    return { name: hasInversion ? 'D∞h' : 'C∞v', center, axis: normalize(along), operations: ops, linear: true };
  }

  // candidate directions from the smallest set of symmetry-equivalent-looking atoms (same element, same distance)
  const byDistance = f.pos
    .map((p, k) => ({ k, r: length(p) }))
    .filter((x) => x.r >= tolerance)
    .sort((a, b) => f.el[a.k].localeCompare(f.el[b.k]) || a.r - b.r);
  const shells: number[][] = [];
  byDistance.forEach((x, j) => {
    const prev = byDistance[j - 1];
    if (prev && f.el[prev.k] === f.el[x.k] && x.r - prev.r < tolerance) shells[shells.length - 1].push(x.k);
    else shells.push([x.k]);
  });
  const sorted = [...shells].sort((a, b) => a.length - b.length);
  const seeds = sorted.filter((s) => s.length >= 2).slice(0, 2).concat(sorted.filter((s) => s.length === 1).slice(0, 2)).flat();
  const shellAtoms = [...new Set(seeds.length ? seeds : f.pos.map((_, k) => k))].slice(0, 40);
  const cand: Vec3[] = [...principal];
  for (const a of shellAtoms) cand.push(f.pos[a]);
  for (let x = 0; x < shellAtoms.length; x++)
    for (let y = x + 1; y < shellAtoms.length; y++) {
      const p = f.pos[shellAtoms[x]];
      const q = f.pos[shellAtoms[y]];
      cand.push(add(p, q), sub(p, q), cross(p, q));
    }
  const dirs = uniqueDirections(cand);
  // cheap test on a few atoms first, then the whole molecule
  const quick = shellAtoms.slice(0, 8);
  const maps = (m: M3) => !!permutation(f, m, quick) && !!permutation(f, m);

  const axes: { axis: Vec3; orders: number[] }[] = [];
  for (const d of dirs) {
    const orders: number[] = [];
    for (let n = 2; n <= 8; n++) if (maps(rotation(d, (2 * Math.PI) / n))) orders.push(n);
    if (orders.length) axes.push({ axis: d, orders });
  }
  const planes: Vec3[] = dirs.filter((d) => maps(reflection(d)));
  const maxOrder = (a: { orders: number[] }) => Math.max(...a.orders);

  // record every operation that was found (rotations C_n^k for each axis, mirrors), without duplicates
  const seen: M3[] = [IDENTITY, ...(hasInversion ? [INVERSION] : [])];
  const fresh = (m: M3) => {
    if (seen.some((s) => s.every((v, k) => Math.abs(v - m[k]) < 1e-3))) return false;
    seen.push(m);
    return true;
  };
  for (const { axis, orders } of axes) {
    const n = maxOrder({ orders });
    for (let k = 1; k < n; k++) {
      const m = rotation(axis, (2 * Math.PI * k) / n);
      if (fresh(m)) tryOp('C', m, axis, n / gcd(n, k));
    }
  }
  for (const p of planes) {
    const m = reflection(p);
    if (fresh(m)) tryOp('sigma', m, p);
  }

  /** S_n^k for odd k about `axis`, each kept if it maps the molecule (even powers are rotations, already there). */
  const improper = (axis: Vec3, n: number) => {
    for (let k = 1; k < n; k += 2) {
      const m = mul(reflection(axis), rotation(axis, (2 * Math.PI * k) / n));
      if (!seen.some((x) => x.every((v, j) => Math.abs(v - m[j]) < 1e-3)) && maps(m) && fresh(m)) tryOp('S', m, axis, n / gcd(n, k));
    }
  };

  const high = axes.filter((a) => maxOrder(a) >= 3);
  let name: string;
  let main: Vec3 | undefined;
  if (high.length >= 2) {
    // cubic groups: several 3-fold axes
    const has5 = axes.some((a) => a.orders.includes(5));
    const has4 = axes.some((a) => a.orders.includes(4));
    const base = has5 ? 'I' : has4 ? 'O' : 'T';
    name = hasInversion ? `${base}h` : base === 'T' && planes.length ? 'Td' : base;
    main = (has5 ? axes.find((a) => a.orders.includes(5)) : has4 ? axes.find((a) => a.orders.includes(4)) : high[0])?.axis;
    // improper rotations of the cubic groups: S4 on the 2-fold axes, S6 on the 3-fold, S10 on the 5-fold
    for (const { axis, orders } of axes) for (const n of [4, 6, 10]) if (orders.includes(n / 2)) improper(axis, n);
  } else if (!axes.length) {
    name = planes.length ? 'Cs' : hasInversion ? 'Ci' : 'C1';
  } else {
    // the main axis: highest order; among equal ones (D2), the one along a principal axis with a unique moment
    const n = Math.max(...axes.map(maxOrder));
    const describe = (axis: Vec3) => ({
      axis,
      perpC2: axes.filter((b) => b.axis !== axis && b.orders.includes(2) && Math.abs(dot(b.axis, axis)) < 0.02).length,
      sigmaH: planes.some((p) => Math.abs(dot(p, axis)) > 0.98),
      sigmaV: planes.filter((p) => Math.abs(dot(p, axis)) < 0.02).length,
      s2n: maps(mul(reflection(axis), rotation(axis, Math.PI / n))),
    });
    // among equally high axes (the three C2 of D2, D2h, D2d), the main one has the most elements about it
    const score = (d: ReturnType<typeof describe>) => d.sigmaV + (d.sigmaH ? 3 : 0) + (d.s2n ? 2 : 0);
    const { perpC2, sigmaH, sigmaV, s2n, axis: best } = axes
      .filter((a) => maxOrder(a) === n)
      .map((a) => describe(a.axis))
      .reduce((x, y) => (score(y) > score(x) ? y : x));
    main = best;
    if (s2n) improper(main, 2 * n);
    if (perpC2 >= n) name = sigmaH ? `D${n}h` : sigmaV >= n ? `D${n}d` : `D${n}`;
    else if (sigmaH) name = `C${n}h`;
    else if (sigmaV >= n) name = `C${n}v`;
    else if (s2n) name = `S${2 * n}`;
    else name = `C${n}`;
  }
  close(ops);
  return { name, center, axis: main, operations: ops, linear: false };
}

/** What kind of operation a matrix is (proper or improper rotation, mirror, inversion) and its order. */
function classify(m: M3): Pick<SymmetryOperation, 'kind' | 'n'> {
  const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  const tr = m[0] + m[4] + m[8];
  const order = (cos: number) => {
    const theta = Math.acos(Math.max(-1, Math.min(1, cos)));
    return theta < 1e-3 ? 1 : Math.round((2 * Math.PI) / theta);
  };
  if (det > 0) return tr > 2.999 ? { kind: 'E' } : { kind: 'C', n: order((tr - 1) / 2) };
  if (tr < -2.999) return { kind: 'i' };
  const n = order((tr + 1) / 2);
  return n === 1 ? { kind: 'sigma' } : { kind: 'S', n };
}

/**
 * Complete the operations to the whole group: products of symmetry operations are symmetry operations too
 * (σh·C6 = S6, and so on). Atom permutations compose the same way. At most 120 operations (Ih).
 */
function close(ops: SymmetryOperation[]) {
  const near = (a: M3, b: M3) => a.every((v, k) => Math.abs(v - b[k]) < 0.05);
  for (let grew = true; grew && ops.length < 120; ) {
    grew = false;
    const n = ops.length;
    for (let x = 0; x < n && ops.length < 120; x++)
      for (let y = 0; y < n && ops.length < 120; y++) {
        const m = mul(ops[x].matrix, ops[y].matrix);
        if (ops.some((o) => near(o.matrix, m))) continue;
        const px = ops[x].perm;
        const py = ops[y].perm;
        ops.push({ ...classify(m), matrix: m, perm: py.map((j) => px[j]) });
        grew = true;
      }
  }
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

/**
 * Make the structure exactly symmetric: each atom moved to the average of where the group's operations put its
 * partners (GaussView's Symmetrize). Linear molecules are straightened onto their axis. Returns the new molecule
 * and its point group, found again at a tight tolerance.
 */
export function symmetrize(mol: Molecule, tolerance = 0.05): { mol: Molecule; group: PointGroup } {
  const g = pointGroup(mol, tolerance);
  const c = g.center;
  const rel = mol.atoms.map((a) => sub(a.position, c));
  let next: Vec3[];
  if (g.linear && g.axis) {
    const u = g.axis;
    next = rel.map((p) => scale(u, dot(p, u)));
    if (g.name === 'D∞h') {
      const inv = g.operations.find((o) => o.kind === 'i');
      if (inv) next = next.map((p, i) => scale(sub(p, next[inv.perm[i]]), 0.5));
    }
  } else {
    next = rel;
    for (let pass = 0; pass < 3; pass++) {
      const cur = next;
      next = cur.map((_, i) => {
        if (isDummySymbol(mol.atoms[i].element)) return cur[i];
        let s: Vec3 = [0, 0, 0];
        for (const o of g.operations) s = add(s, applyT(o.matrix, cur[o.perm[i]]));
        return scale(s, 1 / g.operations.length);
      });
    }
  }
  const out: Molecule = { ...mol, atoms: mol.atoms.map((a, i) => (isDummySymbol(a.element) ? a : { ...a, position: add(next[i], c) })) };
  return { mol: out, group: pointGroup(out, Math.min(tolerance, 0.01)) };
}
