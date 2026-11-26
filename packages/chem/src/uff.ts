import { type Molecule, type Vec3, isDummySymbol, neighbors } from '@clausto/core';
import { UFF } from './uff-params';

/**
 * The Universal Force Field (UFF, Rappé et al. 1992) for the broom when MMFF94 can't be used: metals,
 * unusual main-group atoms and held (frozen) atoms.
 *
 * Terms: bond stretch (with the bond-order and electronegativity corrections), angle bend, torsion, inversion
 * at sp2 C/N and Lennard-Jones van der Waals (1-2 and 1-3 pairs excluded). No electrostatics.
 *
 * One deliberate change for building molecules by hand: around metals (and any atom with 5 or more
 * neighbours) the angle term follows the coordination geometry the user built — linear, trigonal,
 * tetrahedral, square planar or octahedral — and other shapes (trigonal bipyramid, 7+ coordinate) keep their
 * current angles. Plain UFF would force, say, every Ni(II) to square planar.
 */

const ORGANIC = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I', 'Se']);
const MAIN_GROUP = new Set([...ORGANIC, 'Al', 'Ga', 'Ge', 'As', 'In', 'Sn', 'Sb', 'Te', 'Tl', 'Pb', 'Bi']);
const GROUP16 = new Set(['O', 'S', 'Se', 'Te']);
const G = 332.06;

const R1 = 0, THETA = 1, X1 = 2, D1 = 3, Z1 = 5, V1 = 6, U1 = 7, XI = 8;

type Geometry = 'linear' | 'trigonal' | 'tetrahedral' | 'square' | 'octahedral' | 'keep';

export interface UffTerms {
  types: string[];
  bonds: { i: number; j: number; k: number; r0: number }[];
  /** form: 0 = UFF cosine series (harmonic in cos θ), n = 1, 3, 4 = the linear/trigonal/square-octahedral forms */
  angles: { i: number; j: number; k: number; K: number; n: 0 | 1 | 3 | 4; c0: number }[];
  torsions: { i: number; j: number; k: number; l: number; V: number; n: number; cn: number }[];
  inversions: { j: number; i: number; k: number; l: number; K: number }[];
  pairs: { i: number; j: number; D: number; x: number }[];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const angle = (a: Vec3, j: Vec3, b: Vec3) => {
  const u = sub(a, j);
  const v = sub(b, j);
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (len(u) * len(v) || 1))));
};
const DEG = Math.PI / 180;

const weight = (o: number | string) => (o === 'dative' ? 1 : (o as number));
const symbolOf = (label: string) => label.replace(/_.*$/, '').replace(/[0-9+].*$/, '');
const hybridOf = (label: string) => label.slice(symbolOf(label).length).replace(/^_/, '')[0] ?? '';

/** The coordination geometry around atom j, from its current neighbour positions. */
function geometryOf(pos: Vec3[], j: number, nb: number[]): Geometry {
  const angs: number[] = [];
  for (let p = 0; p < nb.length; p++) for (let q = p + 1; q < nb.length; q++) angs.push(angle(pos[nb[p]], pos[j], pos[nb[q]]) / DEG);
  const wide = angs.filter((a) => a > 150).length;
  if (nb.length === 2) return wide ? 'linear' : 'keep';
  if (nb.length === 3) return angs.reduce((s, a) => s + a, 0) > 350 && angs.every((a) => a > 100 && a < 140) ? 'trigonal' : 'keep';
  if (nb.length === 4) return wide >= 2 ? 'square' : wide === 0 ? 'tetrahedral' : 'keep';
  if (nb.length === 6) return wide >= 3 ? 'octahedral' : 'keep';
  return 'keep';
}

const PREFER: Record<Geometry, string[]> = {
  linear: ['1', '3', '2', '4', '6'],
  trigonal: ['2', 'R', '3', '4', '6'],
  tetrahedral: ['3', '4', '6'],
  square: ['4', '6', '3'],
  octahedral: ['6', '4', '3'],
  keep: ['6', '3', '4', '2', '1'],
};

/** Choose a UFF atom type for each atom. Unknown elements give undefined. */
export function uffTypes(mol: Molecule): (string | undefined)[] {
  const pos = mol.atoms.map((a) => a.position);
  return mol.atoms.map((atom, i) => {
    const el = atom.element;
    if (isDummySymbol(el)) return undefined;
    const nb = neighbors(mol, i).filter((x) => !isDummySymbol(mol.atoms[x].element));
    const orders = mol.bonds.filter((b) => (b.a === i || b.b === i) && !isDummySymbol(mol.atoms[b.a === i ? b.b : b.a].element)).map((b) => b.order);
    const valence = orders.reduce<number>((s, o) => s + weight(o), 0);
    const triple = orders.includes(3);
    const doubles = orders.filter((o) => o === 2).length;
    const arom = orders.includes(1.5);
    switch (el) {
      case 'H':
        return 'H_';
      case 'C':
        return triple || doubles >= 2 ? 'C_1' : arom ? 'C_R' : doubles ? 'C_2' : 'C_3';
      case 'N': {
        if (triple) return 'N_1';
        if (arom || (doubles && nb.length === 3)) return 'N_R';
        if (doubles) return 'N_2';
        // amide-type N next to C=O / C=S is planar
        const amide = nb.length === 3 && nb.some((c) => mol.atoms[c].element === 'C' && mol.bonds.some((b) => (b.a === c || b.b === c) && b.order === 2 && ['O', 'S'].includes(mol.atoms[b.a === c ? b.b : b.a].element)));
        return amide ? 'N_R' : 'N_3';
      }
      case 'O':
        return triple ? 'O_1' : arom ? 'O_R' : doubles && nb.length === 1 ? 'O_2' : 'O_3';
      case 'S':
        if (arom) return 'S_R';
        if (doubles && nb.length === 1) return 'S_2';
        if (valence >= 6 || nb.length >= 4) return 'S_3+6';
        if (valence >= 4 || nb.length === 3) return 'S_3+4';
        return 'S_3+2';
      case 'P':
        return valence >= 5 || nb.length >= 4 ? 'P_3+5' : 'P_3+3';
      case 'B':
        return nb.length <= 3 ? 'B_2' : 'B_3';
      case 'F':
        return 'F_';
      case 'I':
        return 'I_';
      case 'Cl':
      case 'Br':
        return el;
      case 'Si':
        return 'Si3';
      case 'Se':
        return 'Se3+2';
    }
    const labels = Object.keys(UFF).filter((l) => symbolOf(l) === el);
    if (!labels.length) return undefined;
    const geo = geometryOf(pos, i, nb);
    for (const h of PREFER[geo]) {
      const hit = labels.find((l) => hybridOf(l) === h);
      if (hit) return hit;
    }
    return labels[0];
  });
}

/** Build the UFF terms, or return null when some atom has no UFF type. */
export function uffSetup(mol: Molecule): UffTerms | null {
  const n = mol.atoms.length;
  const typed = uffTypes(mol);
  const real = mol.atoms.map((a) => !isDummySymbol(a.element));
  if (typed.some((t, i) => real[i] && !t)) return null;
  const types = typed.map((t) => t ?? '');
  const P = (i: number) => UFF[types[i]];
  const pos = mol.atoms.map((a) => a.position);
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const near = new Set<string>();
  const bo = new Map<string, number>();

  const restLength = (i: number, j: number, order: number) => {
    const [pi, pj] = [P(i), P(j)];
    const rBO = -0.1332 * (pi[R1] + pj[R1]) * Math.log(order);
    const rEN = (pi[R1] * pj[R1] * (Math.sqrt(pi[XI]) - Math.sqrt(pj[XI])) ** 2) / (pi[XI] * pi[R1] + pj[XI] * pj[R1]);
    return pi[R1] + pj[R1] + rBO - rEN;
  };

  const bonds: UffTerms['bonds'] = [];
  for (const b of mol.bonds) {
    if (!real[b.a] || !real[b.b]) continue;
    const order = weight(b.order);
    const r0 = restLength(b.a, b.b, order);
    bonds.push({ i: b.a, j: b.b, r0, k: (2 * G * P(b.a)[Z1] * P(b.b)[Z1]) / r0 ** 3 });
    near.add(key(b.a, b.b));
    bo.set(key(b.a, b.b), order);
  }
  const nbs = mol.atoms.map((_, i) => (real[i] ? neighbors(mol, i).filter((x) => real[x]) : []));

  const angles: UffTerms['angles'] = [];
  for (let j = 0; j < n; j++) {
    const nb = nbs[j];
    if (nb.length < 2) continue;
    const special = !ORGANIC.has(mol.atoms[j].element) || nb.length >= 5;
    const geo = special ? geometryOf(pos, j, nb) : null;
    const h = hybridOf(types[j]);
    for (let p = 0; p < nb.length; p++)
      for (let q = p + 1; q < nb.length; q++) {
        const [i, k] = [nb[p], nb[q]];
        near.add(key(i, k));
        let theta0 = P(j)[THETA] * DEG;
        let form: 0 | 1 | 3 | 4 = 0;
        if (geo) {
          if (geo === 'linear') form = 1;
          else if (geo === 'trigonal') form = 3;
          else if (geo === 'square' || geo === 'octahedral') form = 4;
          else if (geo === 'tetrahedral') theta0 = 109.47 * DEG;
          else theta0 = angle(pos[i], pos[j], pos[k]);
          if (form === 1) theta0 = Math.PI;
          if (form === 3) theta0 = 120 * DEG;
          if (form === 4) theta0 = 90 * DEG;
        } else if (h === '1' || P(j)[THETA] > 179) form = 1;
        else if ((h === '2' || h === 'R') && Math.abs(P(j)[THETA] - 120) < 0.5) form = 3;
        if (form === 0 && theta0 > 175 * DEG) form = 1;
        const rij = restLength(i, j, bo.get(key(i, j)) ?? 1);
        const rjk = restLength(j, k, bo.get(key(j, k)) ?? 1);
        const c = Math.cos(theta0);
        const r13sq = rij * rij + rjk * rjk - 2 * rij * rjk * c;
        const r13 = Math.sqrt(r13sq);
        const K = ((2 * G) / (rij * rjk)) * ((P(i)[Z1] * P(k)[Z1]) / r13 ** 5) * rij * rjk * (3 * rij * rjk * (1 - c * c) - r13sq * c);
        angles.push({ i, j, k, K, n: form, c0: c });
      }
  }

  const torsions: UffTerms['torsions'] = [];
  for (const b of mol.bonds) {
    const [j, k] = [b.a, b.b];
    if (!real[j] || !real[k] || nbs[j].length < 2 || nbs[k].length < 2) continue;
    const [ej, ek] = [mol.atoms[j].element, mol.atoms[k].element];
    if (!MAIN_GROUP.has(ej) || !MAIN_GROUP.has(ek)) continue;
    const [hj, hk] = [hybridOf(types[j]), hybridOf(types[k])];
    const sp3 = (h: string) => h === '3';
    const sp2 = (h: string) => h === '2' || h === 'R';
    if (!(sp3(hj) || sp2(hj)) || !(sp3(hk) || sp2(hk))) continue;
    let V: number;
    let nn: number;
    let phi0: number;
    if (sp3(hj) && sp3(hk)) {
      if (GROUP16.has(ej) && GROUP16.has(ek)) {
        const v = (e: string) => (e === 'O' ? 2 : 6.8);
        [V, nn, phi0] = [Math.sqrt(v(ej) * v(ek)), 2, 90];
      } else [V, nn, phi0] = [Math.sqrt(P(j)[V1] * P(k)[V1]), 3, 180];
    } else if (sp2(hj) && sp2(hk)) {
      [V, nn, phi0] = [5 * Math.sqrt(P(j)[U1] * P(k)[U1]) * (1 + 4.18 * Math.log(weight(b.order))), 2, 180];
    } else [V, nn, phi0] = [1, 6, 0];
    if (!(V > 0)) continue;
    const count = (nbs[j].length - 1) * (nbs[k].length - 1);
    for (const i of nbs[j])
      for (const l of nbs[k]) {
        if (i === k || l === j || i === l) continue;
        torsions.push({ i, j, k, l, V: V / count, n: nn, cn: Math.cos(nn * phi0 * DEG) });
      }
  }

  const inversions: UffTerms['inversions'] = [];
  for (let j = 0; j < n; j++) {
    const t = types[j];
    if (nbs[j].length !== 3 || !['C_2', 'C_R', 'N_2', 'N_R'].includes(t)) continue;
    const toO2 = t.startsWith('C') && nbs[j].some((x) => types[x] === 'O_2');
    const K = (toO2 ? 50 : 6) / 3;
    const [a, b2, c] = nbs[j];
    inversions.push({ j, i: a, k: b2, l: c, K }, { j, i: b2, k: c, l: a, K }, { j, i: c, k: a, l: b2, K });
  }

  const pairs: UffTerms['pairs'] = [];
  for (let i = 0; i < n; i++) {
    if (!real[i]) continue;
    for (let j = i + 1; j < n; j++) {
      if (!real[j] || near.has(key(i, j))) continue;
      pairs.push({ i, j, D: Math.sqrt(P(i)[D1] * P(j)[D1]), x: Math.sqrt(P(i)[X1] * P(j)[X1]) });
    }
  }
  return { types, bonds, angles, torsions, inversions, pairs };
}

const at = (x: Float64Array, i: number): Vec3 => [x[3 * i], x[3 * i + 1], x[3 * i + 2]];
function addTo(g: Float64Array, i: number, v: Vec3, s: number) {
  g[3 * i] += v[0] * s;
  g[3 * i + 1] += v[1] * s;
  g[3 * i + 2] += v[2] * s;
}

function inversionEnergy(x: Float64Array, t: UffTerms['inversions'][number]) {
  const J = at(x, t.j);
  const nrm = cross(sub(at(x, t.i), J), sub(at(x, t.k), J));
  const u = sub(at(x, t.l), J);
  const s = dot(nrm, u) / ((len(nrm) || 1e-9) * (len(u) || 1e-9));
  return t.K * (1 - Math.sqrt(Math.max(0, 1 - s * s)));
}

/** UFF energy (kcal/mol); fills g with the gradient. */
export function uffEnergy(t: UffTerms, x: Float64Array, g: Float64Array): number {
  g.fill(0);
  let e = 0;
  for (const { i, j, k, r0 } of t.bonds) {
    const d = sub(at(x, i), at(x, j));
    const r = len(d) || 1e-9;
    const dr = r - r0;
    e += 0.5 * k * dr * dr;
    addTo(g, i, d, (k * dr) / r);
    addTo(g, j, d, (-k * dr) / r);
  }
  for (const { i, j, k, K, n, c0 } of t.angles) {
    const u = sub(at(x, i), at(x, j));
    const v = sub(at(x, k), at(x, j));
    const lu = len(u) || 1e-9;
    const lv = len(v) || 1e-9;
    const c = Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)));
    let E: number;
    let dEdc: number;
    if (n === 0) {
      const w = K / (2 * Math.max(1e-6, 1 - c0 * c0));
      E = w * (c - c0) ** 2;
      dEdc = 2 * w * (c - c0);
    } else if (n === 1) {
      E = K * (1 + c);
      dEdc = K;
    } else if (n === 3) {
      E = (K / 9) * (1 - (4 * c ** 3 - 3 * c));
      dEdc = (-K / 9) * (12 * c * c - 3);
    } else {
      E = (K / 16) * (1 - (8 * c ** 4 - 8 * c * c + 1));
      dEdc = (-K / 16) * (32 * c ** 3 - 16 * c);
    }
    e += E;
    const gi: Vec3 = [0, 1, 2].map((m) => v[m] / (lu * lv) - (c * u[m]) / (lu * lu)) as Vec3;
    const gk: Vec3 = [0, 1, 2].map((m) => u[m] / (lu * lv) - (c * v[m]) / (lv * lv)) as Vec3;
    addTo(g, i, gi, dEdc);
    addTo(g, k, gk, dEdc);
    addTo(g, j, gi, -dEdc);
    addTo(g, j, gk, -dEdc);
  }
  for (const { i, j, k, l, V, n, cn } of t.torsions) {
    const b1 = sub(at(x, j), at(x, i));
    const b2 = sub(at(x, k), at(x, j));
    const b3 = sub(at(x, l), at(x, k));
    const m = cross(b1, b2);
    const nn = cross(b2, b3);
    const m2 = dot(m, m);
    const n2 = dot(nn, nn);
    const lb2 = len(b2);
    if (m2 < 1e-12 || n2 < 1e-12 || lb2 < 1e-9) continue;
    const phi = Math.atan2(lb2 * dot(b1, nn), dot(m, nn));
    e += (V / 2) * (1 - cn * Math.cos(n * phi));
    const dEdphi = (V / 2) * cn * n * Math.sin(n * phi);
    const fi: Vec3 = m.map((q) => (-lb2 / m2) * q) as Vec3;
    const fl: Vec3 = nn.map((q) => (lb2 / n2) * q) as Vec3;
    const a = dot(b1, b2) / (lb2 * lb2);
    const c = dot(b3, b2) / (lb2 * lb2);
    const fj: Vec3 = [0, 1, 2].map((q) => (-a - 1) * fi[q] + c * fl[q]) as Vec3;
    const fk: Vec3 = [0, 1, 2].map((q) => a * fi[q] - (c + 1) * fl[q]) as Vec3;
    addTo(g, i, fi, dEdphi);
    addTo(g, j, fj, dEdphi);
    addTo(g, k, fk, dEdphi);
    addTo(g, l, fl, dEdphi);
  }
  for (const inv of t.inversions) {
    e += inversionEnergy(x, inv);
    // small 4-atom term: central differences are cheap and robust here
    for (const a of [inv.j, inv.i, inv.k, inv.l])
      for (let q = 0; q < 3; q++) {
        const idx = 3 * a + q;
        const keep = x[idx];
        x[idx] = keep + 1e-6;
        const ep = inversionEnergy(x, inv);
        x[idx] = keep - 1e-6;
        const em = inversionEnergy(x, inv);
        x[idx] = keep;
        g[idx] += (ep - em) / 2e-6;
      }
  }
  // van der Waals: the hot loop, written without temporary arrays
  for (const { i, j, D, x: x0 } of t.pairs) {
    const dx = x[3 * i] - x[3 * j];
    const dy = x[3 * i + 1] - x[3 * j + 1];
    const dz = x[3 * i + 2] - x[3 * j + 2];
    const r2 = dx * dx + dy * dy + dz * dz || 1e-18;
    if (r2 > 100) continue;
    const q = (x0 * x0) / r2;
    const s6 = q * q * q;
    e += D * (s6 * s6 - 2 * s6);
    const f = ((12 * D) / r2) * (s6 - s6 * s6);
    g[3 * i] += dx * f;
    g[3 * i + 1] += dy * f;
    g[3 * i + 2] += dz * f;
    g[3 * j] -= dx * f;
    g[3 * j + 1] -= dy * f;
    g[3 * j + 2] -= dz * f;
  }
  return e;
}

/** L-BFGS with a backtracking line search; atoms in `fixed` (and dummy atoms) never move. */
export function uffClean(mol: Molecule, fixed: Set<number>, maxIts = 2000) {
  const t = uffSetup(mol);
  if (!t) return null;
  const n = mol.atoms.length;
  const N = 3 * n;
  const free = new Uint8Array(N);
  for (let i = 0; i < n; i++) if (!fixed.has(i) && !isDummySymbol(mol.atoms[i].element)) free.fill(1, 3 * i, 3 * i + 3);
  let x = new Float64Array(mol.atoms.flatMap((a) => a.position));
  let g = new Float64Array(N);
  const project = (v: Float64Array) => {
    for (let i = 0; i < N; i++) if (!free[i]) v[i] = 0;
    return v;
  };
  let e = uffEnergy(t, x, g);
  project(g);
  const before = e;
  const M = 8;
  const S: Float64Array[] = [];
  const Y: Float64Array[] = [];
  const dotv = (a: Float64Array, b: Float64Array) => {
    let s = 0;
    for (let i = 0; i < N; i++) s += a[i] * b[i];
    return s;
  };
  const gmax = (v: Float64Array) => v.reduce((m, q) => Math.max(m, Math.abs(q)), 0);
  for (let it = 0; it < maxIts && gmax(g) > 1e-3; it++) {
    // two-loop recursion
    const q = Float64Array.from(g);
    const alphas: number[] = [];
    for (let m = S.length - 1; m >= 0; m--) {
      const a = dotv(S[m], q) / dotv(Y[m], S[m]);
      alphas[m] = a;
      for (let i = 0; i < N; i++) q[i] -= a * Y[m][i];
    }
    const gamma = S.length ? dotv(S[S.length - 1], Y[S.length - 1]) / dotv(Y[Y.length - 1], Y[Y.length - 1]) : 1 / Math.max(1, gmax(g) * 10);
    for (let i = 0; i < N; i++) q[i] *= gamma;
    for (let m = 0; m < S.length; m++) {
      const b = dotv(Y[m], q) / dotv(Y[m], S[m]);
      for (let i = 0; i < N; i++) q[i] += S[m][i] * (alphas[m] - b);
    }
    const d = project(q.map((v) => -v));
    let slope = dotv(d, g);
    if (slope >= 0) {
      // not a descent direction: restart along the gradient
      S.length = Y.length = 0;
      for (let i = 0; i < N; i++) d[i] = -g[i] / Math.max(1, gmax(g) * 10);
      slope = dotv(d, g);
    }
    // never move an atom more than 0.3 Å in one step
    let step = Math.min(1, 0.3 / Math.max(1e-12, gmax(d)));
    const xn = new Float64Array(N);
    const gn = new Float64Array(N);
    let en = Infinity;
    for (let tries = 0; tries < 30; tries++) {
      for (let i = 0; i < N; i++) xn[i] = x[i] + step * d[i];
      en = uffEnergy(t, xn, gn);
      if (en <= e + 1e-4 * step * slope) break;
      step *= 0.5;
    }
    project(gn);
    if (!(en < e)) {
      if (!S.length) break; // no progress even along the gradient
      S.length = Y.length = 0;
      continue;
    }
    const s = xn.map((v, i) => v - x[i]);
    const y = gn.map((v, i) => v - g[i]);
    if (dotv(s, y) > 1e-10) {
      S.push(s);
      Y.push(y);
      if (S.length > M) {
        S.shift();
        Y.shift();
      }
    }
    const converged = e - en < 1e-9 * Math.max(1, Math.abs(e));
    x = xn;
    g = gn;
    e = en;
    if (converged && gmax(g) < 0.05) break;
  }
  const positions: Vec3[] = mol.atoms.map((_, i) => [x[3 * i], x[3 * i + 1], x[3 * i + 2]]);
  return { positions, energyBefore: before, energyAfter: e, types: t.types };
}
