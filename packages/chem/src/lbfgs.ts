/**
 * L-BFGS with a backtracking line search, shared by the force fields. Coordinates with free[i] = 0 never move, and
 * no atom moves more than `maxStep` Å in one step. Returns the final coordinates and energies.
 */
export function lbfgs(
  x0: Float64Array,
  free: Uint8Array,
  f: (x: Float64Array, g: Float64Array) => number,
  opts: { maxIts?: number; maxStep?: number; gtol?: number } = {},
) {
  const N = x0.length;
  const maxIts = opts.maxIts ?? 2000;
  const maxStep = opts.maxStep ?? 0.3;
  const gtol = opts.gtol ?? 1e-3;
  let x = Float64Array.from(x0);
  let g = new Float64Array(N);
  const project = (v: Float64Array) => {
    for (let i = 0; i < N; i++) if (!free[i]) v[i] = 0;
    return v;
  };
  let e = f(x, g);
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
  const gmax = (v: Float64Array) => {
    let m = 0;
    for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(v[i]));
    return m;
  };
  let its = 0;
  for (; its < maxIts && gmax(g) > gtol; its++) {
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
    let step = Math.min(1, maxStep / Math.max(1e-12, gmax(d)));
    const xn = new Float64Array(N);
    const gn = new Float64Array(N);
    let en = Infinity;
    for (let tries = 0; tries < 30; tries++) {
      for (let i = 0; i < N; i++) xn[i] = x[i] + step * d[i];
      en = f(xn, gn);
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
  return { x, energyBefore: before, energyAfter: e, iterations: its };
}
