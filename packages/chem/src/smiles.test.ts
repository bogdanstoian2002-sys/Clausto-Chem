import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as OCL from 'openchemlib';
import { distance, formula, type Molecule } from '@clausto/core';
import { moleculeFromSmiles } from './smiles';

const req = createRequire(import.meta.url);
OCL.Resources.registerFromNodejs(join(dirname(req.resolve('openchemlib')), 'resources.json'));

const build = (smiles: string) => moleculeFromSmiles(OCL, smiles);
const hill = (mol: Molecule) => formula(mol, mol.atoms.map((_, i) => i));
const spread = (mol: Molecule) => Math.max(...mol.atoms.flatMap((a, i) => mol.atoms.slice(i + 1).map((b) => distance(a.position, b.position))));

describe('building a molecule from its SMILES', () => {
  it('adds the hydrogens SMILES leaves out and gives the atoms a place to be', () => {
    const { mol } = build('CCO');
    expect(hill(mol)).toBe('C2H6O');
    // a graph has no geometry: what comes back must actually be three-dimensional
    expect(mol.atoms.every((a) => a.position.every((v) => Number.isFinite(v)))).toBe(true);
    expect(spread(mol)).toBeGreaterThan(1.5);
    expect(mol.atoms.some((a) => a.position[2] !== 0)).toBe(true);
  });

  it('gets the bond lengths a force field would give, not whatever the embedding started with', () => {
    const { mol } = build('CCO');
    const bond = (ea: string, eb: string) => {
      const b = mol.bonds.find((x) => [mol.atoms[x.a].element, mol.atoms[x.b].element].sort().join('') === [ea, eb].sort().join(''))!;
      return distance(mol.atoms[b.a].position, mol.atoms[b.b].position);
    };
    expect(bond('C', 'C')).toBeGreaterThan(1.45);
    expect(bond('C', 'C')).toBeLessThan(1.60);
    expect(bond('C', 'O')).toBeGreaterThan(1.33);
    expect(bond('C', 'O')).toBeLessThan(1.50);
    expect(bond('O', 'H')).toBeLessThan(1.10);
  });

  it('closes a ring, and keeps an aromatic ring flat', () => {
    const { mol } = build('c1ccccc1');
    expect(hill(mol)).toBe('C6H6');
    const ring = mol.atoms.filter((a) => a.element === 'C').map((a) => a.position);
    // every carbon within 0.1 Å of the plane through the first three
    const [p, q, r] = ring;
    const n = [
      (q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]),
      (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]),
      (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]),
    ];
    const len = Math.hypot(...n);
    const off = ring.map((x) => Math.abs(((x[0] - p[0]) * n[0] + (x[1] - p[1]) * n[1] + (x[2] - p[2]) * n[2]) / len));
    expect(Math.max(...off)).toBeLessThan(0.1);
  });

  it('builds a real drug from the SMILES anyone would paste', () => {
    const { mol } = build('CC(=O)Oc1ccccc1C(=O)O'); // aspirin
    expect(hill(mol)).toBe('C9H8O4');
    expect(mol.job.title).toBe('CC(=O)Oc1ccccc1C(=O)O');
  });

  it('reads the charge off the SMILES and puts it in the job, saying so', () => {
    const { mol, notes } = build('[NH4+]');
    expect(mol.job.charge).toBe(1);
    expect(hill(mol)).toBe('H4N');
    expect(notes.join(' ')).toMatch(/charge of \+1/);
    expect(build('CC(=O)[O-]').mol.job.charge).toBe(-1);
    // a neutral molecule says nothing about charge
    expect(build('CCO').notes.join(' ')).not.toMatch(/charge/);
  });

  it('says when it had to choose a stereochemistry the SMILES did not give', () => {
    expect(build('CC(N)C(=O)O').notes.join(' ')).toMatch(/stereocentre and the SMILES does not say which way it goes/);
    expect(build('C[C@@H](N)C(=O)O').notes.join(' ')).not.toMatch(/does not say which way/);
  });

  it('always says the geometry is a starting point, not an answer', () => {
    expect(build('CCO').notes.join(' ')).toMatch(/not an optimized geometry/);
  });

  it('refuses what is not a SMILES, with a message that says so', () => {
    expect(() => build('')).toThrow(/type a SMILES/);
    expect(() => build('C1CC')).toThrow(/not a SMILES OpenChemLib can read|holds no atoms/);
    expect(() => build('this is a sentence')).toThrow();
  });

});
