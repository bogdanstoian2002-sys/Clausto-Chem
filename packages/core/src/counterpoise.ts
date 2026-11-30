import { isDummySymbol } from './elements';
import { components, formula, type Molecule } from './molecule';

/**
 * Interaction energies, and the error that spoils almost all of them.
 *
 * The energy of a hydrogen bond, a stacked pair, a ligand in a pocket: subtract the two parts from the whole
 * and you have it. Except that the whole has more basis functions than either part, so each part is described
 * better inside the complex than it was on its own, and some of the "interaction" you just measured is nothing
 * but that. This is **basis set superposition error**, it is always in the binding direction, and with a modest
 * basis set it is worth several kcal/mol: enough to turn a weak interaction into a strong one on paper.
 *
 * The fix is older than the problem is famous. Compute each part again *in the basis of the whole complex* —
 * its own atoms plus the other part's basis functions on empty centres — and subtract those instead. That is
 * the counterpoise correction, and Gaussian does all of it from one input: `counterpoise=2`, with every atom
 * told which fragment it belongs to.
 *
 * What this module does is work out the fragments, keep their charges honest, and say what the numbers mean.
 * What it cannot do is make a small basis set adequate: counterpoise corrects the superposition error, not the
 * basis set incompleteness that causes it.
 */

export interface FragmentInfo {
  /** 1-based, as Gaussian numbers fragments. */
  n: number;
  atoms: number[];
  formula: string;
  charge: number;
  multiplicity: number;
}

/** The pieces a structure falls into: whatever is not bonded to whatever else. */
export function fragmentsOf(mol: Molecule): number[][] {
  return components(mol).filter((c) => c.some((i) => !isDummySymbol(mol.atoms[i].element)));
}

/**
 * Fragment numbers for every atom, from the structure itself: each separate molecule is a fragment. Returns
 * null when there is nothing to split, because a counterpoise job on one molecule is a counterpoise job on
 * nothing.
 */
export function suggestFragments(mol: Molecule): number[] | null {
  const parts = fragmentsOf(mol);
  if (parts.length < 2) return null;
  const out = new Array<number>(mol.atoms.length).fill(0);
  parts.forEach((part, k) => part.forEach((i) => (out[i] = k + 1)));
  // a dummy atom belongs to no fragment; Gaussian would not know what to do with it either
  return out;
}

/** How many fragments the atoms are divided into, and which numbers are used. */
export function fragmentNumbers(mol: Molecule): number[] {
  return [...new Set(mol.atoms.map((a) => a.fragment).filter((n): n is number => !!n && n > 0))].sort((a, b) => a - b);
}

/** Each fragment with its atoms, formula and the charge and multiplicity the job gives it. */
export function fragmentTable(mol: Molecule): FragmentInfo[] {
  return fragmentNumbers(mol).map((n) => {
    const atoms = mol.atoms.map((_, i) => i).filter((i) => mol.atoms[i].fragment === n);
    const said = mol.job.fragments?.[n - 1];
    return { n, atoms, formula: formula(mol, atoms), charge: said?.charge ?? 0, multiplicity: said?.multiplicity ?? 1 };
  });
}

/** `counterpoise=N` from the route, or null when the route does not ask for one. */
export function counterpoiseCount(route: string): number | null {
  const m = /\bcounterpoise\s*=\s*\(?\s*(\d+)/i.exec(route);
  return m ? Number(m[1]) : null;
}

/** The route with `counterpoise=N` set (replacing any that was there), or removed when `n` is null. */
export function withCounterpoise(route: string, n: number | null): string {
  // a space in its place, or taking it out of the middle of a route would join the words either side
  const without = route.replace(/\bcounterpoise\s*=\s*\(?\s*\d+\s*\)?/gi, ' ').replace(/\s{2,}/g, ' ').trim();
  return n ? `${without} counterpoise=${n}` : without;
}

/**
 * Set the fragments on the atoms and the per-fragment charges on the job, and put `counterpoise=N` in the
 * route, so that the input written from this molecule is a counterpoise job and nothing else has to be done
 * by hand. `charges` is in fragment order; each one defaults to neutral and a singlet.
 */
export function setFragments(mol: Molecule, perAtom: number[], charges?: { charge: number; multiplicity: number }[]): Molecule {
  const used = [...new Set(perAtom.filter((n) => n > 0))].sort((a, b) => a - b);
  const renumber = new Map(used.map((n, k) => [n, k + 1]));
  const atoms = mol.atoms.map((a, i) => {
    const n = renumber.get(perAtom[i] ?? 0);
    const next = { ...a };
    if (n) next.fragment = n;
    else delete next.fragment;
    return next;
  });
  const fragments = used.map((_, k) => charges?.[k] ?? { charge: 0, multiplicity: 1 });
  return { ...mol, atoms, job: { ...mol.job, fragments, route: withCounterpoise(mol.job.route, used.length || null) } };
}

/** Every trace of the counterpoise job taken off again. */
export function clearFragments(mol: Molecule): Molecule {
  const atoms = mol.atoms.map((a) => {
    if (a.fragment === undefined) return a;
    const next = { ...a };
    delete next.fragment;
    return next;
  });
  const job = { ...mol.job, route: withCounterpoise(mol.job.route, null) };
  delete job.fragments;
  return { ...mol, atoms, job };
}

/**
 * What a counterpoise job of this size costs and gives back, in plain numbers. Gaussian runs the complex and
 * then each fragment twice: once in its own basis and once in the complex's. That is 1 + 2N energies, which is
 * why a counterpoise job takes about three times as long as the complex alone for two fragments.
 */
export function counterpoiseCost(fragments: number): { energies: number; roughlyTimes: number } {
  return { energies: 1 + 2 * fragments, roughlyTimes: 1 + fragments };
}
