import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFchk } from '../../io/src/fchk';
import { atomDensity, atomDensityTerms, configuration, promolecularJob, slaterExponent } from './promolecular';
import { NO_SURFACE, nciFields } from './nci';
import { densityJob, gridAround, type Grid } from './orbitals';
import type { Vec3 } from './vec';

const BOHR = 0.52917721092;

/** ∫ρ dV for a spherical density, by Simpson's rule on r. */
function electrons(z: number): number {
  const terms = atomDensityTerms(z);
  const h = 0.0005;
  let sum = 0;
  for (let i = 0; i <= 60000; i++) {
    const r = i * h;
    const w = i === 0 || i === 60000 ? 1 : i % 2 ? 4 : 2;
    sum += w * atomDensity(terms, r) * r * r;
  }
  return ((sum * h) / 3) * 4 * Math.PI;
}

describe('a free atom from Slater’s rules', () => {
  it('fills the subshells in the aufbau order', () => {
    expect(configuration(1)).toEqual([{ n: 1, l: 0, electrons: 1 }]);
    expect(configuration(6)).toEqual([
      { n: 1, l: 0, electrons: 2 },
      { n: 2, l: 0, electrons: 2 },
      { n: 2, l: 1, electrons: 2 },
    ]);
    // potassium's 4s fills before the 3d, which is the whole point of the Madelung order
    expect(configuration(19).at(-1)).toEqual({ n: 4, l: 0, electrons: 1 });
    expect(configuration(26).reduce((t, s) => t + s.electrons, 0)).toBe(26);
  });

  it('gives the exponents in the textbooks', () => {
    const c = configuration(6);
    expect(slaterExponent(6, c, 0)).toBeCloseTo(5.7, 10); // carbon 1s
    expect(slaterExponent(6, c, 1)).toBeCloseTo(1.625, 10); // carbon 2s
    expect(slaterExponent(6, c, 2)).toBeCloseTo(1.625, 10); // carbon 2p, the same group
    expect(slaterExponent(1, configuration(1), 0)).toBeCloseTo(1, 10); // hydrogen
    const o = configuration(8);
    expect(slaterExponent(8, o, 1)).toBeCloseTo(2.275, 10); // oxygen 2s/2p: (8 − 5 × 0.35 − 2 × 0.85) / 2
  });

  it('holds exactly its own electrons, which is the check that the shells are normalized', () => {
    for (const z of [1, 6, 8, 17, 26]) expect(electrons(z)).toBeCloseTo(z, 4);
  });

  it('falls away from the nucleus, and a heavier atom holds more density at the same distance', () => {
    const h = atomDensityTerms(1);
    const c = atomDensityTerms(6);
    expect(atomDensity(h, 0.5)).toBeGreaterThan(atomDensity(h, 1.5));
    expect(atomDensity(h, 1.5)).toBeGreaterThan(atomDensity(h, 4));
    expect(atomDensity(c, 1)).toBeGreaterThan(atomDensity(h, 1));
  });
});

describe('the promolecular density of a molecule', () => {
  it('is the sum of its atoms, and leaves dummy atoms out', () => {
    const grid: Grid = { origin: [-1, -1, -1], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], n: [3, 3, 3] };
    const run = (atoms: { element: string; position: Vec3 }[]) => {
      const job = promolecularJob(atoms, grid);
      for (let i = 0; i < 3; i++) job.fill(i);
      return job.values[(1 * 3 + 1) * 3 + 1]; // the middle, which is the origin
    };
    const one = run([{ element: 'H', position: [0.7, 0, 0] }]);
    const two = run([
      { element: 'H', position: [0.7, 0, 0] },
      { element: 'H', position: [-0.7, 0, 0] },
    ]);
    expect(two).toBeCloseTo(2 * one, 6);
    expect(run([{ element: 'H', position: [0.7, 0, 0] }, { element: 'X', position: [0, 0, 0] }])).toBeCloseTo(one, 6);
  });

  it('agrees with a real B3LYP density where it has to: the middle of the benzene ring', () => {
    const f = parseFchk(readFileSync(new URL('../../../apps/web/src/sample-files/benzene.fchk', import.meta.url), 'utf8'));
    const positions = f.atoms.map((a) => a.position.map((v) => v / BOHR) as Vec3);
    const grid = gridAround(positions, 4, 60 ** 3);
    const real = densityJob(f.shells, f.alpha.coefficients.slice(0, f.alphaElectrons * f.nbasis), Array.from({ length: f.alphaElectrons }, (_, i) => ({ orbital: i, n: 2 })), grid);
    const pro = promolecularJob(f.atoms.map((a, i) => ({ element: a.element, position: positions[i] })), grid);
    for (let i = 0; i < grid.n[0]; i++) {
      real.fill(i);
      pro.fill(i);
    }
    const carbons = positions.filter((_, i) => f.atoms[i].element === 'C');
    const centre = [0, 1, 2].map((d) => carbons.reduce((t, p) => t + p[d], 0) / carbons.length);
    const cell = [0, 1, 2].map((d) => Math.round((centre[d] - grid.origin[d]) / grid.axes[d][d]));
    const q = (cell[0] * grid.n[1] + cell[1]) * grid.n[2] + cell[2];
    // the two densities are within a quarter of each other in the ring, which is all a picture of a weak
    // interaction needs: the bonds are where a promolecular density is wrong, and they are cut out anyway
    expect(pro.values[q] / real.values[q]).toBeGreaterThan(0.6);
    expect(pro.values[q] / real.values[q]).toBeLessThan(2);
    // and the same ring critical point comes out of it: a surface, called repulsive
    const { s, signed } = nciFields(pro.values, grid);
    expect(s[q]).toBeLessThan(0.5);
    expect(signed[q]).toBeGreaterThan(0);
  });

  it('finds the hydrogen bond of a water dimer, and calls it binding', () => {
    // the textbook linear dimer: the donor's O–H points straight at the acceptor's O, 2.8 Å away, and the
    // acceptor's own hydrogens point off the other way (104.5° about its own oxygen)
    const atoms = (
      [
        ['O', 0, 0, 0],
        ['H', 0.9572, 0, 0],
        ['H', -0.2396, 0.9266, 0],
        ['O', 2.8, 0, 0],
        ['H', 3.386, 0.757, 0],
        ['H', 3.386, -0.757, 0],
      ] as [string, number, number, number][]
    ).map(([element, x, y, z]) => ({ element, position: [x / BOHR, y / BOHR, z / BOHR] as Vec3 }));
    const grid = gridAround(atoms.map((a) => a.position), 4, 70 ** 3);
    const job = promolecularJob(atoms, grid);
    for (let i = 0; i < grid.n[0]; i++) job.fill(i);
    const { s, signed } = nciFields(job.values, grid);
    // walk the line from the donor hydrogen to the acceptor oxygen and take the flattest point on it
    const h = grid.axes[0][0];
    const j = Math.round((0 - grid.origin[1]) / h);
    const k = Math.round((0 - grid.origin[2]) / h);
    let best = 10;
    let at = -1;
    for (let i = 0; i < grid.n[0]; i++) {
      const x = (grid.origin[0] + i * h) * BOHR;
      if (x < 1.1 || x > 2.6) continue;
      const q = (i * grid.n[1] + j) * grid.n[2] + k;
      if (s[q] < best) [best, at] = [s[q], q];
    }
    expect(best).toBeLessThan(0.5);
    // λ₂ < 0 between the H and the O: the two are drawn together, which is what a hydrogen bond is
    expect(signed[at]).toBeLessThan(0);
    // and it is the density of a hydrogen bond: a few hundredths of an electron per bohr³ (a self-consistent
    // density gives about 0.025 here, and a promolecular one runs a little high)
    expect(-signed[at]).toBeGreaterThan(0.015);
    expect(-signed[at]).toBeLessThan(0.05);
    // the covalent O–H is flat too, and is kept out by its density rather than by s
    const oh = ((Math.round((0.5 / BOHR - grid.origin[0]) / h) * grid.n[1] + j) * grid.n[2] + k);
    expect(job.values[oh]).toBeGreaterThan(0.05);
    expect(s[oh]).toBe(NO_SURFACE);
  });
});
