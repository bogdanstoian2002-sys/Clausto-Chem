import { describe, expect, it } from 'vitest';
import { FRAGMENTS, attachFragment, placeFragment, perceiveBonds, emptyMolecule, distance, angleDeg, type Molecule, type Atom } from './index';

const methane = (): Molecule => {
  const atoms: Atom[] = [
    { element: 'C', position: [0, 0, 0] },
    { element: 'H', position: [0.629, 0.629, 0.629] },
    { element: 'H', position: [-0.629, -0.629, 0.629] },
    { element: 'H', position: [-0.629, 0.629, -0.629] },
    { element: 'H', position: [0.629, -0.629, -0.629] },
  ];
  return { ...emptyMolecule(), atoms, bonds: perceiveBonds(atoms) };
};
const frag = (name: string) => FRAGMENTS.find((f) => f.name === name)!;

describe('fragment library', () => {
  it('has substituents, solvents and ions', () => {
    expect(FRAGMENTS.length).toBeGreaterThan(30);
    expect(frag('Phenyl').capDir).toBeDefined();
    expect(frag('Na+').charge).toBe(1);
  });
  it('places a whole molecule as a group and adds ion charge', () => {
    const r = placeFragment(emptyMolecule(), frag('Cl-'), [1, 2, 3]);
    expect(r.mol.atoms[0]).toEqual({ element: 'Cl', position: [1, 2, 3] });
    expect(r.mol.job.charge).toBe(-1);
    expect(r.mol.groups[0].name).toBe('Cl-_1');
    const w = placeFragment(r.mol, frag('Water'), [0, 0, 0]);
    expect(w.mol.atoms).toHaveLength(4);
    expect(w.mol.bonds).toHaveLength(2);
  });
  it('replaces an H with methyl to make ethane geometry', () => {
    const r = attachFragment(methane(), frag('Methyl'), 1);
    const m = r.mol;
    expect(m.atoms).toHaveLength(4 + 4);
    const c2 = r.indices[0];
    expect(m.atoms[c2].element).toBe('C');
    expect(distance(m.atoms[0].position, m.atoms[c2].position)).toBeCloseTo(1.52, 2);
    // the new carbon's hydrogens point away from the parent (angle H-C2-C1 ~ 109.5)
    const hs = r.indices.filter((i) => m.atoms[i].element === 'H');
    for (const h of hs) expect(angleDeg(m.atoms[h].position, m.atoms[c2].position, m.atoms[0].position)).toBeGreaterThan(100);
    expect(m.bonds.some((b) => (b.a === 0 && b.b === c2) || (b.b === 0 && b.a === c2))).toBe(true);
    expect(m.groups[0].atoms).toEqual(r.indices);
  });
  it('refuses to attach to a non-terminal atom', () => {
    expect(() => attachFragment(methane(), frag('Methyl'), 0)).toThrow(/terminal/);
  });
});
