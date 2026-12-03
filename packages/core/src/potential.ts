import { type BasisShell, type PreparedShell, basisCount, prepareShells } from './orbitals';
import type { Vec3 } from './vec';

/**
 * The electrostatic potential of a molecule (nuclei plus electron density from a basis set and density matrix), in
 * atomic units, at any point: what GaussView maps onto the density surface as the MEP. Electron integrals by
 * McMurchie–Davidson: Hermite expansions of each primitive pair are folded with the density matrix once, so each point
 * costs one Boys function and one Hermite sum per significant pair.
 */

// Boys function F_n(T) = ∫₀¹ t^(2n) e^(−T t²) dt from a table and a Taylor step, then downward recursion
const BOYS_STEP = 0.05;
const BOYS_TMAX = 40;
const BOYS_NMAX = 24;
const TAYLOR = 6;
let table: Float64Array | null = null;

function boysTable(): Float64Array {
  if (table) return table;
  const npts = Math.round(BOYS_TMAX / BOYS_STEP) + 1;
  table = new Float64Array(npts * (BOYS_NMAX + 1));
  for (let g = 0; g < npts; g++) {
    const T = g * BOYS_STEP;
    // the top order by its series (converges for any T, quickly for T ≤ 40 at high n), then down
    const top = BOYS_NMAX;
    let term = 1 / (2 * top + 1);
    let sum = term;
    for (let i = 1; i < 400; i++) {
      term *= (2 * T) / (2 * top + 2 * i + 1);
      sum += term;
      if (term < 1e-17 * sum) break;
    }
    const e = Math.exp(-T);
    const row = g * (BOYS_NMAX + 1);
    table[row + top] = e * sum;
    for (let n = top; n > 0; n--) table[row + n - 1] = (2 * T * table[row + n] + e) / (2 * n - 1);
  }
  return table;
}

const FACT = [1, 1, 2, 6, 24, 120, 720];

/** F_0(T) … F_nmax(T) into out. */
export function boys(nmax: number, T: number, out: Float64Array): void {
  if (T > BOYS_TMAX) {
    // asymptotic: F_n = (2n−1)!! / (2T)^n · √(π/T) / 2
    out[0] = 0.5 * Math.sqrt(Math.PI / T);
    for (let n = 1; n <= nmax; n++) out[n] = (out[n - 1] * (2 * n - 1)) / (2 * T);
    return;
  }
  const tab = boysTable();
  const g = Math.round(T / BOYS_STEP);
  const d = g * BOYS_STEP - T;
  const row = g * (BOYS_NMAX + 1);
  // F_n(T) = Σ_k F_(n+k)(T0) (T0 − T)^k / k!
  let f = 0;
  let dk = 1;
  for (let k = 0; k < TAYLOR; k++) {
    f += (tab[row + nmax + k] * dk) / FACT[k];
    dk *= d;
  }
  out[nmax] = f;
  if (nmax > 0) {
    const e = Math.exp(-T);
    for (let n = nmax; n > 0; n--) out[n - 1] = (2 * T * out[n] + e) / (2 * n - 1);
  }
}

/** Hermite expansion coefficients E[i][j][t] in one dimension (i ≤ la, j ≤ lb, t ≤ i + j), with the Gaussian product prefactor. */
function hermite1d(a: number, b: number, A: number, B: number, la: number, lb: number): Float64Array[][] {
  const p = a + b;
  const PA = (b * (B - A)) / p;
  const PB = (a * (A - B)) / p;
  const E: Float64Array[][] = Array.from({ length: la + 1 }, (_, i) => Array.from({ length: lb + 1 }, (_, j) => new Float64Array(i + j + 2)));
  E[0][0][0] = Math.exp((-a * b * (A - B) ** 2) / p);
  const inv2p = 1 / (2 * p);
  for (let i = 0; i <= la; i++)
    for (let j = 0; j <= lb; j++) {
      if (i === 0 && j === 0) continue;
      const out = E[i][j];
      // step up i from (i−1, j), or j from (i, j−1)
      const prev = i > 0 ? E[i - 1][j] : E[i][j - 1];
      const X = i > 0 ? PA : PB;
      const n = i + j;
      for (let t = 0; t <= n; t++) out[t] = (t > 0 ? inv2p * prev[t - 1] : 0) + X * (t < n ? prev[t] : 0) + (t + 1 < n ? (t + 1) * prev[t + 1] : 0);
    }
  return E;
}

/** R^0_tuv(p, PC) for t + u + v ≤ L into out, flat at (t·(L+1) + u)·(L+1) + v; work holds L+1 levels. */
function hermiteR(L: number, p: number, X: number, Y: number, Z: number, out: Float64Array, work: Float64Array, F: Float64Array) {
  const s = L + 1;
  const level = s * s * s;
  boys(L, p * (X * X + Y * Y + Z * Z), F);
  // R^n_000 = (−2p)^n F_n
  let m = 1;
  for (let n = 0; n <= L; n++) {
    work[n * level] = m * F[n];
    m *= -2 * p;
  }
  // build up: R^n_(t+1)uv = t R^(n+1)_(t−1)uv + X R^(n+1)_tuv, and the same for u and v
  for (let n = L - 1; n >= 0; n--) {
    const cur = n * level;
    const up = (n + 1) * level;
    const kmax = L - n;
    for (let t = 0; t <= kmax; t++)
      for (let u = 0; u <= kmax - t; u++)
        for (let v = 0; v <= kmax - t - u; v++) {
          if (t + u + v === 0) continue;
          let r: number;
          if (t > 0) r = (t > 1 ? (t - 1) * work[up + ((t - 2) * s + u) * s + v] : 0) + X * work[up + ((t - 1) * s + u) * s + v];
          else if (u > 0) r = (u > 1 ? (u - 1) * work[up + (t * s + u - 2) * s + v] : 0) + Y * work[up + (t * s + u - 1) * s + v];
          else r = (v > 1 ? (v - 1) * work[up + (t * s + u) * s + v - 2] : 0) + Z * work[up + (t * s + u) * s + v - 1];
          work[cur + (t * s + u) * s + v] = r;
        }
  }
  for (let t = 0; t <= L; t++) for (let u = 0; u <= L - t; u++) for (let v = 0; v <= L - t - u; v++) out[(t * s + u) * s + v] = work[(t * s + u) * s + v];
}

/** One primitive pair of a shell pair. */
interface PairTerms {
  la: number;
  lb: number;
  p: number;
  P: Vec3;
  Ex: Float64Array[][];
  Ey: Float64Array[][];
  Ez: Float64Array[][];
  /** contraction coefficient product */
  cc: number;
}

function* primitivePairs(s1: PreparedShell, s2: PreparedShell): Generator<PairTerms> {
  for (let p = 0; p < s1.exps.length; p++)
    for (let q = 0; q < s2.exps.length; q++) {
      const a = s1.exps[p];
      const b = s2.exps[q];
      const pp = a + b;
      yield {
        la: s1.l,
        lb: s2.l,
        p: pp,
        P: [(a * s1.x + b * s2.x) / pp, (a * s1.y + b * s2.y) / pp, (a * s1.z + b * s2.z) / pp],
        Ex: hermite1d(a, b, s1.x, s2.x, s1.l, s2.l),
        Ey: hermite1d(a, b, s1.y, s2.y, s1.l, s2.l),
        Ez: hermite1d(a, b, s1.z, s2.z, s1.l, s2.l),
        cc: s1.coefs[p] * s2.coefs[q],
      };
    }
}

const LMAX_PAIR = 10;

/** The matrix ⟨χ_μ| 1/|r − C| |χ_ν⟩, row after row (for checks; the potential itself uses espJob). */
export function potentialMatrix(shells: BasisShell[], C: Vec3): Float64Array {
  const prepared = prepareShells(shells);
  const n = basisCount(shells);
  const V = new Float64Array(n * n);
  const R = new Float64Array((LMAX_PAIR + 1) ** 3);
  const work = new Float64Array((LMAX_PAIR + 1) ** 4);
  const F = new Float64Array(LMAX_PAIR + TAYLOR + 1);
  for (const s1 of prepared)
    for (const s2 of prepared)
      for (const pr of primitivePairs(s1, s2)) {
        const L = pr.la + pr.lb;
        const s = L + 1;
        hermiteR(L, pr.p, pr.P[0] - C[0], pr.P[1] - C[1], pr.P[2] - C[2], R, work, F);
        const pref = ((2 * Math.PI) / pr.p) * pr.cc;
        s1.functions.forEach((f1, u) =>
          s2.functions.forEach((f2, w) => {
            let sum = 0;
            for (const t1 of f1)
              for (const t2 of f2) {
                const ex = pr.Ex[t1.a][t2.a];
                const ey = pr.Ey[t1.b][t2.b];
                const ez = pr.Ez[t1.c][t2.c];
                let h = 0;
                for (let t = 0; t <= t1.a + t2.a; t++) for (let uu = 0; uu <= t1.b + t2.b; uu++) for (let v = 0; v <= t1.c + t2.c; v++) h += ex[t] * ey[uu] * ez[v] * R[(t * s + uu) * s + v];
                sum += t1.w * t2.w * h;
              }
            V[(s1.first + u) * n + s2.first + w] += pref * sum;
          }),
        );
      }
  return V;
}

/** A nucleus: charge and position (bohr). */
export interface PointCharge {
  charge: number;
  position: Vec3;
}

/**
 * The potential Σ Z_A / |r − R_A| − Σ P_μν ⟨μ|1/|r − C||ν⟩ at many points (bohr, xyz one after another). P is the full
 * (symmetric) density matrix, row after row. Fill it in slices with fill(from, to) so a caller can show progress.
 */
export function espJob(shells: BasisShell[], P: ArrayLike<number>, nuclei: PointCharge[], points: Float64Array): { values: Float32Array; fill: (from: number, to: number) => void } {
  const prepared = prepareShells(shells);
  const n = basisCount(shells);
  // fold the density matrix into the Hermite expansion of every primitive pair, once
  const pairs: { L: number; p: number; P: Vec3; D: Float64Array }[] = [];
  for (let i = 0; i < prepared.length; i++)
    for (let j = i; j < prepared.length; j++) {
      const s1 = prepared[i];
      const s2 = prepared[j];
      const twice = i === j ? 1 : 2;
      // skip shell pairs with no density between them
      let pmax = 0;
      for (let u = 0; u < s1.functions.length; u++) for (let w = 0; w < s2.functions.length; w++) pmax = Math.max(pmax, Math.abs(P[(s1.first + u) * n + s2.first + w]));
      if (pmax < 1e-12) continue;
      for (const pr of primitivePairs(s1, s2)) {
        const L = pr.la + pr.lb;
        const s = L + 1;
        const D = new Float64Array(s * s * s);
        let any = 0;
        s1.functions.forEach((f1, u) =>
          s2.functions.forEach((f2, w) => {
            const pmn = P[(s1.first + u) * n + s2.first + w];
            if (pmn === 0) return;
            const k = twice * pmn * pr.cc * ((2 * Math.PI) / pr.p);
            for (const t1 of f1)
              for (const t2 of f2) {
                const kw = k * t1.w * t2.w;
                const ex = pr.Ex[t1.a][t2.a];
                const ey = pr.Ey[t1.b][t2.b];
                const ez = pr.Ez[t1.c][t2.c];
                for (let t = 0; t <= t1.a + t2.a; t++)
                  for (let uu = 0; uu <= t1.b + t2.b; uu++) {
                    const exy = kw * ex[t] * ey[uu];
                    for (let v = 0; v <= t1.c + t2.c; v++) D[(t * s + uu) * s + v] += exy * ez[v];
                  }
              }
          }),
        );
        for (const d of D) any = Math.max(any, Math.abs(d));
        if (any > 1e-14) pairs.push({ L, p: pr.p, P: pr.P, D });
      }
    }
  const values = new Float32Array(points.length / 3);
  const R = new Float64Array((LMAX_PAIR + 1) ** 3);
  const work = new Float64Array((LMAX_PAIR + 1) ** 4);
  const F = new Float64Array(LMAX_PAIR + TAYLOR + 1);
  return {
    values,
    fill(from, to) {
      for (let k = from; k < Math.min(to, values.length); k++) {
        const cx = points[3 * k];
        const cy = points[3 * k + 1];
        const cz = points[3 * k + 2];
        let v = 0;
        for (const nu of nuclei) {
          const d = Math.hypot(cx - nu.position[0], cy - nu.position[1], cz - nu.position[2]);
          v += nu.charge / Math.max(d, 1e-8);
        }
        for (const pr of pairs) {
          const { L } = pr;
          const s = L + 1;
          hermiteR(L, pr.p, pr.P[0] - cx, pr.P[1] - cy, pr.P[2] - cz, R, work, F);
          let e = 0;
          const D = pr.D;
          for (let t = 0; t <= L; t++) for (let u = 0; u <= L - t; u++) for (let w = 0; w <= L - t - u; w++) e += D[(t * s + u) * s + w] * R[(t * s + u) * s + w];
          v -= e;
        }
        values[k] = v;
      }
    },
  };
}

/** The density matrix Σ n_i C_iμ C_iν (orbitals one after another in coefficients, nbasis each), full and symmetric. */
export function densityMatrix(coefficients: ArrayLike<number>, nbasis: number, occupations: { orbital: number; n: number }[]): Float64Array {
  const P = new Float64Array(nbasis * nbasis);
  for (const { orbital, n } of occupations) {
    if (!n) continue;
    const o = orbital * nbasis;
    for (let m = 0; m < nbasis; m++) {
      const cm = n * coefficients[o + m];
      if (cm === 0) continue;
      for (let k = 0; k < nbasis; k++) P[m * nbasis + k] += cm * coefficients[o + k];
    }
  }
  return P;
}
