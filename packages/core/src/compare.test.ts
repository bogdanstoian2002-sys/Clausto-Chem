import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseXyz } from '../../io/src/index';
import { parseCif } from '../../io/src/pdb';
import { compareStructures } from './compare';
import { type Molecule } from './molecule';
import { type Vec3, rotateAbout } from './vec';
import { residueGroups, residueLabel } from './residues';

const ethanol = () =>
  parseXyz(
    ['9', 'ethanol', 'C -0.75 -0.22 0', 'C 0.68 0.25 0.1', 'O 1.52 -0.85 -0.2', 'H -1.4 0.6 0.3', 'H -0.9 -0.6 -1.0', 'H -1.0 -1.0 0.7', 'H 0.9 0.6 1.1', 'H 0.85 1.07 -0.6', 'H 2.44 -0.58 -0.1'].join('\n'),
  );
/** The same structure moved and turned, as if it came out of another program. */
const movedCopy = (mol: Molecule, angle = 0.9): Molecule => ({
  ...mol,
  atoms: mol.atoms.map((a) => ({ ...a, position: ((p) => [p[0] + 4, p[1] - 2, p[2] + 7] as Vec3)(rotateAbout(a.position, [0.2, 0.1, -0.3], [0.3, 0.8, 0.5], angle)) })),
});

describe('comparing two structures', () => {
  it('puts a moved and turned copy back on the original: no deviation left', () => {
    const mol = ethanol();
    const r = compareStructures(mol, movedCopy(mol))!;
    expect(r.how).toBe('heavy');
    expect(r.pairs).toHaveLength(3); // the hydrogens are left out by default
    expect(r.rmsd).toBeLessThan(1e-6);
    const withH = compareStructures(mol, movedCopy(mol), { withHydrogens: true })!;
    expect(withH.how).toBe('order');
    expect(withH.pairs).toHaveLength(9);
    expect(withH.rmsd).toBeLessThan(1e-6);
  });

  it('says how far each atom ends from its partner, worst first', () => {
    const mol = ethanol();
    const other = movedCopy(mol);
    // move the oxygen of the other structure by 0.5 Å: it should come out as the worst atom
    const moved: Molecule = { ...other, atoms: other.atoms.map((a, i) => (i === 2 ? { ...a, position: [a.position[0] + 0.5, a.position[1], a.position[2]] as Vec3 } : a)) };
    const r = compareStructures(mol, moved)!;
    expect(r.worst[0].from).toBe(2);
    expect(r.worst[0].deviation).toBeGreaterThan(0.2);
    expect(r.rmsd).toBeGreaterThan(0.1);
    expect(r.rmsd).toBeLessThan(0.5);
    expect(r.deviation.size).toBe(3);
    // the moving structure's atoms land where the superposition puts them
    expect(r.positions).toHaveLength(mol.atoms.length);
  });

  it('matches a protein residue by residue, and can look at the backbone alone', () => {
    const mol = parseCif(readFileSync(new URL('../../../apps/web/src/sample-files/trypsin-1gbt.cif', import.meta.url), 'utf8'));
    // one side chain pushed 1 Å: the fold is the same, that residue is not
    const trp = residueGroups(mol).find((g) => g.res.name === 'TRP')!;
    const side = new Set(trp.atoms.filter((i) => !['N', 'CA', 'C', 'O'].includes(mol.atoms[i].name ?? '')));
    const other: Molecule = { ...mol, atoms: mol.atoms.map((a, i) => (side.has(i) ? { ...a, position: [a.position[0] + 1, a.position[1], a.position[2]] as Vec3 } : a)) };
    const r = compareStructures(mol, other)!;
    expect(r.how).toBe('residues');
    expect(r.pairs.length).toBeGreaterThan(1000);
    expect(r.byResidue[0].label).toBe(residueLabel(trp.res, true));
    expect(r.byResidue[0].rmsd).toBeGreaterThan(0.5);
    expect(r.byResidue[1].rmsd).toBeLessThan(0.1); // everything else sits still
    expect(r.rmsd).toBeLessThan(0.2); // a whole protein hardly notices one side chain
    const back = compareStructures(mol, other, { backboneOnly: true })!;
    expect(back.how).toBe('backbone');
    expect(back.pairs.length).toBeLessThan(r.pairs.length);
    expect(back.rmsd).toBeLessThan(0.02); // the backbone is untouched
    // and only part of it: the ligand on its own
    const gbs = residueGroups(mol).find((g) => g.res.name === 'GBS')!.atoms;
    const lig = compareStructures(mol, other, { only: gbs })!;
    expect(lig.pairs.length).toBeLessThan(20);
    expect(lig.rmsd).toBeLessThan(1e-6);
  });

  it('compares one part of an ordinary structure with the same part of the other', () => {
    const mol = ethanol();
    const other = movedCopy(mol);
    // the C-C-O skeleton on its own, with the rest of the molecule left out of the fit
    const r = compareStructures(mol, other, { only: [0, 1, 2] })!;
    expect(r.pairs.map((p) => p.from)).toEqual([0, 1, 2]);
    expect(r.pairs.every((p) => p.from === p.onto)).toBe(true);
    expect(r.rmsd).toBeLessThan(1e-6);
    // but not against a file that holds something else
    expect(compareStructures(mol, parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n'), { only: [0, 1, 2] })).toBeNull();
  });

  it('gives nothing back when the two are not the same structure', () => {
    expect(compareStructures(ethanol(), parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n'))).toBeNull();
    expect(compareStructures(parseXyz('1\none atom\nC 0 0 0\n'), parseXyz('1\none atom\nC 0 0 0\n'))).toBeNull();
  });
});
