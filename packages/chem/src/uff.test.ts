import { describe, expect, it } from 'vitest';
import { moleculeFromAtoms, distance, angleDeg, type Atom } from '@clausto/core';
import { uffClean, uffEnergy, uffSetup, uffTypes } from './uff';

const butanol = (): Atom[] => [
  { element: 'C', position: [0, 0, 0] },
  { element: 'C', position: [1.5, 0.1, 0.1] },
  { element: 'C', position: [2.1, 1.4, -0.3] },
  { element: 'O', position: [3.5, 1.5, 0.2] },
  { element: 'H', position: [-0.4, 1, 0.2] },
  { element: 'H', position: [-0.3, -0.6, 0.8] },
  { element: 'H', position: [-0.4, -0.4, -0.9] },
  { element: 'H', position: [1.8, -0.6, -0.6] },
  { element: 'H', position: [1.9, -0.2, 1.1] },
  { element: 'H', position: [1.6, 2.2, 0.2] },
  { element: 'H', position: [2.0, 1.6, -1.4] },
  { element: 'H', position: [3.9, 2.3, -0.1] },
];

// planar Ni(II) complex with an amide-like ligand C(=O)N for the inversion term
const formamide = (): Atom[] => [
  { element: 'C', position: [0, 0, 0] },
  { element: 'O', position: [1.2, 0.1, 0.05] },
  { element: 'N', position: [-0.7, 1.15, 0.1] },
  { element: 'H', position: [-0.5, -1, 0.1] },
  { element: 'H', position: [-1.7, 1.1, 0.2] },
  { element: 'H', position: [-0.2, 2.0, -0.1] },
];

describe('UFF', () => {
  it('types atoms by hybridisation and coordination', () => {
    expect(uffTypes(moleculeFromAtoms(formamide()))).toEqual(['C_2', 'O_2', 'N_R', 'H_', 'H_', 'H_']);
    const sq = moleculeFromAtoms([
      { element: 'Ni', position: [0, 0, 0] },
      { element: 'Cl', position: [2.2, 0, 0] },
      { element: 'Cl', position: [-2.2, 0, 0] },
      { element: 'Cl', position: [0, 2.2, 0] },
      { element: 'Cl', position: [0, -2.2, 0] },
    ]);
    expect(uffTypes(sq)[0]).toBe('Ni4+2');
  });
  it('analytic gradient matches finite differences', () => {
    for (const atoms of [butanol(), formamide()]) {
      const t = uffSetup(moleculeFromAtoms(atoms))!;
      expect(t.torsions.length + t.inversions.length).toBeGreaterThan(0);
      const x = new Float64Array(atoms.flatMap((a) => a.position));
      const g = new Float64Array(x.length);
      uffEnergy(t, x, g);
      const tmp = new Float64Array(x.length);
      for (let i = 0; i < x.length; i++) {
        const k = x[i];
        x[i] = k + 1e-5;
        const ep = uffEnergy(t, x, tmp);
        x[i] = k - 1e-5;
        const em = uffEnergy(t, x, tmp);
        x[i] = k;
        expect(g[i]).toBeCloseTo((ep - em) / 2e-5, 3);
      }
    }
  });
  it('relaxes butanol to UFF bond lengths, angles and a staggered chain', () => {
    const r = uffClean(moleculeFromAtoms(butanol()), new Set())!;
    const p = r.positions;
    expect(r.energyAfter).toBeLessThan(r.energyBefore);
    expect(distance(p[0], p[1])).toBeCloseTo(1.51, 1);
    expect(distance(p[2], p[3])).toBeCloseTo(1.42, 1);
    expect(distance(p[0], p[4])).toBeCloseTo(1.11, 1);
    expect(angleDeg(p[0], p[1], p[2])).toBeGreaterThan(105);
    expect(angleDeg(p[0], p[1], p[2])).toBeLessThan(115);
  });
  it('flattens an amide', () => {
    const r = uffClean(moleculeFromAtoms(formamide()), new Set())!;
    const p = r.positions;
    expect(angleDeg(p[1], p[0], p[2])).toBeGreaterThan(115);
    expect(angleDeg(p[0], p[2], p[4])).toBeGreaterThan(115);
  });
  it('keeps the coordination geometry it was given: square planar and tetrahedral', () => {
    const ligands = (dirs: number[][]) =>
      moleculeFromAtoms([{ element: 'Ni', position: [0, 0, 0] }, ...dirs.map((d) => ({ element: 'Cl', position: d.map((v) => v * 2.4) as [number, number, number] }))]);
    const sq = uffClean(ligands([[1, 0.1, 0], [-1, 0, 0.1], [0.1, 1, 0], [0, -1, -0.1]]), new Set())!;
    expect(angleDeg(sq.positions[1], sq.positions[0], sq.positions[2])).toBeGreaterThan(170);
    const s3 = 1 / Math.sqrt(3);
    const td = uffClean(ligands([[s3, s3, s3], [-s3, -s3, s3 * 1.2], [-s3, s3, -s3], [s3, -s3 * 0.8, -s3]]), new Set())!;
    for (const [a, b] of [[1, 2], [1, 3], [2, 4]]) expect(angleDeg(td.positions[a], td.positions[0], td.positions[b])).toBeCloseTo(109.5, -1);
    expect(distance(td.positions[0], td.positions[1])).toBeGreaterThan(2.0);
    expect(distance(td.positions[0], td.positions[1])).toBeLessThan(2.4);
  });
  it('holds fixed atoms', () => {
    const m = moleculeFromAtoms(butanol());
    const r = uffClean(m, new Set([0, 1]))!;
    expect(r.positions[0]).toEqual(m.atoms[0].position);
    expect(r.positions[1]).toEqual(m.atoms[1].position);
  });
});
