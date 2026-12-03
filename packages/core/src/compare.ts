import { type Molecule } from './molecule';
import type { Vec3 } from './vec';
import { type Superposition, superpose } from './rmsd';
import { type ResidueGroup, residueGroups, residueLabel } from './residues';

/**
 * Comparing one structure with another: pair the atoms up, put one on the other, and say how far each one ends from
 * its partner. What a chemist asks of two geometries - an optimized structure against the X-ray one, a docked pose
 * against the crystal pose, one conformer against the next - without leaving the app to run a fitting script.
 */
export type HowMatched = 'order' | 'heavy' | 'residues' | 'backbone';

export const HOW_MATCHED_LABEL: Record<HowMatched, string> = {
  order: 'atom by atom, in file order',
  heavy: 'heavy atoms in file order (hydrogens left out)',
  residues: 'by residue and atom name',
  backbone: 'by residue, backbone atoms only',
};

export interface Comparison {
  how: HowMatched;
  /** Atom of this structure -> atom of the other one. */
  pairs: { from: number; onto: number }[];
  /** After the best superposition, in Å. */
  rmsd: number;
  /** Deviation of each paired atom, in Å. */
  deviation: Map<number, number>;
  /** The atoms that moved most, worst first. */
  worst: { from: number; onto: number; deviation: number }[];
  /** Per residue, worst first (only when the atoms were matched by residue). */
  byResidue: { label: string; atoms: number[]; rmsd: number }[];
  superposition: Superposition;
  /** Where each atom of this structure goes when it is put on the other one. */
  positions: Vec3[];
}

const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'P', "O5'", "C5'", "C4'", "C3'", "O3'"]);
const heavy = (mol: Molecule, i: number) => mol.atoms[i].element !== 'H' && mol.atoms[i].element !== 'X' && mol.atoms[i].element !== 'Bq';

/** Atoms by residue key and atom name, for matching two structures of the same molecule residue by residue. */
function byName(mol: Molecule, groups: ResidueGroup[]) {
  const map = new Map<string, number>();
  for (const g of groups) for (const i of g.atoms) if (mol.atoms[i].name) map.set(`${g.key}|${mol.atoms[i].name}`, i);
  return map;
}

export interface CompareOptions {
  /** Leave the hydrogens out (the default: they are often missing from one of the two, and they move most). */
  withHydrogens?: boolean;
  /** Only the backbone (a protein): the fold, not the side chains. */
  backboneOnly?: boolean;
  /** Only these atoms of this structure (a ligand, a pocket, the selection). */
  only?: number[] | null;
}

/**
 * Pair the atoms of `mol` with those of `other` and superpose. Residues first (the same residue and atom name, so a
 * structure with a missing loop still matches), then plain file order; hydrogens are left out unless asked for.
 * Returns null when the two cannot be matched at all.
 */
export function compareStructures(mol: Molecule, other: Molecule, opts: CompareOptions = {}): Comparison | null {
  const keepH = opts.withHydrogens ?? false;
  const only = opts.only?.length ? new Set(opts.only) : null;
  const want = (i: number) => (keepH || heavy(mol, i)) && (!only || only.has(i));

  const mine = residueGroups(mol);
  const theirs = residueGroups(other);
  let how: HowMatched = 'order';
  let pairs: { from: number; onto: number }[] = [];
  if (mine.length && theirs.length) {
    const theirAtoms = byName(other, theirs);
    for (const g of mine) {
      for (const i of g.atoms) {
        if (!want(i)) continue;
        if (opts.backboneOnly && !BACKBONE.has(mol.atoms[i].name ?? '')) continue;
        const j = theirAtoms.get(`${g.key}|${mol.atoms[i].name}`);
        if (j !== undefined && other.atoms[j].element === mol.atoms[i].element) pairs.push({ from: i, onto: j });
      }
    }
    how = opts.backboneOnly ? 'backbone' : 'residues';
  }
  if (pairs.length < 2) {
    // no residues to go by (or nothing matched): the atoms in file order, as long as the elements line up
    const a = mol.atoms.flatMap((_, i) => (want(i) ? [i] : []));
    if (only) {
      // part of a structure against the same part of the other one: only possible atom for atom, so the two files
      // have to hold the same atoms in the same order (two outputs of one molecule, two frames, two conformers)
      if (mol.atoms.length !== other.atoms.length || a.some((i) => other.atoms[i].element !== mol.atoms[i].element)) return null;
      pairs = a.map((i) => ({ from: i, onto: i }));
    } else {
      const b = other.atoms.flatMap((_, j) => (keepH || heavy(other, j) ? [j] : []));
      if (a.length !== b.length || a.some((i, k) => mol.atoms[i].element !== other.atoms[b[k]].element)) return null;
      pairs = a.map((i, k) => ({ from: i, onto: b[k] }));
    }
    how = keepH ? 'order' : 'heavy';
  }
  if (pairs.length < 2) return null;

  const sp = superpose(
    pairs.map((p) => mol.atoms[p.from].position),
    pairs.map((p) => other.atoms[p.onto].position),
  );
  if (!sp) return null;
  const positions = mol.atoms.map((a) => sp.apply(a.position));
  const deviation = new Map<number, number>();
  for (const p of pairs) {
    const q = positions[p.from];
    const r = other.atoms[p.onto].position;
    deviation.set(p.from, Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]));
  }
  const worst = pairs
    .map((p) => ({ ...p, deviation: deviation.get(p.from)! }))
    .sort((x, y) => y.deviation - x.deviation)
    .slice(0, 20);
  const byResidue: Comparison['byResidue'] = [];
  if (how === 'residues' || how === 'backbone') {
    const paired = new Set(pairs.map((p) => p.from));
    for (const g of mine) {
      const atoms = g.atoms.filter((i) => paired.has(i));
      if (!atoms.length) continue;
      const s = atoms.reduce((t, i) => t + deviation.get(i)! ** 2, 0) / atoms.length;
      byResidue.push({ label: residueLabel(g.res, true), atoms: g.atoms, rmsd: Math.sqrt(s) });
    }
    byResidue.sort((x, y) => y.rmsd - x.rmsd);
  }
  return { how, pairs, rmsd: sp.rmsd, deviation, worst, byResidue, superposition: sp, positions };
}
