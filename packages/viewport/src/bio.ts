import { create } from 'zustand';
import { type Molecule, type Vec3, atomsNear, centroid, components, isBiomolecule, residueGroups, residueOf, waterAtoms } from '@clausto/core';
import type { RenderStyle } from './store';

/**
 * Showing part of a big structure: the site around a ligand (atoms within a radius, as whole residues) with the rest
 * hidden or left as cartoon, and how each atom is drawn when parts of the molecule have their own look.
 */
export interface Zone {
  /** The tab the site belongs to (atom indices only mean something there). */
  tab: number | null;
  /** The atoms at the middle of the site (a ligand, a residue, the selection). */
  center: number[];
  radius: number;
  /** Show only what is within the radius. */
  on: boolean;
  /** Keep the cartoon of the rest of the protein while the site is shown. */
  keepCartoon: boolean;
  /** The broom may move the side chains of the site too (not only the ligand). */
  flexible: boolean;
  /** The broom always looks for a new pose (otherwise only when the ligand starts in a poor spot). */
  search: boolean;
  /** Where the site is (the centre of `center` when it was chosen), kept for when those atoms are deleted. */
  point: Vec3 | null;
}

export const useZone = create<Zone & { set: (patch: Partial<Zone>) => void }>((set) => ({
  tab: null,
  center: [],
  radius: 6,
  on: false,
  keepCartoon: true,
  flexible: false,
  search: false,
  point: null,
  set: (patch) => set(patch),
}));

const zoneCache = new WeakMap<object, { key: string; atoms: Set<number> }>();

/** Atoms of the shown site (whole residues within the radius of the center), or null when no site is shown. */
export function zoneAtoms(mol: Molecule, zone: Zone, tab: number): Set<number> | null {
  if (!zone.on || zone.tab !== tab || !zone.center.length) return null;
  const center = zone.center.filter((i) => i < mol.atoms.length);
  if (!center.length) return null;
  const key = `${center.join(',')}|${zone.radius}`;
  const hit = zoneCache.get(mol.atoms);
  if (hit && hit.key === key) return hit.atoms;
  const atoms = new Set(atomsNear(mol, center, zone.radius, mol.atoms.some((a) => a.res) ? 'residue' : 'molecule'));
  zoneCache.set(mol.atoms, { key, atoms });
  return atoms;
}

/** Sugar–phosphate atoms of a nucleotide: drawn by the cartoon's tube; the base stays as sticks. */
const NA_BACKBONE = new Set(['P', 'OP1', 'OP2', 'OP3', 'O1P', 'O2P', 'O3P', "O5'", "C5'", "C4'", "O4'", "C3'", "O3'", "C2'", "O2'", "C1'", "H5'", "H5''", "H4'", "H3'", "H2'", "H2''", "H1'", "HO2'", "HO3'", "HO5'"]);

/**
 * How each atom is drawn: a style, or null when it is not drawn as an atom (hidden, inside the cartoon, or outside
 * the shown site). An atom's own look wins over the view's style; "cartoon" only means something on protein and
 * nucleic-acid residues (anything else keeps the view's style).
 */
export function atomLooks(mol: Molecule, style: RenderStyle, zone: Set<number> | null): (RenderStyle | null)[] {
  return mol.atoms.map((a, i) => {
    let look: RenderStyle | null = (a.look ?? style) as RenderStyle | 'cartoon' as RenderStyle;
    if ((a.look as string) === 'cartoon') {
      const g = residueOf(mol, i);
      if (!g || (g.kind !== 'protein' && g.kind !== 'nucleic')) look = style;
      else if (g.kind === 'nucleic' && !NA_BACKBONE.has(a.name ?? '')) look = 'tube';
      else look = null;
    }
    if (zone) {
      if (!zone.has(i)) look = null;
      else if (look === null) look = style === 'spacefill' ? 'ballstick' : style;
    }
    return look;
  });
}

/** True when an atom's residue is drawn as cartoon (its CA, or P for nucleotides, has the cartoon look). */
export function cartoonOn(mol: Molecule, atoms: number[]): boolean {
  for (const i of atoms) {
    const a = mol.atoms[i];
    if ((a.name === 'CA' || a.name === 'P' || a.name === "C4'") && !a.hidden) return a.look === 'cartoon';
  }
  return false;
}

/**
 * How a protein or nucleic acid first shows when opened: chains as cartoon, ligands, ions and other molecules as balls
 * and sticks, waters hidden. Structures that already carry looks (a restored tab) are left as they are.
 */
export function withBioDefaults(mol: Molecule): Molecule {
  if (!isBiomolecule(mol) || mol.atoms.some((a) => a.look)) return mol;
  const waters = new Set(waterAtoms(mol));
  const atoms = mol.atoms.map((a, i) => {
    const g = residueOf(mol, i);
    if (g && (g.kind === 'protein' || g.kind === 'nucleic')) return { ...a, look: 'cartoon' as const };
    if (waters.has(i)) return { ...a, hidden: true };
    return a;
  });
  return { ...mol, atoms };
}

/** The ligands of a structure (not waters, ions or chains), largest first, with the atoms added by hand as one entry. */
export function ligandsOf(mol: Molecule): { label: string; atoms: number[]; added?: boolean }[] {
  const out: { label: string; atoms: number[]; added?: boolean; heavy: number }[] = [];
  for (const g of residueGroups(mol)) {
    if (g.kind !== 'ligand') continue;
    out.push({ label: `${g.res.name} ${g.res.seq}${g.res.chain.trim() ? ` (${g.res.chain})` : ''}`, atoms: g.atoms, heavy: g.atoms.filter((i) => mol.atoms[i].element !== 'H').length });
  }
  out.sort((a, b) => b.heavy - a.heavy);
  const added = mol.atoms.flatMap((a, i) => (a.res ? [] : [i]));
  if (added.length) out.unshift({ label: 'Added by hand', atoms: added, added: true, heavy: 0 });
  return out.map(({ heavy: _h, ...rest }) => rest);
}

export type BroomPlan =
  | { kind: 'whole' }
  | { kind: 'error'; message: string }
  | { kind: 'pocket'; moving: number[]; center?: Vec3; flexibleSideChains: boolean; search?: boolean };

/**
 * What the broom does on this structure. Proteins: only the ligand moves (the selection, else the site's centre,
 * else what was added by hand, else the largest ligand) and the rest holds still; anything else: the usual clean-up.
 */
export function broomPlan(mol: Molecule, selection: number[], zone: Zone, tab: number): BroomPlan {
  if (!isBiomolecule(mol)) return { kind: 'whole' };
  const shown = (i: number) => i < mol.atoms.length && !mol.atoms[i].hidden;
  const polymer = (i: number) => {
    const k = residueOf(mol, i)?.kind;
    return k === 'protein' || k === 'nucleic' || k === 'water';
  };
  const ligands = ligandsOf(mol);
  const inTab = zone.tab === tab;
  const zoneCenter = inTab ? zone.center.filter(shown) : [];
  let moving: number[] = [];
  if (selection.length) moving = selection.filter(shown);
  else if (zoneCenter.some((i) => !polymer(i))) moving = zoneCenter.filter((i) => !polymer(i));
  else {
    const added = ligands.find((l) => l.added);
    if (added) {
      // the hand-built molecules (each whole), not stray atoms bonded to the protein
      const set = new Set(added.atoms);
      moving = components(mol)
        .filter((c) => c.every((i) => set.has(i)))
        .flat()
        .filter(shown);
    }
    if (!moving.length) moving = ligands.find((l) => !l.added)?.atoms.filter(shown) ?? [];
  }
  if (!moving.length) {
    if (mol.atoms.length <= 300) return { kind: 'whole' };
    return { kind: 'error', message: 'No ligand to fit. Select the atoms the broom should move; the rest of the protein stays still' };
  }
  const movingSet = new Set(moving);
  // the pocket: the site's centre when it is something else, else where the site was, else the largest other ligand
  let center: Vec3 | undefined;
  const otherCenter = zoneCenter.filter((i) => !movingSet.has(i));
  if (otherCenter.length) center = centroid(mol.atoms, otherCenter);
  else if (inTab && zone.point && !zoneCenter.length) center = zone.point;
  else if (!zoneCenter.length) {
    const other = ligands.find((l) => !l.added && l.atoms.every((i) => !movingSet.has(i)) && ligands.some((m) => m.added && m.atoms.some((i) => movingSet.has(i))));
    if (other) center = centroid(mol.atoms, other.atoms);
  }
  return { kind: 'pocket', moving, center, flexibleSideChains: zone.flexible, search: zone.search || undefined };
}
