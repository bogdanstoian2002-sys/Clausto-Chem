import { describe, expect, it } from 'vitest';
import { attachAtomType, atomTypesFor, joinAtoms, placeAtomType, siteVectors } from './atomtypes';
import { emptyMolecule, neighbors } from './molecule';
import { angleDeg, distance } from './vec';

describe('atom types', () => {
  it('offers GaussView-like geometries with carbon tetrahedral first', () => {
    expect(atomTypesFor('C')[0].label).toBe('Tetrahedral');
    expect(atomTypesFor('Fe').map((t) => t.geometry)).toContain('octahedral');
    for (const g of ['tetrahedral', 'trigonal', 'octahedral', 'pyramidal', 'bent'] as const)
      for (const v of siteVectors(g)) expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  });
  it('places CH4 with tetrahedral angles', () => {
    const { mol, index } = placeAtomType(emptyMolecule(), 'C:tetrahedral', [0, 0, 0]);
    expect(mol.atoms.length).toBe(5);
    const h = neighbors(mol, index);
    expect(angleDeg(mol.atoms[h[0]].position, mol.atoms[index].position, mol.atoms[h[1]].position)).toBeCloseTo(109.47, 1);
  });
  it('clicking an H of methane grows ethane', () => {
    let { mol } = placeAtomType(emptyMolecule(), 'C:tetrahedral', [0, 0, 0]);
    const r = attachAtomType(mol, 'C:tetrahedral', 1);
    mol = r.mol;
    expect(mol.atoms.filter((a) => a.element === 'C').length).toBe(2);
    expect(mol.atoms.filter((a) => a.element === 'H').length).toBe(6);
    expect(distance(mol.atoms[0].position, mol.atoms[r.index].position)).toBeCloseTo(1.52, 2);
    expect(neighbors(mol, r.index).length).toBe(4);
  });
  it('dragging from a saturated carbon replaces the nearest H and keeps the dragged length', () => {
    let { mol } = placeAtomType(emptyMolecule(), 'C:tetrahedral', [0, 0, 0]);
    const target = mol.atoms[1].position;
    const r = attachAtomType(mol, 'O:bent', 0, [target[0] * 2, target[1] * 2, target[2] * 2]);
    mol = r.mol;
    expect(mol.atoms.length).toBe(4 + 1 + 1); // CH3 + O + its H
    expect(neighbors(mol, 0).length).toBe(4);
    expect(distance(mol.atoms[0].position, mol.atoms[r.index].position)).toBeCloseTo(2 * Math.hypot(...target), 4);
  });
});

describe('joining atoms by dragging', () => {
  it('drag an H of one end of pentane onto an H of the other end: cyclopentane', () => {
    let { mol } = placeAtomType(emptyMolecule(), 'C:tetrahedral', [0, 0, 0]);
    let last = 0;
    for (let k = 0; k < 4; k++) {
      const h = neighbors(mol, last).find((j) => mol.atoms[j].element === 'H')!;
      const r = attachAtomType(mol, 'C:tetrahedral', h);
      mol = r.mol;
      last = r.index;
    }
    expect(mol.atoms.length).toBe(17); // C5H12
    const h1 = neighbors(mol, 0).find((j) => mol.atoms[j].element === 'H')!;
    const h5 = neighbors(mol, last).find((j) => mol.atoms[j].element === 'H')!;
    const r = joinAtoms(mol, h1, h5);
    if ('error' in r) throw new Error(r.error);
    expect(r.mol.atoms.length).toBe(15); // C5H10
    expect(neighbors(r.mol, r.a)).toContain(r.b);
    expect(r.mol.atoms[r.a].element).toBe('C');
    expect(neighbors(r.mol, r.a).length).toBe(4);
    expect(neighbors(r.mol, r.b).length).toBe(4);
  });
  it('dropping onto a full carbon removes one of its H atoms', () => {
    let { mol } = placeAtomType(emptyMolecule(), 'C:tetrahedral', [0, 0, 0]);
    mol = placeAtomType(mol, 'C:tetrahedral', [3, 0, 0]).mol;
    const r = joinAtoms(mol, 1, 5);
    if ('error' in r) throw new Error(r.error);
    expect(r.mol.atoms.filter((a) => a.element === 'H').length).toBe(6);
  });
});
