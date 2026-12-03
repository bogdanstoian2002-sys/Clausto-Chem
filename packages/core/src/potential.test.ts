import { describe, expect, it } from 'vitest';
import { type BasisShell, basisCount, overlap1d, overlapMatrix, prepareShells } from './orbitals';
import { boys, densityMatrix, espJob, potentialMatrix } from './potential';
import type { Vec3 } from './vec';

describe('Boys function', () => {
  it('matches direct integration of t^2n e^(−T t²) over [0, 1]', () => {
    const out = new Float64Array(12);
    for (const T of [0, 0.013, 0.7, 3.3, 11.2, 27.9, 39.98, 41, 90]) {
      boys(8, T, out);
      for (let n = 0; n <= 8; n++) {
        // Simpson on 4000 intervals
        const N = 4000;
        let s = 0;
        for (let k = 0; k <= N; k++) {
          const t = k / N;
          s += (k === 0 || k === N ? 1 : k % 2 ? 4 : 2) * t ** (2 * n) * Math.exp(-T * t * t);
        }
        s /= 3 * N;
        expect(out[n]).toBeCloseTo(s, 11);
      }
    }
  });
});

// ⟨a| 1/|r − C| |b⟩ independently: 1/r = 2/√π ∫ e^(−s² r²) ds, each term a three-centre overlap done analytically
function reference(shells: BasisShell[], C: Vec3): Float64Array {
  const prep = prepareShells(shells);
  const n = basisCount(shells);
  const V = new Float64Array(n * n);
  const binom = (m: number, k: number) => {
    let r = 1;
    for (let i = 0; i < k; i++) r = (r * (m - i)) / (i + 1);
    return r;
  };
  // (x − B)^j e^(−b(x−B)² − s²(x−C)²) = K e^(−(b+s²)(x−B')²) Σ_k C(j,k) (x−B')^k (B'−B)^(j−k)
  const one = (a: number, A: number, i: number, b: number, B: number, j: number, s2: number, Cx: number) => {
    const bb = b + s2;
    const Bp = (b * B + s2 * Cx) / bb;
    const K = Math.exp((-b * s2 * (B - Cx) ** 2) / bb);
    const S = overlap1d(a, bb, A, Bp, i, j);
    let sum = 0;
    for (let k = 0; k <= j; k++) sum += binom(j, k) * (Bp - B) ** (j - k) * S[i][k];
    return K * sum;
  };
  const N = 800;
  for (const s1 of prep)
    for (const s2 of prep)
      for (let p = 0; p < s1.exps.length; p++)
        for (let q = 0; q < s2.exps.length; q++) {
          s1.functions.forEach((f1, u) =>
            s2.functions.forEach((f2, w) => {
              let total = 0;
              // s = t / (1 − t), Simpson in t
              for (let k = 0; k < N; k++) {
                const t = k / N;
                const s = t / (1 - t);
                const jac = 1 / (1 - t) ** 2;
                let val = 0;
                for (const t1 of f1)
                  for (const t2 of f2)
                    val +=
                      t1.w * t2.w *
                      one(s1.exps[p], s1.x, t1.a, s2.exps[q], s2.x, t2.a, s * s, C[0]) *
                      one(s1.exps[p], s1.y, t1.b, s2.exps[q], s2.y, t2.b, s * s, C[1]) *
                      one(s1.exps[p], s1.z, t1.c, s2.exps[q], s2.z, t2.c, s * s, C[2]);
                total += (k === 0 ? 1 : k % 2 ? 4 : 2) * val * jac;
              }
              total /= 3 * N; // the t = 1 end contributes 0
              V[(s1.first + u) * n + s2.first + w] += (2 / Math.sqrt(Math.PI)) * s1.coefs[p] * s2.coefs[q] * total;
            }),
          );
        }
  return V;
}

describe('potential integrals', () => {
  const shells: BasisShell[] = [
    { l: 0, pure: false, center: [0, 0, 0], exponents: [1.3, 0.4], coefficients: [0.6, 0.5] },
    { l: 1, pure: false, center: [0.4, -0.3, 1.2], exponents: [0.9], coefficients: [1] },
    { l: 2, pure: true, center: [-0.8, 0.5, 0.1], exponents: [0.7], coefficients: [1] },
    { l: 2, pure: false, center: [0.2, 0.9, -0.6], exponents: [1.1], coefficients: [1] },
    { l: 3, pure: true, center: [0.5, 0.2, 0.3], exponents: [0.8], coefficients: [1] },
  ];
  const n = basisCount(shells);

  it('match an independent numerical integration, s to f', () => {
    const C: Vec3 = [0.3, -0.7, 0.9];
    const V = potentialMatrix(shells, C);
    const ref = reference(shells, C);
    let worst = 0;
    for (let k = 0; k < n * n; k++) worst = Math.max(worst, Math.abs(V[k] - ref[k]));
    expect(worst).toBeLessThan(1e-6);
    // and the matrix is symmetric
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) expect(V[i * n + j]).toBeCloseTo(V[j * n + i], 12);
  });

  it('far away, ⟨μ|1/r|ν⟩ → S_μν / R', () => {
    const R = 2000;
    const V = potentialMatrix(shells, [R, 0, 0]);
    const S = overlapMatrix(shells);
    for (let k = 0; k < n * n; k++) expect(V[k] * R).toBeCloseTo(S[k], 3);
  });

  it('the fast path gives Σ Z/r − Σ P_μν V_μν', () => {
    // any symmetric "density": orbitals from made-up coefficients
    const coefs = Array.from({ length: 3 * n }, (_, k) => Math.sin(1.7 * k + 0.3));
    const P = densityMatrix(coefs, n, [
      { orbital: 0, n: 2 },
      { orbital: 1, n: 2 },
      { orbital: 2, n: 1 },
    ]);
    const nuclei = [
      { charge: 3, position: [0, 0, 0] as Vec3 },
      { charge: 1, position: [0.4, -0.3, 1.2] as Vec3 },
    ];
    const pts: Vec3[] = [[0.3, -0.7, 0.9], [2.5, 1, -1], [-4, 0.2, 3]];
    const job = espJob(shells, P, nuclei, Float64Array.from(pts.flat()));
    job.fill(0, pts.length);
    pts.forEach((C, k) => {
      const V = potentialMatrix(shells, C);
      let e = 0;
      for (let i = 0; i < n * n; i++) e += P[i] * V[i];
      const nuc = nuclei.reduce((s, a) => s + a.charge / Math.hypot(C[0] - a.position[0], C[1] - a.position[1], C[2] - a.position[2]), 0);
      expect(job.values[k]).toBeCloseTo(nuc - e, 5);
    });
  });
});
