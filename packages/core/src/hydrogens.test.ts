import { describe, expect, it } from 'vitest';
import { addHydrogens, removeHydrogens } from './hydrogens';
import { type BondOrder, type Molecule, emptyMolecule, neighbors } from './molecule';
import { angleDeg, dihedralDeg, distance, type Vec3 } from './vec';

const build = (atoms: [string, Vec3][], bonds: [number, number, BondOrder?][]): Molecule => ({
  ...emptyMolecule(),
  atoms: atoms.map(([element, position]) => ({ element, position })),
  bonds: bonds.map(([a, b, order]) => ({ a, b, order: order ?? 1 })),
});
const count = (m: Molecule, el: string) => m.atoms.filter((a) => a.element === el).length;
const pos = (m: Molecule, i: number) => m.atoms[i].position;

describe('add / remove hydrogens', () => {
  it('turns a bare carbon into tetrahedral CH4 and an oxygen into bent water', () => {
    const { mol, added } = addHydrogens(build([['C', [0, 0, 0]], ['O', [5, 0, 0]]], []));
    expect(added).toBe(6);
    const hc = neighbors(mol, 0);
    expect(hc.length).toBe(4);
    expect(angleDeg(pos(mol, hc[0]), pos(mol, 0), pos(mol, hc[1]))).toBeCloseTo(109.47, 1);
    const ho = neighbors(mol, 1);
    expect(angleDeg(pos(mol, ho[0]), pos(mol, 1), pos(mol, ho[1]))).toBeCloseTo(109.47, 1);
  });

  it('fills a C-C-C skeleton to propane with staggered, tetrahedral hydrogens', () => {
    const skel = build([['C', [0, 0, 0]], ['C', [1.52, 0, 0]], ['C', [2.03, 1.43, 0]]], [[0, 1], [1, 2]]);
    const { mol } = addHydrogens(skel);
    expect(count(mol, 'H')).toBe(8);
    for (const c of [0, 1, 2]) {
      const nb = neighbors(mol, c);
      expect(nb.length).toBe(4);
      for (let x = 0; x < 4; x++) for (let y = x + 1; y < 4; y++) expect(angleDeg(pos(mol, nb[x]), pos(mol, c), pos(mol, nb[y]))).toBeGreaterThan(100);
    }
    // the methyl H anti to C3 sits at ~180 degrees: staggered
    const dihedrals = neighbors(mol, 0).filter((h) => h !== 1).map((h) => Math.abs(dihedralDeg(pos(mol, h), pos(mol, 0), pos(mol, 1), pos(mol, 2))));
    expect(Math.max(...dihedrals)).toBeCloseTo(180, 0);
    expect(distance(pos(mol, neighbors(mol, 0).find((h) => h !== 1)!), pos(mol, 0))).toBeCloseTo(1.07, 1);
  });

  it('puts ethylene hydrogens in the molecular plane and aromatic H straight out', () => {
    const { mol } = addHydrogens(build([['C', [0, 0, 0]], ['C', [1.33, 0, 0]]], [[0, 1, 2]]));
    expect(count(mol, 'H')).toBe(4);
    const [h0, h1] = [neighbors(mol, 0).find((j) => j > 1)!, neighbors(mol, 1).find((j) => j > 1)!];
    const twist = Math.abs(dihedralDeg(pos(mol, h0), pos(mol, 0), pos(mol, 1), pos(mol, h1)));
    expect(Math.min(twist, 180 - twist)).toBeLessThan(0.01);
    // benzene ring drawn with aromatic bonds and no H
    const ring = Array.from({ length: 6 }, (_, k) => ['C', [1.39 * Math.cos((k * Math.PI) / 3), 1.39 * Math.sin((k * Math.PI) / 3), 0]] as [string, Vec3]);
    const benz = addHydrogens(build(ring, [0, 1, 2, 3, 4, 5].map((k) => [k, (k + 1) % 6, 1.5])));
    expect(benz.added).toBe(6);
    const h = neighbors(benz.mol, 0).find((j) => benz.mol.atoms[j].element === 'H')!;
    expect(angleDeg(pos(benz.mol, h), pos(benz.mol, 0), pos(benz.mol, 1))).toBeCloseTo(120, 0);
  });

  it('leaves full atoms, metals, carbonyl ligands and halide ions alone', () => {
    const m = build(
      [['Pt', [0, 0, 0]], ['C', [1.85, 0, 0]], ['O', [3, 0, 0]], ['Cl', [-2.3, 0, 0]], ['Cl', [0, 6, 0]]],
      [[0, 1, 'dative'], [1, 2, 3], [0, 3]],
    );
    expect(addHydrogens(m).added).toBe(0);
  });

  it('only fills the selected atoms, and removes hydrogens (all, or around the selection)', () => {
    const skel = build([['C', [0, 0, 0]], ['C', [1.52, 0, 0]]], [[0, 1]]);
    const one = addHydrogens(skel, [1]);
    expect(one.added).toBe(3);
    expect(neighbors(one.mol, 0).length).toBe(1);
    const full = addHydrogens(skel).mol;
    expect(removeHydrogens(full, [0]).removed).toBe(3);
    const none = removeHydrogens(full);
    expect(none.removed).toBe(6);
    expect(none.mol.atoms.length).toBe(2);
    expect(none.mol.bonds.length).toBe(1);
  });
});
