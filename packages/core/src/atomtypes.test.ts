import { describe, expect, it } from 'vitest';
import { attachAtomType, atomTypesFor, placeAtomType, siteVectors } from './atomtypes';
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
