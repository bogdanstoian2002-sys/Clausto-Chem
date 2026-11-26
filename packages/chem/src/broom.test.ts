import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { moleculeFromAtoms, distance, angleDeg, type Atom, type Vec3 } from '@clausto/core';
import { broom } from './index';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

const sloppyEthanol = (): Atom[] => [
  { element: 'C', position: [0, 0, 0] },
  { element: 'C', position: [1.7, 0.2, 0] },
  { element: 'O', position: [2.3, 1.5, 0.3] },
  { element: 'H', position: [-0.4, 1.1, 0] },
  { element: 'H', position: [-0.5, -0.6, 0.8] },
  { element: 'H', position: [-0.3, -0.5, -0.9] },
  { element: 'H', position: [2.0, -0.4, 0.9] },
  { element: 'H', position: [2.1, -0.3, -0.9] },
  { element: 'H', position: [3.2, 1.6, 0.1] },
];

describe('broom', () => {
  it('relaxes a sloppy ethanol to sensible bond lengths and angles', () => {
    const r = broom(OCL, moleculeFromAtoms(sloppyEthanol()));
    const p = r.mol.atoms.map((a) => a.position);
    expect(r.energyAfter).toBeLessThan(r.energyBefore);
    expect(distance(p[0], p[1])).toBeCloseTo(1.51, 1);
    expect(distance(p[1], p[2])).toBeCloseTo(1.42, 1);
    expect(distance(p[2], p[8])).toBeCloseTo(0.97, 1);
    expect(angleDeg(p[0], p[1], p[2])).toBeGreaterThan(104);
    expect(angleDeg(p[0], p[1], p[2])).toBeLessThan(114);
  });
  it('keeps frozen atoms exactly in place', () => {
    const m = moleculeFromAtoms(sloppyEthanol());
    const r = broom(OCL, m, { frozen: [0, 1, 2] });
    for (const i of [0, 1, 2]) expect(r.mol.atoms[i].position).toEqual(m.atoms[i].position);
    // the hydrogens still relax around the frozen (deliberately stretched) frame
    const p = r.mol.atoms.map((a) => a.position);
    expect(distance(p[2], p[8])).toBeCloseTo(0.97, 1);
    for (const h of [3, 4, 5]) expect(distance(p[0], p[h])).toBeCloseTo(1.07, 1);
    for (const h of [3, 4, 5]) expect(angleDeg(p[1], p[0], p[h])).toBeGreaterThan(100);
    expect(r.energyAfter).toBeLessThan(r.energyBefore);
  });
  it('cleans a metal complex, keeping the metal-ligand bond sensible', () => {
    const atoms: Atom[] = [
      { element: 'Pt', position: [0, 0, 0] },
      { element: 'N', position: [2.05, 0, 0] },
      { element: 'H', position: [2.4, 1.1, 0] },
      { element: 'H', position: [2.4, -0.5, 0.9] },
      { element: 'H', position: [2.3, -0.4, -0.8] },
    ];
    const m = moleculeFromAtoms(atoms);
    const r = broom(OCL, m);
    const p = r.mol.atoms.map((a) => a.position);
    expect(distance(p[0], p[1])).toBeCloseTo(2.07, 1);
    for (const h of [2, 3, 4]) expect(distance(p[1], p[h])).toBeCloseTo(1.02, 1);
    expect(angleDeg(p[0], p[1], p[2])).toBeGreaterThan(100);
    expect(r.energyAfter).toBeLessThan(r.energyBefore);
  });
  it('guesses double bonds while cleaning', () => {
    const m = moleculeFromAtoms([
      { element: 'C', position: [0, 0, 0] },
      { element: 'O', position: [1.35, 0.1, 0] },
      { element: 'H', position: [-0.6, 0.9, 0] },
      { element: 'H', position: [-0.5, -0.95, 0.1] },
    ]);
    const r = broom(OCL, m);
    expect(r.mol.bonds.find((b) => b.a === 0 && b.b === 1)?.order).toBe(2);
    expect(distance(r.mol.atoms[0].position, r.mol.atoms[1].position)).toBeCloseTo(1.22, 1);
  });
  it('cleans cisplatin with UFF and keeps it square planar', () => {
    const atoms: Atom[] = [
      { element: 'Pt', position: [0, 0, 0] },
      { element: 'Cl', position: [2.1, 0.3, 0.1] },
      { element: 'Cl', position: [0.2, 2.5, -0.2] },
      { element: 'N', position: [-1.9, 0.1, 0.2] },
      { element: 'N', position: [0.1, -2.2, 0] },
      ...([[-2.4, 0.9, 0.5], [-2.3, -0.4, -0.6], [-2.2, -0.5, 0.9], [0.9, -2.6, 0.4], [-0.6, -2.7, 0.5], [0.0, -2.5, -0.9]] as Vec3[]).map((position) => ({ element: 'H', position })),
    ];
    const r = broom(OCL, moleculeFromAtoms(atoms));
    expect(r.message).toMatch(/UFF/);
    const p = r.mol.atoms.map((a) => a.position);
    expect(distance(p[0], p[1])).toBeCloseTo(2.36, 1);
    expect(distance(p[0], p[3])).toBeCloseTo(2.05, 1);
    expect(angleDeg(p[1], p[0], p[2])).toBeCloseTo(90, -1);
    expect(angleDeg(p[1], p[0], p[3])).toBeGreaterThan(170);
    expect(angleDeg(p[2], p[0], p[4])).toBeGreaterThan(170);
    for (const h of [5, 6, 7]) expect(distance(p[3], p[h])).toBeCloseTo(1.04, 1);
  });
});
