import { create } from 'zustand';
import { type Molecule, bioSummary, components, formula, residueLabel } from '@clausto/core';

/**
 * Working on one part of a structure: a chain, a ligand, a group or one of several molecules is selected, a click on
 * the empty view asks whether to work on that part only (the rest is hidden, the part stays selected without its
 * glow) or to drop the selection.
 */

/** A whole part of the structure that the selection is, by name, and what working on it alone keeps shown. */
export interface SelectedPart {
  name: string;
  /** The atoms that stay shown: the part, and for a chain everything else the PDB file lists under its letter. */
  keep: number[];
  /** How many shown atoms working on it alone would hide. */
  hides: number;
}

const same = (mol: Molecule, sel: Set<number>, atoms: number[]) => {
  let n = 0;
  for (const i of atoms) {
    if (mol.atoms[i]?.hidden) continue;
    if (!sel.has(i)) return false;
    n++;
  }
  return n === sel.size;
};

const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * The part the selection is, when it is a whole one (a chain or several, a ligand, an ion, a group, one of several
 * molecules) and something else is shown beside it. A few atoms picked by hand, or everything, is not a part.
 */
export function selectedPart(mol: Molecule, selection: number[]): SelectedPart | null {
  const sel = new Set(selection.filter((i) => i < mol.atoms.length && !mol.atoms[i].hidden));
  if (sel.size < 2) return null;
  const shown = mol.atoms.reduce((n, a) => n + (a.hidden ? 0 : 1), 0);
  if (sel.size >= shown) return null;
  const part = (name: string, keep: number[]): SelectedPart => {
    const k = new Set(keep);
    return { name, keep, hides: mol.atoms.reduce((n, a, i) => n + (a.hidden || k.has(i) ? 0 : 1), 0) };
  };
  for (const g of mol.groups) if (g.atoms.length && same(mol, sel, g.atoms)) return part(g.name, [...sel]);
  if (mol.atoms.some((a) => a.res)) {
    const sum = bioSummary(mol);
    const chains = sum.chains.filter((c) => c.residues.some((r) => r.atoms.some((i) => sel.has(i))));
    if (chains.length && same(mol, sel, chains.flatMap((c) => c.residues.flatMap((r) => r.atoms)))) {
      // a chain in a PDB file is more than its residues: the ligand in its pocket, its ions and waters carry its letter
      const ids = new Set(chains.map((c) => c.id));
      const keep = mol.atoms.flatMap((a, i) => (sel.has(i) || (a.res && ids.has(a.res.chain)) ? [i] : []));
      return part(chains.length === 1 ? `Chain ${chains[0].id}` : `Chains ${and(chains.map((c) => c.id))}`, keep);
    }
    for (const g of [...sum.ligands, ...sum.ions]) if (same(mol, sel, g.atoms)) return part(residueLabel(g.res), [...sel]);
  }
  const parts = components(mol);
  if (parts.length > 1) {
    const whole = parts.filter((c) => c.some((i) => sel.has(i)));
    if (whole.length && same(mol, sel, whole.flat())) return part(whole.length === 1 ? formula(mol, whole[0]) || 'this molecule' : `the ${whole.length} selected molecules`, [...sel]);
  }
  return null;
}

/** The question asked after a click on the empty view with a part selected, where the click was (client pixels). */
export interface PartOffer extends SelectedPart {
  x: number;
  y: number;
  tab: number;
}

export const usePartOffer = create<{ offer: PartOffer | null; set: (offer: PartOffer | null) => void }>((set) => ({
  offer: null,
  set: (offer) => set({ offer }),
}));

/** The part being worked on alone in one tab: what is selected, what was hidden for it, and whether it glows. */
export interface Focus {
  tab: number | null;
  name: string;
  atoms: number[];
  /** The atoms hidden to work on it alone (shown again by "Show everything"). */
  hid: number[];
  /** Atom count when it started: atoms added or deleted since make the indices mean something else. */
  count: number;
  /** Light the part up anyway (normally off: everything shown is the part). */
  highlight: boolean;
}

export const useFocus = create<Focus & { set: (patch: Partial<Focus>) => void; clear: () => void }>((set) => ({
  tab: null,
  name: '',
  atoms: [],
  hid: [],
  count: 0,
  highlight: false,
  set: (patch) => set(patch),
  clear: () => set({ tab: null, name: '', atoms: [], hid: [], count: 0, highlight: false }),
}));

/** The rest is still hidden (undo or Alt+H showing it again ends working on the part alone). */
const restHidden = (focus: Focus, mol: Molecule) => !focus.hid.length || focus.hid.some((i) => mol.atoms[i]?.hidden);

/** True when the selection is the part being worked on in this tab (it then goes without its glow unless asked). */
export function selectionIsFocus(focus: Focus, tab: number, mol: Molecule, selection: number[]): boolean {
  if (focus.tab !== tab || focus.count !== mol.atoms.length || selection.length !== focus.atoms.length) return false;
  const s = new Set(focus.atoms);
  return selection.every((i) => s.has(i)) && restHidden(focus, mol);
}

/**
 * Whether a part is being worked on alone in this tab: while what was hidden for it stays hidden, or, when nothing
 * had to be hidden, while it stays selected.
 */
export function focusActive(focus: Focus, tab: number, mol: Molecule, selection: number[]): boolean {
  if (focus.tab !== tab || focus.count !== mol.atoms.length) return false;
  return focus.hid.length ? restHidden(focus, mol) : selectionIsFocus(focus, tab, mol, selection);
}
