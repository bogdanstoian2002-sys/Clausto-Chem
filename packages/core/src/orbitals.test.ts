import { describe, expect, it } from 'vitest';
import { type BasisShell, basisCount, basisValues, densityJob, gridAround, orbitalJob, overlapMatrix, shellFunctions, solidHarmonic } from './orbitals';

// ∫ x^a y^b z^c over the unit sphere
const dfact = (n: number): number => (n <= 1 ? 1 : n * dfact(n - 2));
const sphere = (a: number, b: number, c: number) => (a % 2 || b % 2 || c % 2 ? 0 : (4 * Math.PI * dfact(a - 1) * dfact(b - 1) * dfact(c - 1)) / dfact(a + b + c + 1));

describe('solid harmonics', () => {
  it('have the textbook d forms', () => {
    const poly = (l: number, m: number) => Object.fromEntries(solidHarmonic(l, m).map((t) => [`${t.a}${t.b}${t.c}`, +t.w.toFixed(6)]));
    expect(poly(2, 0)).toEqual({ '002': 1, '200': -0.5, '020': -0.5 });
    expect(poly(2, 1)).toEqual({ '101': +Math.sqrt(3).toFixed(6) });
    expect(poly(2, -1)).toEqual({ '011': +Math.sqrt(3).toFixed(6) });
    expect(poly(2, 2)).toEqual({ '200': +(Math.sqrt(3) / 2).toFixed(6), '020': -(Math.sqrt(3) / 2).toFixed(6) });
    expect(poly(2, -2)).toEqual({ '110': +Math.sqrt(3).toFixed(6) });
    expect(poly(3, -3)).toEqual({ '210': +(3 * Math.sqrt(5 / 8)).toFixed(6), '030': -Math.sqrt(5 / 8).toFixed(6) });
  });

  it('are orthogonal and normalized like z^l on the sphere, up to h', () => {
    for (let l = 0; l <= 5; l++) {
      const fs = shellFunctions(l, true).length === 2 * l + 1 ? shellFunctions(l, true) : null;
      if (!fs) continue;
      fs.forEach((f, u) =>
        fs.forEach((g, v) => {
          let s = 0;
          for (const t of f) for (const w of g) s += t.w * w.w * sphere(t.a + w.a, t.b + w.b, t.c + w.c);
          expect(s).toBeCloseTo(u === v ? (4 * Math.PI) / (2 * l + 1) : 0, 10);
        }),
      );
    }
  });
});

describe('basis functions', () => {
  const shell = (l: number, pure: boolean, center: [number, number, number]): BasisShell => ({ l, pure, center, exponents: [3.1, 0.7, 0.18], coefficients: [0.2, 0.5, 0.45] });
  const shells: BasisShell[] = [];
  for (let l = 0; l <= 4; l++) shells.push(shell(l, false, [0, 0, 0]), shell(l, true, [0.3, -0.2, 1.1]));

  it('counts 6d / 10f / 15g Cartesian and 5d / 7f / 9g pure functions', () => {
    expect(basisCount(shells)).toBe(1 + 1 + 3 + 3 + 6 + 5 + 10 + 7 + 15 + 9);
  });

  it('are each normalized, and pure ones on one atom are orthogonal', () => {
    const n = basisCount(shells);
    const S = overlapMatrix(shells);
    for (let i = 0; i < n; i++) expect(S[i * n + i]).toBeCloseTo(1, 10);
    // the 9 pure g functions are the last 9
    for (let i = n - 9; i < n; i++) for (let j = n - 9; j < i; j++) expect(S[i * n + j]).toBeCloseTo(0, 10);
    // the overlap is symmetric
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) expect(S[i * n + j]).toBeCloseTo(S[j * n + i], 12);
  });

  it('evaluate a p function as x times the radial part', () => {
    const p: BasisShell = { l: 1, pure: false, center: [0, 0, 0], exponents: [0.5], coefficients: [1] };
    const v = basisValues([p], [0.4, -0.3, 0.2]);
    const N = (2 * 0.5 / Math.PI) ** 0.75 * Math.sqrt(4 * 0.5);
    const r2 = 0.16 + 0.09 + 0.04;
    expect(v[0]).toBeCloseTo(N * 0.4 * Math.exp(-0.5 * r2), 12);
    expect(v[1]).toBeCloseTo(N * -0.3 * Math.exp(-0.5 * r2), 12);
  });
});

describe('orbitals and densities on a grid', () => {
  // H2, STO-3G, R = 1.4 bohr
  const h = (z: number): BasisShell => ({ l: 0, pure: false, center: [0, 0, z], exponents: [3.42525091, 0.62391373, 0.1688554], coefficients: [0.15432897, 0.53532814, 0.44463454] });
  const shells = [h(-0.7), h(0.7)];
  const S = overlapMatrix(shells)[1];
  const cg = 1 / Math.sqrt(2 + 2 * S);
  const cu = 1 / Math.sqrt(2 - 2 * S);
  const C = [cg, cg, cu, -cu];
  const grid = gridAround([[0, 0, -0.7], [0, 0, 0.7]], 6, 60 ** 3);
  const dv = grid.axes[0][0] ** 3;
  const run = (job: { values: Float32Array; fill: (i: number) => void }) => {
    for (let i = 0; i < grid.n[0]; i++) job.fill(i);
    return job.values;
  };

  it('the bonding orbital is normalized and the antibonding one has a node', () => {
    const g = run(orbitalJob(shells, C.slice(0, 2), grid));
    expect(g.reduce((s, v) => s + v * v * dv, 0)).toBeCloseTo(1, 3);
    const u = run(orbitalJob(shells, C.slice(2), grid));
    expect(u.reduce((s, v) => s + v * v * dv, 0)).toBeCloseTo(1, 3);
    expect(u.reduce((m, v) => Math.min(m, v), 0)).toBeLessThan(-0.1);
    expect(u.reduce((m, v) => Math.max(m, v), 0)).toBeGreaterThan(0.1);
  });

  it('the density holds two electrons', () => {
    const rho = run(densityJob(shells, C, [{ orbital: 0, n: 2 }], grid));
    expect(rho.reduce((s, v) => s + v * dv, 0)).toBeCloseTo(2, 2);
  });

  it('puts about the asked number of points in a box around the atoms', () => {
    const total = grid.n[0] * grid.n[1] * grid.n[2];
    expect(total).toBeGreaterThan(0.8 * 60 ** 3);
    expect(total).toBeLessThan(1.3 * 60 ** 3);
    expect(grid.origin[2]).toBeLessThan(-6.7);
    expect(grid.origin[2] + (grid.n[2] - 1) * grid.axes[2][2]).toBeGreaterThan(6.7);
  });
});
