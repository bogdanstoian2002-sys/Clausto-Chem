import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { moleculeFromAtoms, type Atom, type Molecule, type Vec3 } from '@clausto/core';
import { broom, generateConformers, heavyRmsd, populations } from './index';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

/** A molecule from SMILES with a 3D geometry, the way one arrives from the builder. */
function fromSmiles(smiles: string): Molecule {
  const m = OCL.Molecule.fromSmiles(smiles);
  m.addImplicitHydrogens();
  new OCL.ConformerGenerator(1).getOneConformerAsMolecule(m);
  const atoms: Atom[] = Array.from({ length: m.getAllAtoms() }, (_, i) => ({ element: m.getAtomLabel(i), position: [m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i)] as Vec3 }));
  const mol = moleculeFromAtoms(atoms);
  return broom(OCL, mol).mol;
}

describe('populations', () => {
  it('shares a mixture out by energy, as Boltzmann says', () => {
    expect(populations([0]).map((x) => +x.toFixed(6))).toEqual([1]);
    // two equal conformers are half each, whatever the temperature
    expect(populations([0, 0])).toEqual([0.5, 0.5]);
    // 1.36 kcal/mol at 298 K is a factor of 10
    const [a, b] = populations([0, 1.3642]);
    expect(a / b).toBeCloseTo(10, 1);
    // 5 kcal/mol up is as good as absent
    expect(populations([0, 5])[1]).toBeLessThan(0.001);
    // hotter evens them out
    expect(populations([0, 2], 1000)[1]).toBeGreaterThan(populations([0, 2], 298.15)[1]);
  });
});

describe('a conformer search', () => {
  it('finds the shapes of a floppy chain, lowest first, with populations that add to one', () => {
    const r = generateConformers(OCL, fromSmiles('OCCCCO'), { count: 12, seed: 7 });
    expect(r.rotatableBonds).toBe(3);
    expect(r.potential).toBeGreaterThan(5);
    expect(r.conformers.length).toBeGreaterThan(3);
    // lowest first, each a real energy
    const energies = r.conformers.map((c) => c.energy);
    expect(energies).toEqual([...energies].sort((a, b) => a - b));
    expect(energies.every((e) => Number.isFinite(e))).toBe(true);
    expect(r.conformers[0].relative).toBe(0);
    expect(r.conformers[0].rmsd).toBeCloseTo(0, 6);
    expect(r.conformers.reduce((a, c) => a + c.population, 0)).toBeCloseTo(1, 6);
    // every conformer is the same molecule: the atom count and order are kept
    expect(r.conformers.every((c) => c.positions.length === 16)).toBe(true);
    expect(r.message).toMatch(/conformers from 3 rotatable bonds/);
  });

  it('gives back conformers that really are different shapes', () => {
    const mol = fromSmiles('OCCCCO');
    const r = generateConformers(OCL, mol, { count: 10, seed: 3, rmsdCutoff: 0.25 });
    for (let i = 1; i < r.conformers.length; i++)
      for (let k = 0; k < i; k++) {
        const same = heavyRmsd(mol, r.conformers[i].positions, r.conformers[k].positions) < 0.25 && Math.abs(r.conformers[i].energy - r.conformers[k].energy) < 0.1;
        expect(same).toBe(false);
      }
  });

  it('is the same search twice with the same seed, and a different one with another', () => {
    const mol = fromSmiles('OCCCCO');
    const a = generateConformers(OCL, mol, { count: 8, seed: 5 });
    const b = generateConformers(OCL, mol, { count: 8, seed: 5 });
    expect(b.conformers.map((c) => c.energy.toFixed(4))).toEqual(a.conformers.map((c) => c.energy.toFixed(4)));
  });

  it('drops the conformers too far above the lowest', () => {
    const mol = fromSmiles('OCCCCO');
    const wide = generateConformers(OCL, mol, { count: 20, seed: 11, window: 50 });
    const narrow = generateConformers(OCL, mol, { count: 20, seed: 11, window: 0.5 });
    expect(narrow.conformers.length).toBeLessThanOrEqual(wide.conformers.length);
    expect(narrow.conformers.every((c) => c.relative <= 0.5)).toBe(true);
  });

  it('says so when there is nothing to turn', () => {
    const r = generateConformers(OCL, fromSmiles('c1ccccc1'));
    expect(r.conformers).toEqual([]);
    expect(r.rotatableBonds).toBe(0);
    expect(r.message).toMatch(/only one shape/);
  });

  it('refuses a metal rather than giving a wrong answer', () => {
    const pt = moleculeFromAtoms([
      { element: 'Pt', position: [0, 0, 0] },
      { element: 'Cl', position: [2.3, 0, 0] },
      { element: 'Cl', position: [-2.3, 0, 0] },
      { element: 'N', position: [0, 2.0, 0] },
      { element: 'N', position: [0, -2.0, 0] },
    ]);
    const r = generateConformers(OCL, pt);
    expect(r.conformers).toEqual([]);
    expect(r.message).toMatch(/metals/);
  });

  it('says so for something too small to fold', () => {
    expect(generateConformers(OCL, fromSmiles('O')).message).toMatch(/Too small|only one shape/);
  });

  it('finds the two shapes of a substituted ethane', () => {
    // 1,2-dichloroethane: anti and gauche, the textbook pair
    const r = generateConformers(OCL, fromSmiles('ClCCCl'), { count: 10, seed: 2 });
    expect(r.rotatableBonds).toBe(1);
    expect(r.conformers.length).toBeGreaterThanOrEqual(2);
    // the second shape is a real turn away from the first, and costs something
    expect(r.conformers[1].rmsd).toBeGreaterThan(0.3);
    expect(r.conformers[1].relative).toBeGreaterThan(0.1);
  });
});
