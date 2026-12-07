import { describe, expect, it } from 'vitest';
import { appendMolecule, extractAtoms, pasteOffset } from './copy';
import { createGroup } from './edit';
import { type Molecule, emptyMolecule } from './molecule';

const chain = (): Molecule => {
  const m: Molecule = {
    ...emptyMolecule(),
    atoms: [
      { element: 'C', position: [0, 0, 0] },
      { element: 'C', position: [1.5, 0, 0] },
      { element: 'O', position: [3, 0, 0], hidden: true },
    ],
    bonds: [
      { a: 0, b: 1, order: 1 },
      { a: 1, b: 2, order: 2 },
    ],
  };
  return createGroup(m, [1, 2], 'CO');
};

describe('copy and paste', () => {
  it('extracts atoms with their inner bonds and whole groups, shown', () => {
    const p = extractAtoms(chain(), [2, 1]);
    expect(p.atoms.map((a) => a.element)).toEqual(['C', 'O']);
    expect(p.atoms[1].hidden).toBeUndefined();
    expect(p.bonds).toEqual([{ a: 0, b: 1, order: 2 }]);
    expect(p.groups).toEqual([{ name: 'CO', atoms: [0, 1] }]);
    expect(extractAtoms(chain(), [0, 1]).groups).toEqual([]);
  });

  it('appends beside the molecule when the atoms would overlap, renaming clashing groups', () => {
    const mol = chain();
    const piece = extractAtoms(mol, [1, 2]);
    const off = pasteOffset(mol, piece);
    expect(off[0]).toBeCloseTo(3 + 3 - 1.5);
    const r = appendMolecule(mol, piece, off);
    expect(r.indices).toEqual([3, 4]);
    expect(r.mol.bonds.at(-1)).toEqual({ a: 3, b: 4, order: 2 });
    expect(r.mol.groups.map((g) => g.name)).toEqual(['CO', 'CO.001']);
    expect(Math.min(...r.indices.map((i) => r.mol.atoms[i].position[0]))).toBeGreaterThan(5.9);
  });

  it('pastes in place into another molecule where nothing is in the way, taking its job when empty', () => {
    const piece = { ...extractAtoms(chain(), [0]), job: { ...emptyMolecule().job, charge: -1 } };
    expect(pasteOffset(emptyMolecule(), piece)).toEqual([0, 0, 0]);
    expect(appendMolecule(emptyMolecule(), piece).mol.job.charge).toBe(-1);
    expect(appendMolecule(chain(), piece, [9, 9, 9]).mol.job.charge).toBe(0);
  });
});
