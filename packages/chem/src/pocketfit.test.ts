import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Molecule, type Vec3, residueGroups } from '@clausto/core';
import { parseCif } from '../../io/src/index';
import { pocketFit, pocketFitMessage } from './index';

const read = (f: string) => parseCif(readFileSync(new URL(`../../../apps/web/src/sample-files/${f}`, import.meta.url), 'utf8'));
/** Waters are hidden when a protein opens, so the fit should behave as it does in the app. */
const hideWaters = (mol: Molecule): Molecule => ({ ...mol, atoms: mol.atoms.map((a) => (a.res?.name === 'HOH' ? { ...a, hidden: true } : a)) });
const ligandOf = (mol: Molecule, name: string) => residueGroups(mol).find((g) => g.res.name === name)!.atoms;
/** The same atoms with no residues at all: a host and a guest, as if the structure had been built by hand. */
const noResidues = (mol: Molecule): Molecule => ({ ...mol, atoms: mol.atoms.map(({ res: _r, name: _n, ...a }) => a) });

/** The ligand moved and turned, to see whether the search finds its way back. */
function displace(mol: Molecule, atoms: number[], shift: Vec3, turn: number): Molecule {
  const set = new Set(atoms);
  const c: Vec3 = [0, 0, 0];
  for (const i of atoms) for (let k = 0; k < 3; k++) c[k] += mol.atoms[i].position[k] / atoms.length;
  const [ca, sa] = [Math.cos(turn), Math.sin(turn)];
  return {
    ...mol,
    atoms: mol.atoms.map((a, i) => {
      if (!set.has(i)) return a;
      const r = [a.position[0] - c[0], a.position[1] - c[1], a.position[2] - c[2]];
      return { ...a, position: [c[0] + r[0] * ca - r[1] * sa + shift[0], c[1] + r[0] * sa + r[1] * ca + shift[1], c[2] + r[2] + shift[2]] as Vec3 };
    }),
  };
}

const rmsd = (a: Molecule, p: Vec3[], atoms: number[]) => {
  let s = 0;
  let n = 0;
  for (const i of atoms) {
    if (a.atoms[i].element === 'H') continue;
    s += [0, 1, 2].reduce((t, k) => t + (p[i][k] - a.atoms[i].position[k]) ** 2, 0);
    n++;
  }
  return Math.sqrt(s / n);
};

describe('the broom in a protein pocket', () => {
  const crystal = hideWaters(read('bromodomain-4cup.cif'));
  const ligand = ligandOf(crystal, 'ZYB');
  const centre = (() => {
    const c: Vec3 = [0, 0, 0];
    for (const i of ligand) for (let k = 0; k < 3; k++) c[k] += crystal.atoms[i].position[k] / ligand.length;
    return c;
  })();

  it('moves only the ligand and leaves the protein exactly where it was', () => {
    const r = pocketFit(crystal, { moving: ligand })!;
    expect(r.ligand).toEqual(ligand);
    expect(r.sideChainAtoms).toEqual([]);
    const moved = crystal.atoms.flatMap((a, i) => (r.positions[i].some((v, k) => Math.abs(v - a.position[k]) > 1e-9) ? [i] : []));
    expect(moved.every((i) => ligand.includes(i))).toBe(true);
  });

  it('leaves a ligand that already sits in its pocket roughly where it is, and improves the score', () => {
    const r = pocketFit(crystal, { moving: ligand })!;
    expect(r.shift).toBeLessThan(1.5);
    expect(r.scoreAfter).toBeLessThan(r.scoreBefore);
    expect(r.contacts).toContain('Asn1944'); // the residue a bromodomain ligand always touches
  });

  it('searches a badly placed ligand back into the pocket', () => {
    const away = displace(crystal, ligand, [3, -2.5, 1.5], 1.2);
    const before = pocketFit(away, { moving: ligand, search: false, starts: 1 })!.scoreBefore;
    expect(before).toBeGreaterThan(5); // it starts inside the protein: a big clash
    const r = pocketFit(away, { moving: ligand, center: centre })!;
    expect(r.searched).toBe(true);
    expect(r.scoreAfter).toBeLessThan(0);
    expect(r.clashes).toBe(0);
    // back in the pocket: its centre is near where the crystal put it (the turn it ends on may differ, since a flat
    // fragment like this one scores about the same either way up)
    const back: Vec3 = [0, 0, 0];
    for (const i of ligand) for (let k = 0; k < 3; k++) back[k] += r.positions[i][k] / ligand.length;
    expect(Math.hypot(back[0] - centre[0], back[1] - centre[1], back[2] - centre[2])).toBeLessThan(2.5);
    console.log('  displaced ligand: centre back within', Math.hypot(back[0] - centre[0], back[1] - centre[1], back[2] - centre[2]).toFixed(2), 'Å, atom RMSD', rmsd(crystal, r.positions, ligand).toFixed(2), 'Å');
  });

  it('relaxes a ligand bonded to the protein where it is, instead of searching', () => {
    const trypsin = hideWaters(read('trypsin-1gbt.cif'));
    const gbs = ligandOf(trypsin, 'GBS');
    const r = pocketFit(trypsin, { moving: gbs })!;
    expect(r.searched).toBe(false);
    expect(r.bondedTo).toBe('Ser195');
    expect(r.shift).toBeLessThan(1.5);
    expect(r.hbonds.length).toBeGreaterThan(3);
    expect(pocketFitMessage(trypsin, r)).toMatch(/bonded to Ser195/);
  });

  it('can let the side chains around the ligand move as well', () => {
    const r = pocketFit(crystal, { moving: ligand, flexibleSideChains: true })!;
    expect(r.sideChains.length).toBeGreaterThan(2);
    expect(r.sideChainAtoms.length).toBeGreaterThan(10);
    // backbone atoms never move, only side chains
    const backbone = r.sideChainAtoms.filter((i) => ['N', 'CA', 'C', 'O'].includes(crystal.atoms[i].name ?? ''));
    expect(backbone).toEqual([]);
  });

  it('reports the hydrogen bonds it made, with the residues named', () => {
    const away = displace(crystal, ligand, [1.5, -1, 0.5], 0.4);
    const r = pocketFit(away, { moving: ligand, center: centre })!;
    const msg = pocketFitMessage(away, r);
    expect(msg).toMatch(/score -?\d+\.\d → -?\d+\.\d kcal\/mol/);
    expect(msg).toMatch(/The rest of the protein was held still/);
    for (const h of r.hbonds) expect(h.distance).toBeLessThanOrEqual(3.5);
  });

  it('says when hidden waters near the ligand were left out', () => {
    const r = pocketFit(crystal, { moving: ligand })!;
    expect(pocketFitMessage(crystal, r)).toMatch(/hidden water/);
    // and the waters really were ignored: showing them changes the score
    const shown = { ...crystal, atoms: crystal.atoms.map(({ hidden: _h, ...rest }) => rest) };
    expect(pocketFit(shown, { moving: ligand })!.scoreBefore).not.toBe(r.scoreBefore);
  });

  it('fits a guest into a host with no residues at all (an ordinary structure, not a protein)', () => {
    const host = noResidues(crystal);
    const away = displace(host, ligand, [3, -2.5, 1.5], 1.2);
    const r = pocketFit(away, { moving: ligand, center: centre })!;
    expect(r.searched).toBe(true);
    expect(r.scoreAfter).toBeLessThan(r.scoreBefore);
    expect(r.scoreAfter).toBeLessThan(0);
    expect(r.clashes).toBe(0);
    const back: Vec3 = [0, 0, 0];
    for (const i of ligand) for (let k = 0; k < 3; k++) back[k] += r.positions[i][k] / ligand.length;
    expect(Math.hypot(back[0] - centre[0], back[1] - centre[1], back[2] - centre[2])).toBeLessThan(2.5);
    // nothing but the guest moved, and the wording follows the structure (no residues to name, no “pocket”)
    const moved = host.atoms.flatMap((a, i) => (r.positions[i].some((v, k) => Math.abs(v - a.position[k]) > 1e-9) ? [i] : []));
    expect(moved.every((i) => ligand.includes(i))).toBe(true);
    const msg = pocketFitMessage(away, r);
    expect(msg).toMatch(/rest of the structure was held still/);
    expect(msg).not.toMatch(/pocket|protein/);
  });

  it('gives nothing back when there is nothing to move', () => {
    expect(pocketFit(crystal, { moving: [] })).toBeNull();
  });
});
