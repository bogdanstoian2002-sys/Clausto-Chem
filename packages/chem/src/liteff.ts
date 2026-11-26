import { type Molecule, type Vec3, element, isDummySymbol, neighbors } from '@clausto/core';

/**
 * A small "clean-up" force field for cases MMFF94 can't handle in the browser: held (frozen) atoms and metals.
 * Terms: harmonic bonds (covalent radii, shortened for multiple bonds), angle terms in cos θ (ideal angles from
 * the bonding pattern; around metals the current angles are kept so the coordination geometry survives), and a
 * soft repulsion between atoms that are not bonded or 1-3. It gives chemically sensible starting structures,
 * not accurate energies.
 */
interface Terms {
  bonds: { i: number; j: number; r0: number }[];
  angles: { i: number; j: number; k: number; c0: number }[];
  pairs: { i: number; j: number; d0: number }[];
}

const ORGANIC = new Set(['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I', 'Se']);
const orderScale = (o: number | string) => (o === 3 ? 0.78 : o === 2 ? 0.87 : o === 1.5 ? 0.93 : 1);

function idealAngle(mol: Molecule, j: number, nb: number[]): number | null {
  const el = mol.atoms[j].element;
  if (!ORGANIC.has(el)) return null; // metals: keep current
  const orders = mol.bonds.filter((b) => b.a === j || b.b === j).map((b) => b.order);
  const triples = orders.filter((o) => o === 3).length;
  const doubles = orders.filter((o) => o === 2).length;
  const arom = orders.some((o) => o === 1.5);
  if (nb.length === 2 && (triples > 0 || doubles === 2)) return 180;
  if (doubles > 0 || arom || (el === 'B' && nb.length === 3)) return 120;
  if (nb.length === 2 && (el === 'O' || el === 'S' || el === 'Se')) return el === 'O' ? 104.5 : 96;
  if (nb.length === 3 && (el === 'N' || el === 'P')) return el === 'N' ? 107 : 99;
  return 109.47;
}

function setup(mol: Molecule): Terms {
  const n = mol.atoms.length;
  const real = mol.atoms.map((a) => !isDummySymbol(a.element));
  const bonds: Terms['bonds'] = [];
  const near = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const b of mol.bonds) {
    if (!real[b.a] || !real[b.b]) continue;
    const ra = element(mol.atoms[b.a].element)?.covalentRadius ?? 0.77;
    const rb = element(mol.atoms[b.b].element)?.covalentRadius ?? 0.77;
    bonds.push({ i: b.a, j: b.b, r0: (ra + rb) * orderScale(b.order) });
    near.add(key(b.a, b.b));
  }
  const angles: Terms['angles'] = [];
  for (let j = 0; j < n; j++) {
    if (!real[j]) continue;
    const nb = neighbors(mol, j).filter((x) => real[x]);
    const ideal = idealAngle(mol, j, nb);
    for (let p = 0; p < nb.length; p++)
      for (let q = p + 1; q < nb.length; q++) {
        const [i, k] = [nb[p], nb[q]];
        near.add(key(i, k));
        let c0: number;
        if (ideal === null) {
          const u = sub(mol.atoms[i].position, mol.atoms[j].position);
          const v = sub(mol.atoms[k].position, mol.atoms[j].position);
          c0 = dot(u, v) / (len(u) * len(v) || 1);
        } else c0 = Math.cos((ideal * Math.PI) / 180);
        angles.push({ i, j, k, c0 });
      }
  }
  const pairs: Terms['pairs'] = [];
  for (let i = 0; i < n; i++) {
    if (!real[i]) continue;
    for (let j = i + 1; j < n; j++) {
      if (!real[j] || near.has(key(i, j))) continue;
      const vi = element(mol.atoms[i].element)?.vdwRadius ?? 1.7;
      const vj = element(mol.atoms[j].element)?.vdwRadius ?? 1.7;
      pairs.push({ i, j, d0: 0.8 * (vi + vj) });
    }
  }
  return { bonds, angles, pairs };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

const KB = 300;
const KA = 60;
const KR = 30;

function energyAndGradient(t: Terms, x: Float64Array, g: Float64Array): number {
  g.fill(0);
  let e = 0;
  const P = (i: number): Vec3 => [x[3 * i], x[3 * i + 1], x[3 * i + 2]];
  const add = (i: number, v: Vec3, s: number) => {
    g[3 * i] += v[0] * s;
    g[3 * i + 1] += v[1] * s;
    g[3 * i + 2] += v[2] * s;
  };
  for (const { i, j, r0 } of t.bonds) {
    const d = sub(P(i), P(j));
    const r = len(d) || 1e-9;
    const dr = r - r0;
    e += KB * dr * dr;
    const f = (2 * KB * dr) / r;
    add(i, d, f);
    add(j, d, -f);
  }
  for (const { i, j, k, c0 } of t.angles) {
    const u = sub(P(i), P(j));
    const v = sub(P(k), P(j));
    const lu = len(u) || 1e-9;
    const lv = len(v) || 1e-9;
    const c = dot(u, v) / (lu * lv);
    const dc = c - c0;
    e += KA * dc * dc;
    const s = 2 * KA * dc;
    const gi: Vec3 = [0, 1, 2].map((m) => v[m] / (lu * lv) - (c * u[m]) / (lu * lu)) as Vec3;
    const gk: Vec3 = [0, 1, 2].map((m) => u[m] / (lu * lv) - (c * v[m]) / (lv * lv)) as Vec3;
    add(i, gi, s);
    add(k, gk, s);
    add(j, gi, -s);
    add(j, gk, -s);
  }
  for (const { i, j, d0 } of t.pairs) {
    const d = sub(P(i), P(j));
    const r = len(d) || 1e-9;
    if (r >= d0) continue;
    const dr = d0 - r;
    e += KR * dr * dr;
    const f = (-2 * KR * dr) / r;
    add(i, d, f);
    add(j, d, -f);
  }
  return e;
}

/** FIRE minimisation with fixed atoms. Returns new positions and the energies before and after. */
export function liteClean(mol: Molecule, fixed: Set<number>, maxSteps = 3000) {
  const t = setup(mol);
  const n = mol.atoms.length;
  const x = new Float64Array(mol.atoms.flatMap((a) => a.position));
  const g = new Float64Array(3 * n);
  const v = new Float64Array(3 * n);
  const free = (i: number) => !fixed.has(Math.floor(i / 3)) && !isDummySymbol(mol.atoms[Math.floor(i / 3)].element);
  const before = energyAndGradient(t, x, g);
  let dt = 0.02;
  let alpha = 0.1;
  let positive = 0;
  let e = before;
  for (let step = 0; step < maxSteps; step++) {
    e = energyAndGradient(t, x, g);
    let fmax = 0;
    let pw = 0;
    let vn = 0;
    let fn = 0;
    for (let i = 0; i < 3 * n; i++) {
      if (!free(i)) {
        g[i] = 0;
        v[i] = 0;
        continue;
      }
      fmax = Math.max(fmax, Math.abs(g[i]));
      pw += -g[i] * v[i];
      vn += v[i] * v[i];
      fn += g[i] * g[i];
    }
    if (fmax < 1e-3) break;
    vn = Math.sqrt(vn);
    fn = Math.sqrt(fn) || 1;
    for (let i = 0; i < 3 * n; i++) v[i] = (1 - alpha) * v[i] + (alpha * vn * -g[i]) / fn;
    if (pw > 0) {
      if (++positive > 5) {
        dt = Math.min(dt * 1.1, 0.1);
        alpha *= 0.99;
      }
    } else {
      positive = 0;
      dt *= 0.5;
      alpha = 0.1;
      v.fill(0);
    }
    for (let i = 0; i < 3 * n; i++) {
      if (!free(i)) continue;
      v[i] += -g[i] * dt;
      x[i] += Math.max(-0.1, Math.min(0.1, v[i] * dt));
    }
  }
  const positions: Vec3[] = mol.atoms.map((_, i) => [x[3 * i], x[3 * i + 1], x[3 * i + 2]]);
  return { positions, energyBefore: before, energyAfter: e };
}
