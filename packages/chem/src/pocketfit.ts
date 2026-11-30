import { type Molecule, type Vec3, atomLabel, formula, isBiomolecule, isDummySymbol, residueLabel, residueOf } from '@clausto/core';
import { lbfgs } from './lbfgs';
import { uffEnergy, uffSetup } from './uff';

/**
 * The broom for a ligand in a protein pocket. Only the ligand (and, when asked, the side chains around it) moves;
 * the rest of the protein stays where the crystal structure put it but still pushes and pulls on the ligand.
 *
 * The ligand–protein interaction is an empirical score in the style of AutoDock Vina (Trott & Olson 2010), with its
 * weights but a shorter range (see CUT), so the number ranks poses rather than predicting an affinity:
 * two attractive Gaussians, a repulsion for overlapping atoms, a hydrophobic term and a hydrogen-bond term, all on
 * the surface distance d = r − R_i − R_j of heavy atoms (X-Score radii). Metal ions pair with acceptors like
 * hydrogen-bond donors. The ligand's own shape (and the side chains') uses UFF, so bonds and angles stay right.
 *
 * Steps: a rigid-body Monte Carlo search of positions and orientations near the site on precomputed score grids
 * (skipped for a ligand bonded to the protein), then an L-BFGS relaxation of the best pose and of the starting pose
 * with everything that may move free. The starting pose is kept unless the search finds one clearly better.
 */

const W_G1 = -0.0356;
const W_G2 = -0.00516;
const W_REP = 0.84;
const W_HYD = -0.0351;
const W_HB = -0.587;
/**
 * Interactions are cut off at 6 Å (Vina uses 8), with the last half Å switched off smoothly. Tried both ways on the
 * two sample structures: with 8 Å the long tail of the second Gaussian pulls a small ligand out onto the protein
 * surface (its centre ended 3.4–3.9 Å from the crystal position), while 6 Å puts it back in the pocket (1–2 Å).
 * The score is therefore for comparing poses of one ligand in one pocket, not an estimate of binding affinity.
 */
const CUT = 6;
const TABLE_STEP = 0.01;

const XS_RADIUS: Record<string, number> = { C: 1.9, N: 1.8, O: 1.7, S: 2.0, P: 2.1, F: 1.5, Cl: 1.8, Br: 2.0, I: 2.2, Se: 2.1, B: 1.9, Si: 2.2 };
const ORGANIC = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I', 'Se']);
const HALOGEN = new Set(['F', 'Cl', 'Br', 'I']);

/** Hydrogen-bond roles of protein atoms (heavy atoms; D donor, A acceptor). */
const ROLES: Record<string, Record<string, string>> = {
  '*': { N: 'D', O: 'A', OXT: 'A', OT1: 'A', OT2: 'A' },
  PRO: { N: '' },
  SER: { OG: 'DA' },
  THR: { OG1: 'DA' },
  TYR: { OH: 'DA' },
  ASN: { OD1: 'A', ND2: 'D' },
  GLN: { OE1: 'A', NE2: 'D' },
  ASP: { OD1: 'A', OD2: 'A' },
  GLU: { OE1: 'A', OE2: 'A' },
  ASH: { OD1: 'A', OD2: 'DA' },
  GLH: { OE1: 'A', OE2: 'DA' },
  LYS: { NZ: 'D' },
  LYN: { NZ: 'DA' },
  ARG: { NE: 'D', NH1: 'D', NH2: 'D' },
  HIS: { ND1: 'DA', NE2: 'DA' },
  HID: { ND1: 'D', NE2: 'A' },
  HSD: { ND1: 'D', NE2: 'A' },
  HIE: { ND1: 'A', NE2: 'D' },
  HSE: { ND1: 'A', NE2: 'D' },
  HIP: { ND1: 'D', NE2: 'D' },
  HSP: { ND1: 'D', NE2: 'D' },
  TRP: { NE1: 'D' },
};
const WATERS = new Set(['HOH', 'WAT', 'H2O', 'DOD', 'SOL', 'TIP', 'TIP3', 'T3P', 'SPC']);
const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'OXT', 'H', 'HA', 'HA2', 'HA3', 'H1', 'H2', 'H3', 'HN']);

/** An atom's kind for the score. h: 0 heavy atom, 1 hydrogen on carbon, 2 polar hydrogen (they only repel). */
interface XsClass {
  R: number;
  hyd: boolean;
  don: boolean;
  acc: boolean;
  h: 0 | 1 | 2;
}
const classKey = (c: XsClass) => `${c.R}|${+c.hyd}|${+c.don}|${+c.acc}|${c.h}`;

/** Score of one pair at distance r (a moving atom of class a against an atom of class b). */
function pairScore(r: number, a: XsClass, b: XsClass): number {
  if (a.h && b.h) return 0;
  const d = r - a.R - b.R;
  if (a.h || b.h) return d < 0 ? W_REP * d * d : 0;
  let e = W_G1 * Math.exp(-((d / 0.5) ** 2)) + W_G2 * Math.exp(-(((d - 3) / 2) ** 2));
  if (d < 0) e += W_REP * d * d;
  if (a.hyd && b.hyd) e += W_HYD * (d < 0.5 ? 1 : d < 1.5 ? 1.5 - d : 0);
  if ((a.don && b.acc) || (a.acc && b.don)) e += W_HB * (d < -0.7 ? 1 : d < 0 ? -d / 0.7 : 0);
  return e;
}

/** Pair scores tabulated against r (value and slope), switched off smoothly over the last half Å. */
class Tables {
  private cache = new Map<string, { v: Float32Array; s: Float32Array }>();
  get(a: XsClass, b: XsClass) {
    const key = `${classKey(a)}/${classKey(b)}`;
    let t = this.cache.get(key);
    if (!t) {
      const n = Math.ceil(CUT / TABLE_STEP) + 2;
      const v = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const r = k * TABLE_STEP;
        const u = Math.min(1, Math.max(0, (r - (CUT - 0.5)) / 0.5));
        v[k] = r >= CUT ? 0 : pairScore(Math.max(r, 0.5), a, b) * (1 - u * u * (3 - 2 * u));
      }
      const s = new Float32Array(n);
      for (let k = 0; k < n - 1; k++) s[k] = (v[k + 1] - v[k]) / TABLE_STEP;
      t = { v, s };
      this.cache.set(key, t);
    }
    return t;
  }
}

export interface PocketFitOptions {
  /** The atoms to fit (a ligand, an added molecule). */
  moving: number[];
  /** Let the side chains of residues within 4.5 Å of the ligand move too. */
  flexibleSideChains?: boolean;
  /** Where the pocket is (default: the centroid of the moving atoms). */
  center?: Vec3;
  /** How far the ligand's centre may go from the pocket centre in the search, Å. */
  maxShift?: number;
  /**
   * Search for a new pose: true always, false never; by default only when the ligand starts in a poor spot (bumping
   * into the protein or barely touching it), so a crystal pose is tidied in place rather than moved.
   */
  search?: boolean;
  /** Random starting orientations for the search. */
  starts?: number;
  seed?: number;
}

export interface PocketFitResult {
  /** New positions of all atoms (only the moved ones differ). */
  positions: Vec3[];
  ligand: number[];
  /** Atoms of side chains that moved. */
  sideChainAtoms: number[];
  sideChains: string[];
  /** Vina-style score (kcal/mol, lower is better) of the starting and the final pose. */
  scoreBefore: number;
  scoreAfter: number;
  hbonds: { ligand: number; partner: number; distance: number }[];
  /** Residues with a heavy atom within 4 Å of the ligand. */
  contacts: string[];
  clashes: number;
  /** RMSD of the ligand's heavy atoms from where it started, Å. */
  shift: number;
  /** A pose search ran (never for a ligand bonded to the protein or with frozen atoms). */
  searched: boolean;
  /** The search found a clearly better pose and the ligand moved there. */
  newPose: boolean;
  /** The residue the ligand is bonded to, when it is. */
  bondedTo?: string;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Quat = [number, number, number, number];
const qmul = (a: Quat, b: Quat): Quat => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
function qaxis(axis: Vec3, angle: number): Quat {
  const l = Math.hypot(...axis) || 1;
  const s = Math.sin(angle / 2) / l;
  return [Math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s];
}
function qrandom(rand: () => number): Quat {
  const [u1, u2, u3] = [rand(), rand(), rand()];
  const a = Math.sqrt(1 - u1);
  const b = Math.sqrt(u1);
  return [a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)];
}
function qmatrix(q: Quat): number[] {
  const [w, x, y, z] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

export function pocketFit(mol: Molecule, opts: PocketFitOptions): PocketFitResult | null {
  const n = mol.atoms.length;
  const pos = mol.atoms.map((a) => a.position);
  const adj: number[][] = mol.atoms.map(() => []);
  const orderSum = new Float32Array(n);
  for (const b of mol.bonds) {
    adj[b.a].push(b.b);
    adj[b.b].push(b.a);
    const o = b.order === 'dative' ? 0 : b.order;
    orderSum[b.a] += o;
    orderSum[b.b] += o;
  }
  const ligand = [...new Set(opts.moving)].filter((i) => i < n && !isDummySymbol(mol.atoms[i].element)).sort((a, b) => a - b);
  if (!ligand.length) return null;
  const inLigand = new Uint8Array(n);
  for (const i of ligand) inLigand[i] = 1;
  const heavy = (i: number) => mol.atoms[i].element !== 'H' && !isDummySymbol(mol.atoms[i].element);
  const ligandHeavy = ligand.filter(heavy);
  if (!ligandHeavy.length) return null;

  // --- atom classes -------------------------------------------------------------------------------------------
  const anyH = (atoms: number[]) => atoms.some((i) => mol.atoms[i].element === 'H');
  const unitedLigand = !anyH(ligand);
  const classOf = new Map<number, XsClass | null>();
  const classify = (i: number): XsClass | null => {
    const hit = classOf.get(i);
    if (hit !== undefined) return hit;
    const a = mol.atoms[i];
    const el = a.element;
    let c: XsClass | null;
    if (isDummySymbol(el)) c = null;
    else if (el === 'H') {
      const p = adj[i][0];
      const polar = p !== undefined && ['N', 'O', 'S'].includes(mol.atoms[p].element);
      c = { R: polar ? 0.4 : 1.0, hyd: false, don: false, acc: false, h: polar ? 2 : 1 };
    } else if (!ORGANIC.has(el)) c = { R: 1.2, hyd: false, don: true, acc: false, h: 0 };
    else {
      const R = XS_RADIUS[el] ?? 1.9;
      const nb = adj[i];
      const hasH = nb.some((j) => mol.atoms[j].element === 'H');
      let hyd = false;
      let don = false;
      let acc = false;
      if (el === 'C') hyd = nb.every((j) => ['C', 'H'].includes(mol.atoms[j].element) || isDummySymbol(mol.atoms[j].element));
      else if (HALOGEN.has(el)) hyd = true;
      else if (el === 'N' || el === 'O') {
        const g = residueOf(mol, i);
        const rname = g?.res.name.toUpperCase() ?? '';
        const role = g && WATERS.has(rname) ? 'DA' : g?.kind === 'protein' ? (ROLES[rname]?.[a.name ?? ''] ?? ROLES['*'][a.name ?? '']) : undefined;
        if (role !== undefined) {
          don = role.includes('D');
          acc = role.includes('A');
        } else {
          const heavyNb = nb.filter((j) => mol.atoms[j].element !== 'H');
          const sum = orderSum[i];
          const united = g ? !anyH(g.atoms) : unitedLigand;
          if (el === 'O') {
            acc = true;
            don = hasH || (united && heavyNb.length === 1 && sum <= 1 && !['P', 'S'].includes(mol.atoms[heavyNb[0]].element));
          } else {
            acc = !hasH && nb.length <= 2 && sum < 4;
            don = hasH || (united && sum + 0.01 < 3 && heavyNb.length < 3);
          }
        }
        if (hasH && (el === 'N' || el === 'O')) don = true;
      }
      c = { R, hyd, don, acc, h: 0 };
    }
    classOf.set(i, c);
    return c;
  };

  // --- what moves, what is around ---------------------------------------------------------------------------
  const ligandCenter = (): Vec3 => {
    const c: Vec3 = [0, 0, 0];
    for (const i of ligandHeavy) for (let k = 0; k < 3; k++) c[k] += pos[i][k] / ligandHeavy.length;
    return c;
  };
  const start = ligandCenter();
  const center = opts.center ?? start;
  const radius = Math.max(...ligand.map((i) => Math.hypot(pos[i][0] - start[0], pos[i][1] - start[1], pos[i][2] - start[2])));
  const maxShift = opts.maxShift ?? 3;
  const bonded = ligand.flatMap((i) => adj[i].filter((j) => !inLigand[j]));
  const frozenLigand = ligand.some((i) => mol.atoms[i].frozen);
  const canSearch = !bonded.length && !frozenLigand && ligandHeavy.length <= 150;
  const reach = radius + Math.max(maxShift, Math.hypot(center[0] - start[0], center[1] - start[1], center[2] - start[2])) + CUT + 2;
  /** Atoms that take part: shown, heavy (the score is united-atom), within reach of the site. */
  const around: number[] = [];
  for (let j = 0; j < n; j++) {
    if (inLigand[j] || mol.atoms[j].hidden || isDummySymbol(mol.atoms[j].element)) continue;
    const p = pos[j];
    if (Math.abs(p[0] - center[0]) > reach || Math.abs(p[1] - center[1]) > reach || Math.abs(p[2] - center[2]) > reach) continue;
    around.push(j);
  }
  /** For a ligand bonded to the protein: protein atoms within three bonds of a ligand atom are not scored against it. */
  const closeBonded = new Map<number, Set<number>>();
  if (bonded.length)
    for (const i of ligand) {
      const seen = new Set([i]);
      let front = [i];
      for (let d = 0; d < 3; d++) {
        const next: number[] = [];
        for (const k of front) for (const j of adj[k]) if (!seen.has(j)) (seen.add(j), next.push(j));
        front = next;
      }
      closeBonded.set(i, seen);
    }
  const tables = new Tables();
  const ligClasses = ligand.map((i) => classify(i)!);

  // --- score of the ligand alone against a fixed surrounding (used for reports and the search) ------------------
  const envHeavy = around.filter((j) => heavy(j) && classify(j));
  const scoreAt = (lp: Vec3[], envPos: (j: number) => Vec3 = (j) => pos[j]) => {
    let e = 0;
    for (let k = 0; k < ligand.length; k++) {
      const a = ligClasses[k];
      const p = lp[k];
      const skip = closeBonded.get(ligand[k]);
      for (const j of envHeavy) {
        if (skip?.has(j)) continue;
        const q = envPos(j);
        const r = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (r >= CUT) continue;
        const t = tables.get(a, classify(j)!);
        const u = r / TABLE_STEP;
        const m = Math.floor(u);
        e += t.v[m] + (t.v[m + 1] - t.v[m]) * (u - m);
      }
    }
    return e;
  };
  // rotatable bonds, for the Vina-style normalisation of the score
  const rotors = (() => {
    let count = 0;
    const heavyNb = (i: number) => adj[i].filter((j) => heavy(j)).length;
    for (const b of mol.bonds) {
      if (!inLigand[b.a] || !inLigand[b.b] || b.order !== 1 || !heavy(b.a) || !heavy(b.b)) continue;
      if (heavyNb(b.a) < 2 || heavyNb(b.b) < 2) continue;
      // in a ring? (is b.b reachable from b.a without this bond)
      const seen = new Set([b.a]);
      const stack = [b.a];
      let ring = false;
      while (stack.length && !ring) {
        const i = stack.pop()!;
        for (const j of adj[i]) {
          if ((i === b.a && j === b.b) || !inLigand[j] || seen.has(j)) continue;
          if (j === b.b) ring = true;
          seen.add(j);
          stack.push(j);
        }
      }
      if (!ring) count++;
    }
    return count;
  })();
  const norm = (e: number) => e / (1 + 0.0585 * rotors);
  const startPose = ligand.map((i) => [...pos[i]] as Vec3);
  const rawBefore = scoreAt(startPose);
  const scoreBefore = norm(rawBefore);
  const searched = canSearch && (opts.search ?? rawBefore > -1);

  // --- rigid-body search on grids ----------------------------------------------------------------------------
  const ref = ligand.map((i) => [pos[i][0] - start[0], pos[i][1] - start[1], pos[i][2] - start[2]] as Vec3);
  type Pose = { p: Vec3; q: Quat; e: number };
  let best: Pose | null = null;
  if (searched) {
    const half = radius + maxShift + 1.5;
    const h = 0.5;
    const N = Math.ceil((2 * half) / h) + 1;
    const origin: Vec3 = [center[0] - half, center[1] - half, center[2] - half];
    const keys = [...new Set(ligClasses.map(classKey))];
    const gridOf = new Map<string, Float32Array>();
    const classByKey = new Map(ligClasses.map((c) => [classKey(c), c]));
    for (const k of keys) gridOf.set(k, new Float32Array(N * N * N));
    for (const j of envHeavy) {
      const q = pos[j];
      const cj = classify(j)!;
      const lo = [0, 1, 2].map((d) => Math.max(0, Math.ceil((q[d] - CUT - origin[d]) / h)));
      const hi = [0, 1, 2].map((d) => Math.min(N - 1, Math.floor((q[d] + CUT - origin[d]) / h)));
      if (lo.some((v, d) => v > hi[d])) continue;
      const tabs = keys.map((k) => ({ g: gridOf.get(k)!, t: tables.get(classByKey.get(k)!, cj) }));
      for (let x = lo[0]; x <= hi[0]; x++) {
        const dx = origin[0] + x * h - q[0];
        for (let y = lo[1]; y <= hi[1]; y++) {
          const dy = origin[1] + y * h - q[1];
          const dxy = dx * dx + dy * dy;
          if (dxy >= CUT * CUT) continue;
          const row = (x * N + y) * N;
          for (let z = lo[2]; z <= hi[2]; z++) {
            const dz = origin[2] + z * h - q[2];
            const r2 = dxy + dz * dz;
            if (r2 >= CUT * CUT) continue;
            const u = Math.sqrt(r2) / TABLE_STEP;
            const m = Math.floor(u);
            const f = u - m;
            for (const { g, t } of tabs) g[row + z] += t.v[m] + (t.v[m + 1] - t.v[m]) * f;
          }
        }
      }
    }
    const grids = ligClasses.map((c) => gridOf.get(classKey(c))!);
    /** Trilinear sample of a grid with its gradient; outside the box, a wall. */
    const sample = (g: Float32Array, p: Vec3, grad: number[]) => {
      let wall = 0;
      const u = [0, 0, 0];
      for (let d = 0; d < 3; d++) {
        let v = (p[d] - origin[d]) / h;
        const max = N - 1.0001;
        if (v < 0) {
          wall += v * v;
          grad[d] = 2 * v * h;
          v = 0;
        } else if (v > max) {
          wall += (v - max) ** 2;
          grad[d] = 2 * (v - max) * h;
          v = max;
        } else grad[d] = 0;
        u[d] = v;
      }
      const ix = Math.floor(u[0]);
      const iy = Math.floor(u[1]);
      const iz = Math.floor(u[2]);
      const fx = u[0] - ix;
      const fy = u[1] - iy;
      const fz = u[2] - iz;
      const at = (a: number, b: number, c: number) => g[((ix + a) * N + iy + b) * N + iz + c];
      const c000 = at(0, 0, 0), c001 = at(0, 0, 1), c010 = at(0, 1, 0), c011 = at(0, 1, 1);
      const c100 = at(1, 0, 0), c101 = at(1, 0, 1), c110 = at(1, 1, 0), c111 = at(1, 1, 1);
      const c00 = c000 + (c001 - c000) * fz, c01 = c010 + (c011 - c010) * fz, c10 = c100 + (c101 - c100) * fz, c11 = c110 + (c111 - c110) * fz;
      const c0 = c00 + (c01 - c00) * fy, c1 = c10 + (c11 - c10) * fy;
      const gx = (c1 - c0) / h;
      const gy = ((c01 - c00) * (1 - fx) + (c11 - c10) * fx) / h;
      const dz0 = (c001 - c000) * (1 - fy) + (c011 - c010) * fy;
      const dz1 = (c101 - c100) * (1 - fy) + (c111 - c110) * fy;
      const gz = (dz0 * (1 - fx) + dz1 * fx) / h;
      grad[0] = grad[0] / (h * h) + gx;
      grad[1] = grad[1] / (h * h) + gy;
      grad[2] = grad[2] / (h * h) + gz;
      return c0 + (c1 - c0) * fx + wall;
    };
    const grad = [0, 0, 0];
    const evalPose = (pose: { p: Vec3; q: Quat }, force?: number[], torque?: number[]) => {
      const M = qmatrix(pose.q);
      let e = 0;
      if (force) force.fill(0);
      if (torque) torque.fill(0);
      for (let k = 0; k < ligand.length; k++) {
        const r = ref[k];
        const ox = M[0] * r[0] + M[1] * r[1] + M[2] * r[2];
        const oy = M[3] * r[0] + M[4] * r[1] + M[5] * r[2];
        const oz = M[6] * r[0] + M[7] * r[1] + M[8] * r[2];
        e += sample(grids[k], [pose.p[0] + ox, pose.p[1] + oy, pose.p[2] + oz], grad);
        if (force && torque) {
          force[0] += grad[0];
          force[1] += grad[1];
          force[2] += grad[2];
          torque[0] += oy * grad[2] - oz * grad[1];
          torque[1] += oz * grad[0] - ox * grad[2];
          torque[2] += ox * grad[1] - oy * grad[0];
        }
      }
      // keep the ligand's centre near the pocket
      const off = [pose.p[0] - center[0], pose.p[1] - center[1], pose.p[2] - center[2]];
      const dist = Math.hypot(off[0], off[1], off[2]);
      if (dist > maxShift) {
        e += (dist - maxShift) ** 2;
        if (force) for (let d = 0; d < 3; d++) force[d] += (2 * (dist - maxShift) * off[d]) / dist;
      }
      return e;
    };
    const rg = Math.max(1, radius);
    const force = [0, 0, 0];
    const torque = [0, 0, 0];
    /** Downhill in position and orientation, with steps that grow while they work. */
    const relaxRigid = (pose: { p: Vec3; q: Quat }, iters = 30): Pose => {
      let cur = { p: [...pose.p] as Vec3, q: pose.q };
      let e = evalPose(cur, force, torque);
      let step = 0.3;
      for (let it = 0; it < iters && step > 0.005; it++) {
        const fl = Math.hypot(force[0], force[1], force[2]);
        const tl = Math.hypot(torque[0], torque[1], torque[2]) / rg;
        const sum = fl + tl || 1;
        const p: Vec3 = [cur.p[0] - (step * force[0]) / sum, cur.p[1] - (step * force[1]) / sum, cur.p[2] - (step * force[2]) / sum];
        const q = tl > 1e-9 ? qmul(qaxis([-torque[0], -torque[1], -torque[2]], ((step * tl) / sum) / rg), cur.q) : cur.q;
        const f2 = [0, 0, 0];
        const t2 = [0, 0, 0];
        const en = evalPose({ p, q }, f2, t2);
        if (en < e) {
          cur = { p, q };
          e = en;
          force.splice(0, 3, ...f2);
          torque.splice(0, 3, ...t2);
          step = Math.min(1, step * 1.4);
        } else step *= 0.4;
      }
      return { ...cur, e };
    };
    const rand = rng(opts.seed ?? 7);
    const starts = opts.starts ?? 40;
    const steps = 120;
    const identity: Quat = [1, 0, 0, 0];
    for (let s = 0; s < starts; s++) {
      let pose: { p: Vec3; q: Quat };
      if (s === 0) pose = { p: [...start], q: identity };
      else if (s === 1) pose = { p: [...center], q: identity };
      else {
        const dir: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
        const l = Math.hypot(...dir) || 1;
        const r = Math.cbrt(rand()) * Math.min(1.5, maxShift);
        pose = { p: [center[0] + (dir[0] / l) * r, center[1] + (dir[1] / l) * r, center[2] + (dir[2] / l) * r], q: qrandom(rand) };
      }
      let cur = relaxRigid(pose);
      if (!best || cur.e < best.e) best = cur;
      for (let k = 0; k < steps; k++) {
        let cand: { p: Vec3; q: Quat };
        if (rand() < 0.5) {
          const dir: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
          const l = Math.hypot(...dir) || 1;
          const amount = 0.3 + rand() * 1.2;
          cand = { p: [cur.p[0] + (dir[0] / l) * amount, cur.p[1] + (dir[1] / l) * amount, cur.p[2] + (dir[2] / l) * amount], q: cur.q };
        } else {
          const axis: Vec3 = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
          cand = { p: cur.p, q: qmul(qaxis(axis, ((0.3 + rand() * 1.2) / rg) * (rand() < 0.5 ? 1 : -1)), cur.q) };
        }
        const next = relaxRigid(cand, 20);
        if (next.e < cur.e || rand() < Math.exp(-(next.e - cur.e) / 1.2)) cur = next;
        if (cur.e < best.e) best = cur;
      }
    }
  }
  const placed = (pose: { p: Vec3; q: Quat }) => {
    const M = qmatrix(pose.q);
    return ref.map((r) => [pose.p[0] + M[0] * r[0] + M[1] * r[1] + M[2] * r[2], pose.p[1] + M[3] * r[0] + M[4] * r[1] + M[5] * r[2], pose.p[2] + M[6] * r[0] + M[7] * r[1] + M[8] * r[2]] as Vec3);
  };
  const rmsd = (a: Vec3[], b: Vec3[]) => {
    let s = 0;
    let c = 0;
    ligand.forEach((i, k) => {
      if (!heavy(i)) return;
      s += (a[k][0] - b[k][0]) ** 2 + (a[k][1] - b[k][1]) ** 2 + (a[k][2] - b[k][2]) ** 2;
      c++;
    });
    return Math.sqrt(s / Math.max(1, c));
  };

  // --- full relaxation: ligand flexible (UFF inside), side chains if asked, the rest fixed ------------------------
  /** Side chains within 4.5 Å of the ligand in any of the given poses (the same set for every relaxation, so their energies compare). */
  const sideChainsNear = (poses: Vec3[][]) => {
    const sideChainAtoms: number[] = [];
    const sideChains: string[] = [];
    if (!opts.flexibleSideChains) return { sideChainAtoms, sideChains };
    const seen = new Set<string>();
    for (const j of around) {
      const g = residueOf(mol, j);
      if (!g || g.kind !== 'protein' || seen.has(g.key) || !heavy(j)) continue;
      const near = poses.some((lp) =>
        ligand.some((i, k) => heavy(i) && (lp[k][0] - pos[j][0]) ** 2 + (lp[k][1] - pos[j][1]) ** 2 + (lp[k][2] - pos[j][2]) ** 2 < 4.5 * 4.5),
      );
      if (!near) continue;
      seen.add(g.key);
      if (['GLY', 'ALA', 'PRO'].includes(g.res.name.toUpperCase())) continue;
      const side = g.atoms.filter((k) => !BACKBONE.has(mol.atoms[k].name ?? '') && !mol.atoms[k].frozen && !mol.atoms[k].hidden && !inLigand[k]);
      if (!side.length) continue;
      sideChainAtoms.push(...side);
      sideChains.push(residueLabel(g.res));
    }
    return { sideChainAtoms, sideChains };
  };

  const relaxFrom = (lp: Vec3[], { sideChainAtoms, sideChains }: { sideChainAtoms: number[]; sideChains: string[] }) => {
    const current = pos.map((p) => p);
    ligand.forEach((i, k) => (current[i] = lp[k]));
    const mobile = [...ligand.filter((i) => !mol.atoms[i].frozen), ...sideChainAtoms];
    const isMobile = new Uint8Array(n);
    for (const i of mobile) isMobile[i] = 1;
    // the sub-molecule for UFF: what moves plus three bonds of fixed neighbours (so every angle and torsion is whole)
    const inSub = new Uint8Array(n);
    let shell = [...ligand, ...sideChainAtoms];
    for (const i of shell) inSub[i] = 1;
    for (let depth = 0; depth < 3; depth++) {
      const next: number[] = [];
      for (const i of shell) for (const j of adj[i]) if (!inSub[j] && !isDummySymbol(mol.atoms[j].element)) (inSub[j] = 1, next.push(j));
      shell = next;
    }
    const sub: number[] = [];
    for (let i = 0; i < n; i++) if (inSub[i]) sub.push(i);
    const local = new Map(sub.map((i, k) => [i, k]));
    const subMol: Molecule = {
      atoms: sub.map((i) => ({ ...mol.atoms[i], position: current[i] })),
      bonds: mol.bonds.filter((b) => inSub[b.a] && inSub[b.b]).map((b) => ({ ...b, a: local.get(b.a)!, b: local.get(b.b)! })),
      groups: [],
      job: mol.job,
    };
    // pieces of the sub-molecule: pairs between pieces are scored like ligand–protein pairs, not by UFF
    const piece = new Int32Array(sub.length).fill(-1);
    const subAdj: number[][] = sub.map(() => []);
    for (const b of subMol.bonds) {
      subAdj[b.a].push(b.b);
      subAdj[b.b].push(b.a);
    }
    let pieces = 0;
    for (let s = 0; s < sub.length; s++) {
      if (piece[s] >= 0) continue;
      const stack = [s];
      piece[s] = pieces;
      while (stack.length) {
        const i = stack.pop()!;
        for (const j of subAdj[i]) if (piece[j] < 0) (piece[j] = pieces, stack.push(j));
      }
      pieces++;
    }
    const subMobile = sub.map((i) => isMobile[i] === 1);
    const terms = uffSetup(subMol, { skipPair: (a, b) => piece[a] !== piece[b] || (!subMobile[a] && !subMobile[b]) });
    // pairs scored with the docking terms: a moving atom against anything shown nearby that is not in its own piece
    const pairs: { a: number; b: number; bFixed: Vec3 | null; t: { v: Float32Array; s: Float32Array } }[] = [];
    const reachSq = (CUT + 2.5) ** 2;
    const candidates = [...around, ...ligand];
    for (const i of mobile) {
      const ci = classify(i);
      if (!ci) continue;
      const pi = current[i];
      const ki = local.get(i)!;
      for (const j of candidates) {
        if (j === i) continue;
        const kj = local.get(j);
        if (kj !== undefined && piece[kj] === piece[ki]) continue;
        if (isMobile[j] && j < i) continue; // count pairs of moving atoms once
        const cj = classify(j);
        if (!cj || (ci.h && cj.h)) continue;
        if (cj.h && !isMobile[j]) continue; // the protein's own hydrogens are not part of the score
        const pj = current[j];
        if ((pi[0] - pj[0]) ** 2 + (pi[1] - pj[1]) ** 2 + (pi[2] - pj[2]) ** 2 > reachSq) continue;
        pairs.push({ a: ki, b: kj ?? -1, bFixed: kj === undefined ? pj : null, t: tables.get(ci, cj) });
      }
    }
    const docking = (x: Float64Array, g: Float64Array) => {
      let e = 0;
      for (const { a, b, bFixed, t } of pairs) {
        const bx = bFixed ? bFixed[0] : x[3 * b];
        const by = bFixed ? bFixed[1] : x[3 * b + 1];
        const bz = bFixed ? bFixed[2] : x[3 * b + 2];
        const dx = x[3 * a] - bx;
        const dy = x[3 * a + 1] - by;
        const dz = x[3 * a + 2] - bz;
        const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        if (r >= CUT) continue;
        const u = r / TABLE_STEP;
        const m = Math.floor(u);
        const f = u - m;
        e += t.v[m] + (t.v[m + 1] - t.v[m]) * f;
        const s = (t.s[m] + ((m + 1 < t.s.length - 1 ? t.s[m + 1] : t.s[m]) - t.s[m]) * f) / r;
        g[3 * a] += s * dx;
        g[3 * a + 1] += s * dy;
        g[3 * a + 2] += s * dz;
        if (!bFixed) {
          g[3 * b] -= s * dx;
          g[3 * b + 1] -= s * dy;
          g[3 * b + 2] -= s * dz;
        }
      }
      return e;
    };
    const x0 = new Float64Array(sub.flatMap((i) => current[i]));
    const tmp = new Float64Array(3 * sub.length);
    if (!terms) {
      // no force field for some atom here: keep the pose as it is rather than let the shape fall apart
      return { positions: current, energy: docking(x0, tmp), sideChainAtoms: [], sideChains: [] };
    }
    const free = new Uint8Array(3 * sub.length);
    sub.forEach((i, k) => isMobile[i] && free.fill(1, 3 * k, 3 * k + 3));
    const total = (x: Float64Array, g: Float64Array) => {
      let e = uffEnergy(terms, x, g);
      tmp.fill(0);
      e += docking(x, tmp);
      for (let k = 0; k < g.length; k++) g[k] += tmp[k];
      return e;
    };
    const r = lbfgs(x0, free, total, { maxIts: 600, maxStep: 0.2, gtol: 0.01 });
    const out = current.map((p) => p);
    sub.forEach((i, k) => {
      if (isMobile[i]) out[i] = [r.x[3 * k], r.x[3 * k + 1], r.x[3 * k + 2]];
    });
    return { positions: out, energy: r.energyAfter, sideChainAtoms, sideChains };
  };

  const found = best ? placed(best) : null;
  const searchMoved = !!found && rmsd(found, startPose) > 0.75;
  const flex = sideChainsNear(searchMoved ? [startPose, found!] : [startPose]);
  const fromStart = relaxFrom(startPose, flex);
  let chosen = fromStart;
  let newPose = false;
  if (found && searchMoved) {
    {
      const fromSearch = relaxFrom(found, flex);
      // keep the starting pose (often the crystal pose) unless the search found something clearly better
      if (fromSearch.energy < fromStart.energy - 0.5) {
        chosen = fromSearch;
        newPose = true;
      }
    }
  }
  const finalPos = chosen.positions;
  const finalLig = ligand.map((i) => finalPos[i]);
  const envAt = (j: number) => finalPos[j];
  const scoreAfter = norm(scoreAt(finalLig, envAt));

  // --- report ---------------------------------------------------------------------------------------------------
  const hbonds: PocketFitResult['hbonds'] = [];
  const contacts = new Set<string>();
  let clashes = 0;
  for (const i of ligandHeavy) {
    const ci = classify(i)!;
    for (const j of envHeavy) {
      const cj = classify(j)!;
      const p = finalPos[i];
      const q = finalPos[j];
      const r = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (r > 4 || closeBonded.get(i)?.has(j)) continue;
      const g = residueOf(mol, j);
      if (g && g.kind !== 'water') contacts.add(residueLabel(g.res));
      const metal = !ORGANIC.has(mol.atoms[j].element) || !ORGANIC.has(mol.atoms[i].element);
      const hb = (ci.don && cj.acc) || (ci.acc && cj.don);
      if (hb && !metal && r <= 3.5) hbonds.push({ ligand: i, partner: j, distance: r });
      if (!metal && r - ci.R - cj.R < (hb ? -1.5 : -1.2)) clashes++;
    }
  }
  hbonds.sort((a, b) => a.distance - b.distance);
  const bondedTo = bonded.length ? (residueOf(mol, bonded[0]) ? residueLabel(residueOf(mol, bonded[0])!.res) : atomLabel(mol, bonded[0])) : undefined;
  return {
    positions: finalPos,
    ligand,
    sideChainAtoms: chosen.sideChainAtoms,
    sideChains: chosen.sideChains,
    scoreBefore,
    scoreAfter,
    hbonds,
    contacts: [...contacts],
    clashes,
    shift: rmsd(finalLig, startPose),
    searched,
    newPose,
    bondedTo,
  };
}

/**
 * A one-line summary of a fit for the status bar. The same fit serves a protein pocket and an ordinary structure (a
 * guest in a host, a molecule on a surface), so the wording follows what is open.
 */
export function pocketFitMessage(mol: Molecule, r: PocketFitResult): string {
  const bio = isBiomolecule(mol);
  const where = bio ? 'the pocket' : 'the rest';
  const groups = new Set(r.ligand.map((i) => residueOf(mol, i)?.key ?? '-'));
  const g = residueOf(mol, r.ligand[0]);
  const name = groups.size === 1 && g ? residueLabel(g.res) : bio && groups.size === 1 ? 'the added molecule' : groups.size === 1 ? formula(mol, r.ligand) : `${r.ligand.length} atoms`;
  const nameOf = (i: number) => mol.atoms[i].name ?? `${mol.atoms[i].element}${i + 1}`;
  const hb = r.hbonds.slice(0, 3).map((h) => `${nameOf(h.ligand)}···${atomLabel(mol, h.partner)} ${h.distance.toFixed(1)} Å`);
  const parts = [
    r.bondedTo ? `${name} is bonded to ${r.bondedTo}, so it was relaxed where it is` : r.newPose ? `Found a better pose for ${name} in ${where}` : `Fitted ${name} into ${where}`,
    `score ${r.scoreBefore.toFixed(1)} → ${r.scoreAfter.toFixed(1)} kcal/mol`,
    r.hbonds.length ? `${r.hbonds.length} H-bond${r.hbonds.length === 1 ? '' : 's'} (${hb.join(', ')}${r.hbonds.length > 3 ? ', …' : ''})` : 'no H-bonds',
    `moved ${r.shift.toFixed(1)} Å`,
  ];
  if (r.sideChains.length) parts.push(`${r.sideChains.length} side chain${r.sideChains.length === 1 ? '' : 's'} adjusted`);
  if (r.clashes) parts.push(`${r.clashes} close contact${r.clashes === 1 ? '' : 's'} left`);
  // waters hidden near the ligand were left out of the fit: say so, since they often shape a pocket
  let hiddenWaters = 0;
  for (let j = 0; j < mol.atoms.length; j++) {
    const a = mol.atoms[j];
    if (!a.hidden || a.element !== 'O' || residueOf(mol, j)?.kind !== 'water') continue;
    if (r.ligand.some((i) => Math.hypot(r.positions[i][0] - a.position[0], r.positions[i][1] - a.position[1], r.positions[i][2] - a.position[2]) < 4)) hiddenWaters++;
  }
  const note = hiddenWaters ? ` ${hiddenWaters} hidden water${hiddenWaters === 1 ? '' : 's'} near it ${hiddenWaters === 1 ? 'was' : 'were'} left out (show waters to include them).` : '';
  return `${parts.join(', ')}. The rest of the ${bio ? 'protein' : 'structure'} was held still.${note}`;
}
