import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFchk } from '../../io/src/fchk';
import { NCI_DENSITY_MAX, NO_SURFACE, S_PREFACTOR, eigenvaluesSym3, nciFields, surfacePoints } from './nci';
import { densityJob, gridAround, type Grid } from './orbitals';
import type { Vec3 } from './vec';

/** A grid of `n` points a step `h` apart, centred on the origin. */
const box = (n: number, h: number): Grid => ({ origin: [(-(n - 1) / 2) * h, (-(n - 1) / 2) * h, (-(n - 1) / 2) * h], axes: [[h, 0, 0], [0, h, 0], [0, 0, h]], n: [n, n, n] });

/** Fill a grid from a function of position. */
function fill(g: Grid, f: (x: number, y: number, z: number) => number): Float32Array {
  const [n0, n1, n2] = g.n;
  const out = new Float32Array(n0 * n1 * n2);
  for (let i = 0; i < n0; i++)
    for (let j = 0; j < n1; j++)
      for (let k = 0; k < n2; k++)
        out[(i * n1 + j) * n2 + k] = f(g.origin[0] + i * g.axes[0][0], g.origin[1] + j * g.axes[1][1], g.origin[2] + k * g.axes[2][2]);
  return out;
}

const idx = (g: Grid, i: number, j: number, k: number) => (i * g.n[1] + j) * g.n[2] + k;

describe('the eigenvalues of a symmetric 3×3', () => {
  it('are the diagonal when there is nothing off it, smallest first', () => {
    expect(eigenvaluesSym3(3, -1, 2, 0, 0, 0)).toEqual([-1, 2, 3]);
  });

  it('are right for matrices whose answers are known', () => {
    // [[2,1,0],[1,2,0],[0,0,3]] → 1, 3, 3
    // the closed form costs about eight digits against an iterative solver, which is nothing for a picture
    const a = eigenvaluesSym3(2, 2, 3, 1, 0, 0);
    expect(a[0]).toBeCloseTo(1, 7);
    expect(a[1]).toBeCloseTo(3, 7);
    expect(a[2]).toBeCloseTo(3, 7);
    // [[4,1,1],[1,4,1],[1,1,4]] → 3, 3, 6
    const b = eigenvaluesSym3(4, 4, 4, 1, 1, 1);
    expect(b.map((v) => +v.toFixed(6))).toEqual([3, 3, 6]);
  });

  it('keep the trace and the determinant, whatever the matrix', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 4 - 2;
    for (let t = 0; t < 200; t++) {
      const [xx, yy, zz, xy, xz, yz] = [rnd(), rnd(), rnd(), rnd(), rnd(), rnd()];
      const e = eigenvaluesSym3(xx, yy, zz, xy, xz, yz);
      expect(e[0]).toBeLessThanOrEqual(e[1] + 1e-12);
      expect(e[1]).toBeLessThanOrEqual(e[2] + 1e-12);
      expect(e[0] + e[1] + e[2]).toBeCloseTo(xx + yy + zz, 8);
      const det = xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz);
      expect(e[0] * e[1] * e[2]).toBeCloseTo(det, 6);
    }
  });
});

describe('the reduced density gradient', () => {
  const a = 0.6;
  const g = box(41, 0.2);
  const blob = fill(g, (x, y, z) => Math.exp(-a * (x * x + y * y + z * z)));

  it('matches the formula on a density whose derivatives are known', () => {
    // ρ = exp(-a r²): |∇ρ| = 2a r ρ, so s = 2 a r ρ^(-1/3) / (2(3π²)^⅓)
    const { s } = nciFields(blob, g, { densityMax: 10 });
    for (const k of [24, 28, 32]) {
      const z = g.origin[2] + k * 0.2;
      const rho = Math.exp(-a * z * z);
      const want = (2 * a * Math.abs(z) * rho) / (S_PREFACTOR * Math.cbrt(rho) ** 4);
      // finite differences at a 0.2 bohr step on a function this steep are good to a few percent
      expect(s[idx(g, 20, 20, k)] / want).toBeCloseTo(1, 1);
    }
    // at the very centre the gradient vanishes, so s does too
    expect(s[idx(g, 20, 20, 20)]).toBeCloseTo(0, 6);
  });

  it('calls one round blob attractive everywhere, as the curvature across it says', () => {
    const { signed } = nciFields(blob, g, { densityMax: 10 });
    for (const k of [22, 26, 30]) expect(signed[idx(g, 20, 20, k)]).toBeLessThan(0);
  });

  it('draws nothing in the border, in the empty corners, or above the density cutoff', () => {
    const { s } = nciFields(blob, g);
    expect(s[idx(g, 0, 20, 20)]).toBe(NO_SURFACE);
    // out in the tail the density is 1e-4 and falling: s is computed and comes out far above any isovalue
    expect(s[idx(g, 20, 20, 39)]).toBeGreaterThan(5);
    // the middle of the blob is ρ = 1, far above the 0.05 cutoff: no surface, although ∇ρ = 0
    expect(s[idx(g, 20, 20, 20)]).toBe(NO_SURFACE);
    // and so one round atom on its own draws nothing at all, which is right: it interacts with nothing
    expect(surfacePoints(s)).toBe(0);
  });
});

describe('two atoms with something between them', () => {
  // two Gaussians 5 bohr apart along x, which is a contact rather than a bond: the density between them is low
  const g = box(41, 0.25);
  const two = fill(g, (x, y, z) => Math.exp(-0.9 * ((x - 2.5) ** 2 + y * y + z * z)) + Math.exp(-0.9 * ((x + 2.5) ** 2 + y * y + z * z)));

  it('finds the flat patch between them, and calls it binding', () => {
    const { s, signed } = nciFields(two, g);
    const mid = idx(g, 20, 20, 20);
    expect(two[mid]).toBeLessThan(NCI_DENSITY_MAX);
    // ∇ρ vanishes between them by symmetry, so s does: this is the surface an NCI plot draws
    expect(s[mid]).toBeCloseTo(0, 4);
    expect(surfacePoints(s)).toBeGreaterThan(0);
    // the density is a minimum along the line and a maximum across it, so λ₂ < 0: atoms drawn together
    expect(signed[mid]).toBeLessThan(0);
    expect(signed[mid]).toBeCloseTo(-two[mid], 6);
  });

  it('keeps the covalent middle out of it when the two are close enough to bond', () => {
    const close = fill(g, (x, y, z) => Math.exp(-0.9 * ((x - 1.4) ** 2 + y * y + z * z)) + Math.exp(-0.9 * ((x + 1.4) ** 2 + y * y + z * z)));
    const mid = idx(g, 20, 20, 20);
    expect(close[mid]).toBeGreaterThan(NCI_DENSITY_MAX);
    expect(nciFields(close, g).s[mid]).toBe(NO_SURFACE);
    // asked to include it, the same point is a surface again
    expect(nciFields(close, g, { densityMax: 10 }).s[mid]).toBeCloseTo(0, 4);
  });
});

describe('on a real checkpoint', () => {
  it('puts a surface in the middle of the benzene ring, and calls it a clash rather than a bond', () => {
    const f = parseFchk(readFileSync(new URL('../../../apps/web/src/sample-files/benzene.fchk', import.meta.url), 'utf8'));
    const positions = f.atoms.map((a) => a.position.map((v) => v / 0.52917721092) as Vec3);
    // the grid the app uses for an NCI surface: a 4 bohr margin and the medium point count
    const grid = gridAround(positions, 4, 80 ** 3);
    const occupations = Array.from({ length: f.alphaElectrons }, (_, i) => ({ orbital: i, n: 2 }));
    const job = densityJob(f.shells, f.alpha.coefficients.slice(0, f.alphaElectrons * f.nbasis), occupations, grid);
    for (let i = 0; i < grid.n[0]; i++) job.fill(i);
    const { s, signed } = nciFields(job.values, grid);
    // the ring centre, as a grid index
    const carbons = positions.filter((_, i) => f.atoms[i].element === 'C');
    const centre = [0, 1, 2].map((d) => carbons.reduce((t, p) => t + p[d], 0) / carbons.length);
    const cell = [0, 1, 2].map((d) => Math.round((centre[d] - grid.origin[d]) / grid.axes[d][d]));
    // the ring's critical point falls between grid points, so look at the cell around it, as the surface does
    let best = NO_SURFACE;
    let at = -1;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++) {
          const q = idx(grid, cell[0] + di, cell[1] + dj, cell[2] + dk);
          if (s[q] < best) [best, at] = [s[q], q];
        }
    expect(best).toBeLessThan(0.5);
    expect(surfacePoints(s)).toBeGreaterThan(10);
    // a ring critical point: the density is a minimum in two directions, so λ₂ > 0 and the patch is repulsive
    expect(signed[at]).toBeGreaterThan(0);
    // and it is a weak-interaction density, not a bond
    expect(job.values[at]).toBeLessThan(NCI_DENSITY_MAX);
  });
});
