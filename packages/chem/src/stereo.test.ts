import { describe, expect, it } from 'vitest';
import * as OCL from 'openchemlib';
import { moleculeFromAtoms, mirrorAtoms, centroid, type Atom } from '@clausto/core';
import { stereoLabels } from './index';

const chf = (): Atom[] => [
  { element: 'C', position: [0, 0, 0] },
  { element: 'H', position: [0, 0, 1.09] },
  { element: 'F', position: [1.3, 0, -0.45] },
  { element: 'Cl', position: [-0.9, 1.5, -0.6] },
  { element: 'Br', position: [-0.9, -1.6, -0.65] },
];

describe('stereoLabels', () => {
  it('reads R / S from the 3D structure, and the mirror image is the other one', () => {
    const mol = moleculeFromAtoms(chf());
    expect(stereoLabels(OCL, mol).centers).toEqual([{ atom: 0, label: 'S' }]);
    const all = mol.atoms.map((_, i) => i);
    expect(stereoLabels(OCL, mirrorAtoms(mol, all, centroid(mol.atoms, all), [1, 0, 0])).centers).toEqual([{ atom: 0, label: 'R' }]);
  });
  it('labels E / Z double bonds by our bond index', () => {
    // (E)-1,2-dichloroethene, planar, chlorines trans
    const atoms: Atom[] = [
      { element: 'C', position: [0, 0, 0] },
      { element: 'C', position: [1.33, 0, 0] },
      { element: 'Cl', position: [-0.9, 1.45, 0] },
      { element: 'Cl', position: [2.23, -1.45, 0] },
      { element: 'H', position: [-0.55, -0.93, 0] },
      { element: 'H', position: [1.88, 0.93, 0] },
    ];
    const mol = moleculeFromAtoms(atoms);
    const cc = mol.bonds.findIndex((b) => (b.a === 0 && b.b === 1) || (b.a === 1 && b.b === 0));
    const r = stereoLabels(OCL, mol);
    expect(r.bonds).toEqual([{ bond: cc, label: 'E' }]);
    // the cis isomer
    atoms[3].position = [2.23, 1.45, 0];
    atoms[5].position = [1.88, -0.93, 0];
    expect(stereoLabels(OCL, moleculeFromAtoms(atoms)).bonds).toEqual([{ bond: cc, label: 'Z' }]);
  });
  it('finds nothing in an achiral molecule', () => {
    const atoms = chf();
    atoms[4].element = 'Cl';
    expect(stereoLabels(OCL, moleculeFromAtoms(atoms))).toEqual({ centers: [], bonds: [] });
  });
});
