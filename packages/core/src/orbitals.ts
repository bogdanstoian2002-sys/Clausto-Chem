import type { Vec3 } from './vec';

/**
 * Molecular orbitals and densities on a grid, from a Gaussian basis set and MO coefficients (a formatted checkpoint),
 * the way cubegen makes them. Everything here is in bohr.
 */

/** One contracted shell of basis functions, all on one centre. */
export interface BasisShell {
  /** Angular momentum: 0 s, 1 p, 2 d, 3 f, 4 g… */
  l: number;
  /** Pure (spherical: 5d, 7f) rather than Cartesian (6d, 10f) functions. */
  pure: boolean;
  /** Centre, in bohr. */
  center: Vec3;
  exponents: number[];
  /** Contraction coefficients, for normalized primitives. */
  coefficients: number[];
}

/** A product of powers x^a y^b z^c with a weight. */
export interface Monomial {
  w: number;
  a: number;
  b: number;
  c: number;
}

const fact = (n: number) => {
  let f = 1;
  for (let k = 2; k <= n; k++) f *= k;
  return f;
};
const binom = (n: number, k: number) => (k < 0 || k > n ? 0 : fact(n) / (fact(k) * fact(n - k)));
const dfact = (n: number) => {
  // (n)!! with (−1)!! = 1
  let f = 1;
  for (let k = n; k > 1; k -= 2) f *= k;
  return f;
};

/** Gaussian's order of Cartesian functions in a shell: x y z; xx yy zz xy xz yz; xxx yyy zzz xyy xxy xxz xzz yzz yyz xyz; then zzzz yzzz … xxxx from g on. */
export function cartesianOrder(l: number): [number, number, number][] {
  if (l === 0) return [[0, 0, 0]];
  if (l === 1) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (l === 2) return [[2, 0, 0], [0, 2, 0], [0, 0, 2], [1, 1, 0], [1, 0, 1], [0, 1, 1]];
  if (l === 3)
    return [[3, 0, 0], [0, 3, 0], [0, 0, 3], [1, 2, 0], [2, 1, 0], [2, 0, 1], [1, 0, 2], [0, 1, 2], [0, 2, 1], [1, 1, 1]];
  const out: [number, number, number][] = [];
  for (let a = 0; a <= l; a++) for (let b = 0; b <= l - a; b++) out.push([a, b, l - a - b]);
  return out;
}

/**
 * The real solid harmonic of degree l and order m as a polynomial in x, y, z, normalized like z^l (Racah: S_l0 = z^l + …),
 * so a primitive of it takes the same normalization constant as a z^l Cartesian one. m > 0 is the cosine (x-like)
 * function, m < 0 the sine (y-like) one: S_22 = √3/2 (x² − y²), S_2−2 = √3 xy.
 */
export function solidHarmonic(l: number, m: number): Monomial[] {
  const am = Math.abs(m);
  const vm = m < 0 ? 0.5 : 0;
  const norm = Math.sqrt((2 * fact(l + am) * fact(l - am)) / (m === 0 ? 2 : 1)) / (2 ** am * fact(l));
  const terms = new Map<string, Monomial>();
  for (let t = 0; t <= Math.floor((l - am) / 2); t++)
    for (let u = 0; u <= t; u++)
      for (let v = vm; v <= Math.floor(am / 2 - vm) + vm; v++) {
        const c = (-1) ** (t + v - vm) * 0.25 ** t * binom(l, t) * binom(l - t, am + t) * binom(t, u) * binom(am, 2 * v);
        if (c === 0) continue;
        const a = 2 * t + am - 2 * (u + v);
        const b = 2 * (u + v);
        const cz = l - 2 * t - am;
        const key = `${a},${b},${cz}`;
        const prev = terms.get(key);
        if (prev) prev.w += norm * c;
        else terms.set(key, { w: norm * c, a, b, c: cz });
      }
  return [...terms.values()].filter((x) => Math.abs(x.w) > 1e-14);
}

/** Gaussian's order of pure functions: m = 0, +1, −1, +2, −2, … */
export function pureOrder(l: number): number[] {
  const out = [0];
  for (let m = 1; m <= l; m++) out.push(m, -m);
  return out;
}

/** The functions of a shell, in Gaussian's order, each as monomials whose weights include their normalization relative to z^l. */
export function shellFunctions(l: number, pure: boolean): Monomial[][] {
  if (pure && l >= 2) return pureOrder(l).map((m) => solidHarmonic(l, m));
  // each Cartesian function normalized on its own: x^a y^b z^c needs √((2l−1)!! / ((2a−1)!! (2b−1)!! (2c−1)!!)) more than z^l
  return cartesianOrder(l).map(([a, b, c]) => [{ w: Math.sqrt(dfact(2 * l - 1) / (dfact(2 * a - 1) * dfact(2 * b - 1) * dfact(2 * c - 1))), a, b, c }]);
}

/** How many basis functions the shells hold. */
export const basisCount = (shells: BasisShell[]) => shells.reduce((n, s) => n + (s.pure && s.l >= 2 ? 2 * s.l + 1 : ((s.l + 1) * (s.l + 2)) / 2), 0);

/** A shell made ready to evaluate: primitive weights with every normalization folded in, and how far out it matters. */
export interface PreparedShell {
  l: number;
  x: number;
  y: number;
  z: number;
  exps: Float64Array;
  coefs: Float64Array;
  /** Beyond this squared distance every function of the shell is below the cut-off. */
  r2max: number;
  /** First basis function of the shell. */
  first: number;
  functions: Monomial[][];
}

const CUTOFF = 1e-9;

export function prepareShells(shells: BasisShell[]): PreparedShell[] {
  let first = 0;
  return shells.map((s) => {
    const { l } = s;
    // normalized z^l primitives, then the contraction renormalized to 1
    const coefs = s.exponents.map((a, p) => s.coefficients[p] * (2 * a / Math.PI) ** 0.75 * (4 * a) ** (l / 2) / Math.sqrt(dfact(2 * l - 1)));
    let norm2 = 0;
    s.exponents.forEach((a, p) =>
      s.exponents.forEach((b, q) => {
        norm2 += s.coefficients[p] * s.coefficients[q] * ((2 * Math.sqrt(a * b)) / (a + b)) ** (l + 1.5);
      }),
    );
    const scale = norm2 > 0 ? 1 / Math.sqrt(norm2) : 1;
    const functions = shellFunctions(l, s.pure);
    // a generous radius: the largest weight times r^l e^(−α r²) under the cut-off, for every primitive
    let r2max = 0;
    const wmax = Math.max(...functions.flat().map((t) => Math.abs(t.w)));
    s.exponents.forEach((a, p) => {
      const c = Math.abs(coefs[p] * scale) * wmax;
      if (c === 0) return;
      // solve c r^l e^(−a r²) = CUTOFF, stepping out from the peak
      let r = Math.max(Math.sqrt(l / (2 * a)), 1e-3);
      while (c * r ** l * Math.exp(-a * r * r) > CUTOFF && r < 60) r *= 1.1;
      r2max = Math.max(r2max, r * r);
    });
    const out: PreparedShell = {
      l,
      x: s.center[0],
      y: s.center[1],
      z: s.center[2],
      exps: Float64Array.from(s.exponents),
      coefs: Float64Array.from(coefs, (c) => c * scale),
      r2max,
      first,
      functions,
    };
    first += functions.length;
    return out;
  });
}

/** A grid in bohr: points origin + i·axes[0] + j·axes[1] + k·axes[2], stored at ((i·n1 + j)·n2 + k). */
export interface Grid {
  origin: Vec3;
  axes: [Vec3, Vec3, Vec3];
  n: [number, number, number];
}

/**
 * Something that fills a grid plane by plane (so a caller can spread the work over frames): call fill(i) for each
 * i < n[0], then read values.
 */
export interface GridJob {
  values: Float32Array;
  fill: (i: number) => void;
}

/** Evaluates every basis function with a shell near the point into out, and lists which ones it touched. */
function makeEvaluator(prepared: PreparedShell[], nbasis: number) {
  const out = new Float64Array(nbasis);
  const active = new Int32Array(nbasis);
  const px = new Float64Array(8);
  const py = new Float64Array(8);
  const pz = new Float64Array(8);
  return {
    out,
    active,
    /** Returns how many entries of active are set. */
    at(x: number, y: number, z: number): number {
      let count = 0;
      for (const s of prepared) {
        const dx = x - s.x;
        const dy = y - s.y;
        const dz = z - s.z;
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 > s.r2max) continue;
        let radial = 0;
        for (let p = 0; p < s.exps.length; p++) radial += s.coefs[p] * Math.exp(-s.exps[p] * r2);
        if (s.l === 0) {
          out[s.first] = radial;
          active[count++] = s.first;
          continue;
        }
        px[0] = py[0] = pz[0] = 1;
        for (let e = 1; e <= s.l; e++) {
          px[e] = px[e - 1] * dx;
          py[e] = py[e - 1] * dy;
          pz[e] = pz[e - 1] * dz;
        }
        for (let f = 0; f < s.functions.length; f++) {
          let v = 0;
          for (const t of s.functions[f]) v += t.w * px[t.a] * py[t.b] * pz[t.c];
          out[s.first + f] = v * radial;
          active[count++] = s.first + f;
        }
      }
      return count;
    },
  };
}

const pointAt = (g: Grid, i: number, j: number, k: number): Vec3 => [
  g.origin[0] + i * g.axes[0][0] + j * g.axes[1][0] + k * g.axes[2][0],
  g.origin[1] + i * g.axes[0][1] + j * g.axes[1][1] + k * g.axes[2][1],
  g.origin[2] + i * g.axes[0][2] + j * g.axes[1][2] + k * g.axes[2][2],
];

/** The values of basis functions at one point (bohr), for checks. */
export function basisValues(shells: BasisShell[], point: Vec3): Float64Array {
  const ev = makeEvaluator(prepareShells(shells), basisCount(shells));
  ev.out.fill(0);
  ev.at(point[0], point[1], point[2]);
  return ev.out;
}

/** One orbital, Σ c_μ χ_μ, on the grid. */
export function orbitalJob(shells: BasisShell[], coefficients: ArrayLike<number>, grid: Grid): GridJob {
  const prepared = prepareShells(shells);
  const ev = makeEvaluator(prepared, basisCount(shells));
  const [, n1, n2] = grid.n;
  const values = new Float32Array(grid.n[0] * n1 * n2);
  return {
    values,
    fill(i) {
      for (let j = 0; j < n1; j++)
        for (let k = 0; k < n2; k++) {
          const [x, y, z] = pointAt(grid, i, j, k);
          const m = ev.at(x, y, z);
          let v = 0;
          for (let q = 0; q < m; q++) {
            const mu = ev.active[q];
            v += coefficients[mu] * ev.out[mu];
          }
          values[(i * n1 + j) * n2 + k] = v;
        }
    },
  };
}

/**
 * A density Σ n_i |φ_i|² over orbitals with occupations (2 for doubly occupied; negative to subtract, for a spin
 * density), on the grid. coefficients holds the orbitals one after another, nbasis each.
 */
export function densityJob(shells: BasisShell[], coefficients: ArrayLike<number>, occupations: { orbital: number; n: number }[], grid: Grid): GridJob {
  const nbasis = basisCount(shells);
  const prepared = prepareShells(shells);
  const ev = makeEvaluator(prepared, nbasis);
  const [, n1, n2] = grid.n;
  const values = new Float32Array(grid.n[0] * n1 * n2);
  const occ = occupations.filter((o) => o.n !== 0);
  // the occupied orbitals' coefficients side by side, basis function major, so one point reads them in a row
  const no = occ.length;
  const cT = new Float64Array(nbasis * no);
  occ.forEach((o, q) => {
    for (let mu = 0; mu < nbasis; mu++) cT[mu * no + q] = coefficients[o.orbital * nbasis + mu];
  });
  const phi = new Float64Array(no);
  return {
    values,
    fill(i) {
      for (let j = 0; j < n1; j++)
        for (let k = 0; k < n2; k++) {
          const [x, y, z] = pointAt(grid, i, j, k);
          const m = ev.at(x, y, z);
          phi.fill(0);
          for (let q = 0; q < m; q++) {
            const mu = ev.active[q];
            const chi = ev.out[mu];
            const row = mu * no;
            for (let o = 0; o < no; o++) phi[o] += cT[row + o] * chi;
          }
          let rho = 0;
          for (let o = 0; o < no; o++) rho += occ[o].n * phi[o] * phi[o];
          values[(i * n1 + j) * n2 + k] = rho;
        }
    },
  };
}

/**
 * A box around the atoms (bohr) with this margin, with about this many points in all (cubegen's medium grid is
 * about 80 per side for a small molecule); the step is the same along x, y and z.
 */
export function gridAround(positions: Vec3[], margin = 6.5, points = 80 ** 3, minStep = 0.12): Grid {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of positions.length ? positions : [[0, 0, 0] as Vec3])
    for (let d = 0; d < 3; d++) {
      lo[d] = Math.min(lo[d], p[d] - margin);
      hi[d] = Math.max(hi[d], p[d] + margin);
    }
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const step = Math.max(minStep, Math.cbrt((size[0] * size[1] * size[2]) / points));
  const n = size.map((s) => Math.max(2, Math.ceil(s / step) + 1)) as [number, number, number];
  // centre the grid on the box
  const origin = lo.map((l, d) => l - ((n[d] - 1) * step - size[d]) / 2) as Vec3;
  return { origin, axes: [[step, 0, 0], [0, step, 0], [0, 0, step]], n };
}

/** The 1D overlap ∫ (x−A)^i (x−B)^j e^(−a(x−A)² − b(x−B)²) dx for all i ≤ imax, j ≤ jmax (Obara–Saika). */
export function overlap1d(a: number, b: number, A: number, B: number, imax: number, jmax: number): number[][] {
  const p = a + b;
  const P = (a * A + b * B) / p;
  const s: number[][] = Array.from({ length: imax + 1 }, () => new Array(jmax + 1).fill(0));
  s[0][0] = Math.sqrt(Math.PI / p) * Math.exp((-a * b * (A - B) ** 2) / p);
  for (let i = 0; i <= imax; i++)
    for (let j = 0; j <= jmax; j++) {
      if (i === 0 && j === 0) continue;
      if (i > 0) s[i][j] = (P - A) * s[i - 1][j] + ((i - 1) * (i > 1 ? s[i - 2][j] : 0) + j * (j > 0 ? s[i - 1][j - 1] : 0)) / (2 * p);
      else s[i][j] = (P - B) * s[i][j - 1] + (j - 1) * (j > 1 ? s[i][j - 2] : 0) / (2 * p);
    }
  return s;
}

/** The overlap matrix ⟨χ_μ|χ_ν⟩ of the basis, row after row: 1 on the diagonal when the normalization is right. */
export function overlapMatrix(shells: BasisShell[]): Float64Array {
  const prepared = prepareShells(shells);
  const n = basisCount(shells);
  const S = new Float64Array(n * n);
  for (const s1 of prepared)
    for (const s2 of prepared)
      for (let p = 0; p < s1.exps.length; p++)
        for (let q = 0; q < s2.exps.length; q++) {
          const a = s1.exps[p];
          const b = s2.exps[q];
          const ix = overlap1d(a, b, s1.x, s2.x, s1.l, s2.l);
          const iy = overlap1d(a, b, s1.y, s2.y, s1.l, s2.l);
          const iz = overlap1d(a, b, s1.z, s2.z, s1.l, s2.l);
          const cc = s1.coefs[p] * s2.coefs[q];
          s1.functions.forEach((f1, u) =>
            s2.functions.forEach((f2, v) => {
              let sum = 0;
              for (const t1 of f1) for (const t2 of f2) sum += t1.w * t2.w * ix[t1.a][t2.a] * iy[t1.b][t2.b] * iz[t1.c][t2.c];
              S[(s1.first + u) * n + s2.first + v] += cc * sum;
            }),
          );
        }
  return S;
}
