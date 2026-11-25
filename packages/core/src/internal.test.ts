import { describe, expect, it } from 'vitest';
import { setAngle, setDihedral, setDistance, sideOf, perceiveBonds, angleDeg, dihedralDeg, distance, emptyMolecule, type Molecule, type Atom } from './index';

// butane-like zig-zag chain C0-C1-C2-C3 with one H on C3
const chain = (): Molecule => {
  const atoms: Atom[] = [
    { element: 'C', position: [0, 0, 0] },
    { element: 'C', position: [1.54, 0, 0] },
    { element: 'C', position: [2.05, 1.45, 0] },
    { element: 'C', position: [3.59, 1.45, 0.3] },
    { element: 'H', position: [4.0, 2.4, 0.6] },
  ];
  return { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
};

describe('internal coordinates', () => {
  it('finds the moving side of a bond', () => {
    expect(sideOf(chain(), 1, 2).sort()).toEqual([2, 3, 4]);
  });
  it('sets a distance and drags the attached side along', () => {
    const m = setDistance(chain(), 1, 2, 2.0);
    const p = m.atoms.map((a) => a.position);
    expect(distance(p[1], p[2])).toBeCloseTo(2.0, 9);
    expect(distance(p[2], p[3])).toBeCloseTo(distance(chain().atoms[2].position, chain().atoms[3].position), 9);
    expect(p[0]).toEqual([0, 0, 0]);
  });
  it('sets an angle', () => {
    const m = setAngle(chain(), 0, 1, 2, 109.47);
    const p = m.atoms.map((a) => a.position);
    expect(angleDeg(p[0], p[1], p[2])).toBeCloseTo(109.47, 6);
    expect(distance(p[2], p[3])).toBeCloseTo(distance(chain().atoms[2].position, chain().atoms[3].position), 9);
  });
  it('sets a dihedral, including negative values', () => {
    for (const t of [60, 180, -60, 0]) {
      const m = setDihedral(chain(), 0, 1, 2, 3, t);
      const p = m.atoms.map((a) => a.position);
      const got = dihedralDeg(p[0], p[1], p[2], p[3]);
      expect(Math.abs(((got - t + 540) % 360) - 180)).toBeLessThan(1e-6);
      expect(distance(p[2], p[3])).toBeCloseTo(distance(chain().atoms[2].position, chain().atoms[3].position), 9);
    }
  });
  it('moves only the end atom inside a ring', () => {
    const atoms: Atom[] = [0, 1, 2].map((k) => ({ element: 'C', position: [Math.cos((k * 2 * Math.PI) / 3) * 0.9, Math.sin((k * 2 * Math.PI) / 3) * 0.9, 0] as [number, number, number] }));
    const m: Molecule = { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
    expect(sideOf(m, 0, 1)).toEqual([1]);
  });
});
