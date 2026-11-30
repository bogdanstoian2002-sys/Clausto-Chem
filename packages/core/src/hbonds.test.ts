import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseXyz } from '../../io/src/index';
import { parseCif } from '../../io/src/pdb';
import { hydrogenBonds } from './hbonds';
import { atomLabel, residueLabel, residueOf } from './residues';

/** Two waters hydrogen bonded end on: O···O 2.85 Å, the donor hydrogen pointing straight at the acceptor. */
const waterDimer = () =>
  parseXyz(['6', 'water dimer', 'O 0 0 0', 'H 0.96 0 0', 'H -0.24 0.93 0', 'O 2.85 0 0', 'H 3.25 0.91 0', 'H 3.25 -0.91 0'].join('\n'));

describe('hydrogen bonds from the geometry', () => {
  it('finds the one bond of a water dimer, and names its donor and acceptor', () => {
    const mol = waterDimer();
    const hb = hydrogenBonds(mol);
    expect(hb).toHaveLength(1);
    expect(hb[0].donor).toBe(0);
    expect(hb[0].hydrogen).toBe(1);
    expect(hb[0].acceptor).toBe(3);
    expect(hb[0].distance).toBeCloseTo(2.85, 2);
    expect(hb[0].angle).toBeCloseTo(180, 0);
    expect(hb[0].weak).toBe(false);
  });

  it('leaves out a hydrogen that points the wrong way, and anything too far', () => {
    const mol = waterDimer();
    // turn the first water so that neither of its hydrogens points at the other oxygen
    const turned = { ...mol, atoms: mol.atoms.map((a, i) => (i === 1 ? { ...a, position: [-0.96, 0, 0] as [number, number, number] } : a)) };
    expect(hydrogenBonds(turned)).toHaveLength(0); // the other water's hydrogens point away as well
    expect(hydrogenBonds(mol, { maxDistance: 2.5 })).toHaveLength(0);
    expect(hydrogenBonds(mol, { minAngle: 185 })).toHaveLength(0);
  });

  it('does not report a molecule’s own bonds, angles and torsions as hydrogen bonds', () => {
    // ethylene glycol: the two oxygens are four bonds apart (O-C-C-O), so whatever the torsion does with them it is
    // the molecule's own shape, not a hydrogen bond - one needs a ring of at least five atoms
    const glycol = parseXyz(
      ['10', 'ethylene glycol', 'O -1.4 0.6 0.1', 'C -0.7 -0.5 -0.4', 'C 0.7 -0.5 0.4', 'O 1.4 0.6 -0.1', 'H -2.0 0.3 0.8', 'H 2.0 0.3 -0.8', 'H -1.1 -1.5 -0.2', 'H -0.7 -0.4 -1.5', 'H 1.1 -1.5 0.2', 'H 0.7 -0.4 1.5'].join('\n'),
    );
    expect(hydrogenBonds(glycol)).toEqual([]);
    // but two oxygens the same distance apart in separate molecules are one
    const apart = parseXyz(['6', 'two methanols, O-H pointing at the other O', 'O 0 0 0', 'C -0.75 -1.2 0', 'H 0.96 0 0', 'O 2.85 0 0', 'C 3.6 1.2 0', 'H 3.2 -0.9 0'].join('\n'));
    expect(hydrogenBonds(apart)).toHaveLength(1);
  });

  it('reads a crystal structure with no hydrogens, and finds the catalytic triad of trypsin', () => {
    const mol = parseCif(readFileSync(new URL('../../../apps/web/src/sample-files/trypsin-1gbt.cif', import.meta.url), 'utf8'));
    const hb = hydrogenBonds(mol);
    expect(hb.length).toBeGreaterThan(200); // a protein is held together by them
    expect(hb.every((b) => b.hydrogen === null && b.angle === null)).toBe(true); // nothing to measure an angle with
    const named = (b: (typeof hb)[number]) => [b.donor, b.acceptor].map((i) => `${residueLabel(residueOf(mol, i)!.res)} ${mol.atoms[i].name}`);
    // His57 NE2 to Asp102: the triad, about 2.8 A in every serine protease
    const triad = hb.find((b) => named(b).some((s) => /His57 ND1/.test(s)) && named(b).some((s) => /Asp102 OD/.test(s)));
    expect(triad, hb.slice(0, 8).map((b) => `${named(b).join('/')} ${b.distance.toFixed(2)}`).join(' | ')).toBeDefined();
    expect(triad!.distance).toBeLessThan(3.2);
    // and what geometry alone must not be fooled into calling a hydrogen bond
    const name = (i: number) => mol.atoms[i].name;
    expect(hb.some((b) => name(b.donor) === 'N' && name(b.acceptor) === 'N')).toBe(false); // two amide N: neither can accept
    const backboneO = (i: number) => name(i) === 'O' && residueOf(mol, i)?.kind === 'protein';
    expect(hb.some((b) => backboneO(b.donor) && backboneO(b.acceptor))).toBe(false); // two backbone carbonyls: nothing to share
    // a water, on the other hand, has nothing but hydrogens to give: those pairs are real and are kept
    expect(hb.some((b) => residueOf(mol, b.donor)?.kind === 'water' && backboneO(b.acceptor))).toBe(true);
    // the N and the O of one residue sit 2.6 A apart along the backbone, which is its own torsion, not a bond
    expect(hb.some((b) => residueOf(mol, b.donor)!.key === residueOf(mol, b.acceptor)!.key && name(b.donor) === 'N' && name(b.acceptor) === 'O')).toBe(false);
    // the ligand sits in the pocket by its hydrogen bonds: ask for the ones that touch it
    const gbs = mol.atoms.flatMap((a, i) => (a.res?.name === 'GBS' ? [i] : []));
    const atSite = hydrogenBonds(mol, { among: gbs });
    expect(atSite.length).toBeGreaterThan(2);
    expect(atSite.every((b) => gbs.includes(b.donor) || gbs.includes(b.acceptor))).toBe(true);
    expect(atSite.map((b) => atomLabel(mol, b.donor)).join(' ')).toMatch(/GBS|Ser|Gly|Asp/);
    // hidden atoms (the waters, when a protein opens) are left out unless asked for
    const waters = new Set(mol.atoms.flatMap((a, i) => (a.res?.name === 'HOH' ? [i] : [])));
    const shown = { ...mol, atoms: mol.atoms.map((a, i) => (waters.has(i) ? { ...a, hidden: true } : a)) };
    const dry = hydrogenBonds(shown);
    expect(dry.length).toBeLessThan(hb.length);
    expect(dry.some((b) => waters.has(b.donor) || waters.has(b.acceptor))).toBe(false);
    expect(hydrogenBonds(mol, { limit: 5 })).toHaveLength(5);
  });
});
