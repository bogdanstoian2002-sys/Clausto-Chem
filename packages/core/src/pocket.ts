import { addHydrogens } from './hydrogens';
import { type Atom, type Molecule, idealBondLength } from './molecule';
import { type ResidueGroup, atomsNear, residueCharge, residueGroups, residueLabel } from './residues';
import { backboneSegments } from './secondary';
import { add, distance, normalize, scale, sub } from './vec';

/**
 * Setting up calculations on the active site of a protein: hydrogens at pH 7, the charge, a cluster model cut out of
 * the protein with hydrogen caps, and ONIOM layers (the pocket at a high level, the rest at a low level).
 */

/** The first and last amino acid of each chain (the real ends, not gaps where residues are missing from the file). */
function chainEnds(mol: Molecule) {
  const firstOfChain = new Set<string>();
  const lastOfChain = new Set<string>();
  const last = new Map<string, string>();
  for (const seg of backboneSegments(mol)) {
    const chain = seg[0].group.res.chain;
    if (![...firstOfChain].some((k) => k.startsWith(`${chain}|`))) firstOfChain.add(seg[0].group.key);
    last.set(chain, seg[seg.length - 1].group.key);
  }
  for (const k of last.values()) lastOfChain.add(k);
  return { firstOfChain, lastOfChain };
}

/** Usual protonation at pH 7: Asp/Glu carboxylates, Lys NH3+, Arg guanidinium, neutral His (H on NE2), charged ends. */
export function protonationValences(mol: Molecule): Map<number, number> {
  const v = new Map<number, number>();
  const { firstOfChain, lastOfChain } = chainEnds(mol);
  for (const g of residueGroups(mol)) {
    const at = (name: string) => g.atoms.find((i) => mol.atoms[i].name === name);
    const set = (name: string, val: number) => {
      const i = at(name);
      if (i !== undefined) v.set(i, val);
    };
    const n = g.res.name.toUpperCase();
    if (n === 'ASP') set('OD2', 1);
    if (n === 'GLU') set('OE2', 1);
    if (n === 'LYS') set('NZ', 4);
    if (n === 'ARG') set('NH2', 4);
    if (n === 'CYM') set('SG', 1);
    if (firstOfChain.has(g.key) && g.kind === 'protein') set('N', 4);
    if (lastOfChain.has(g.key) && g.kind === 'protein') set('OXT', 1);
  }
  return v;
}

/** Hydrogens for a protein (and its ligands) at pH 7; only for `only` when given. New H atoms join their residues. */
export function protonate(mol: Molecule, only?: number[]): { mol: Molecule; added: number } {
  return addHydrogens(mol, only, { valence: protonationValences(mol) });
}

/** Charged groups among `atoms` (all when not given), as the residues and their charge, for the charge estimate. */
export function chargedGroups(mol: Molecule, atoms?: number[]): { label: string; charge: number }[] {
  const inside = atoms ? new Set(atoms) : null;
  /** A residue cut out of a protein carries hydrogen caps (HL1…): its backbone ends are capped, not charged. */
  const capped = (g: ResidueGroup) => g.atoms.some((i) => mol.atoms[i].name?.startsWith('HL'));
  const has = (g: ResidueGroup, name: string) => g.atoms.some((i) => mol.atoms[i].name === name && (!inside || inside.has(i)));
  const out: { label: string; charge: number }[] = [];
  const { firstOfChain, lastOfChain } = chainEnds(mol);
  for (const g of residueGroups(mol)) {
    const n = g.res.name.toUpperCase();
    let q = 0;
    if (n === 'ASP' && has(g, 'OD1') && has(g, 'OD2')) q = -1;
    else if (n === 'GLU' && has(g, 'OE1') && has(g, 'OE2')) q = -1;
    else if (n === 'LYS' && has(g, 'NZ')) q = 1;
    else if (n === 'ARG' && has(g, 'CZ')) q = 1;
    else if ((n === 'HIP' || n === 'HSP') && has(g, 'NE2')) q = 1;
    else if (g.kind === 'ion' && g.atoms.some((i) => !inside || inside.has(i))) q = residueCharge(n);
    if (q) out.push({ label: residueLabel(g.res, true), charge: q });
    if (g.kind === 'protein' && firstOfChain.has(g.key) && has(g, 'N') && !capped(g)) out.push({ label: `${residueLabel(g.res, true)} N-terminus`, charge: 1 });
    if (g.kind === 'protein' && lastOfChain.has(g.key) && has(g, 'OXT') && !capped(g)) out.push({ label: `${residueLabel(g.res, true)} C-terminus`, charge: -1 });
  }
  return out;
}

/** The charge of a protein or pocket at pH 7 (ligands counted as neutral). */
export function estimateCharge(mol: Molecule, atoms?: number[]): number {
  return chargedGroups(mol, atoms).reduce((s, g) => s + g.charge, 0);
}

export interface CutResult {
  mol: Molecule;
  /** Hydrogen caps added where bonds were cut. */
  caps: number;
  /** Atoms held in place (the cut ends). */
  frozen: number;
  charge: number;
  charged: { label: string; charge: number }[];
}

const CAP_LENGTH: Record<string, number> = { C: 1.09, N: 1.01, O: 0.96, S: 1.34, P: 1.42 };

/**
 * Cut the atoms `keep` out of a structure as a cluster model: every bond to an atom left behind becomes a C–H (N–H…)
 * bond along the same direction, and (when asked) the atoms where the protein was cut are frozen so the model keeps
 * the shape the protein gave it. The charge is estimated from the charged groups that are kept.
 */
export function cutCluster(mol: Molecule, keep: number[], opts: { freezeCut?: boolean } = {}): CutResult {
  const set = new Set(keep);
  const order = [...set].sort((a, b) => a - b);
  const map = new Map(order.map((i, k) => [i, k]));
  const atoms: Atom[] = order.map((i) => {
    const { hidden: _h, look: _l, layer: _y, ...a } = mol.atoms[i];
    return { ...a, position: [...a.position] as Atom['position'] };
  });
  const bonds = mol.bonds.filter((b) => map.has(b.a) && map.has(b.b)).map((b) => ({ ...b, a: map.get(b.a)!, b: map.get(b.b)! }));
  let caps = 0;
  const cutAt = new Set<number>();
  for (const b of mol.bonds) {
    const inA = set.has(b.a);
    const inB = set.has(b.b);
    if (inA === inB) continue;
    const [i, j] = inA ? [b.a, b.b] : [b.b, b.a];
    const a = mol.atoms[i];
    if (a.element === 'H') continue;
    const len = CAP_LENGTH[a.element] ?? idealBondLength(a.element, 'H');
    const dir = normalize(sub(mol.atoms[j].position, a.position));
    const k = map.get(i)!;
    const h: Atom = { element: 'H', position: add(a.position, scale(dir, len)) };
    if (a.res) {
      h.res = a.res;
      h.name = `HL${++caps}`;
    } else caps++;
    atoms.push(h);
    bonds.push({ a: k, b: atoms.length - 1, order: 1 });
    cutAt.add(k);
    if (opts.freezeCut) h.frozen = true;
  }
  if (opts.freezeCut) for (const k of cutAt) atoms[k] = { ...atoms[k], frozen: true };
  const charged = chargedGroups(mol, keep);
  const charge = charged.reduce((s, g) => s + g.charge, 0);
  const out: Molecule = { atoms, bonds, groups: [], job: { ...mol.job, charge, modelCharge: undefined } };
  return { mol: out, caps, frozen: opts.freezeCut ? cutAt.size + caps : 0, charge, charged };
}

/** The pocket: residues with an atom within `radius` Å of the `center` atoms (a ligand), plus the center. */
export function pocketAtoms(mol: Molecule, center: number[], radius: number): number[] {
  return atomsNear(mol, center, radius, 'residue');
}

/**
 * ONIOM layers: the pocket or region (and whatever is in it) high, everything else low; atoms farther than
 * `freezeBeyond` Å from the center are frozen (they keep the structure's shape and save time). `whole` says what the
 * frozen edge keeps together, as for the region itself: whole residues (a protein), whole molecules, or atoms alone.
 * Returns the new molecule and the counts.
 */
export function oniomLayers(mol: Molecule, high: number[], opts: { freezeBeyond?: number; center?: number[]; whole?: 'atom' | 'residue' | 'molecule' } = {}) {
  const hi = new Set(high);
  let far = new Set<number>();
  if (opts.freezeBeyond && opts.center?.length) {
    const near = new Set(atomsNear(mol, opts.center, opts.freezeBeyond, opts.whole ?? 'residue'));
    far = new Set(mol.atoms.map((_, i) => i).filter((i) => !near.has(i)));
  }
  const atoms = mol.atoms.map((a, i) => {
    const b: Atom = { ...a, layer: hi.has(i) ? 'H' : 'L' };
    if (far.has(i)) b.frozen = true;
    else delete b.frozen;
    return b;
  });
  const cut = mol.bonds.filter((b) => hi.has(b.a) !== hi.has(b.b)).length;
  const modelCharge = estimateCharge(mol, high);
  const charge = estimateCharge(mol);
  return { mol: { ...mol, atoms, job: { ...mol.job, charge, modelCharge } } as Molecule, high: hi.size, low: mol.atoms.length - hi.size, frozen: far.size, links: cut, charge, modelCharge };
}

/** Distance from each atom to the nearest of the center atoms (for "how far is this from the ligand"). */
export function nearestDistance(mol: Molecule, i: number, center: number[]): number {
  let best = Infinity;
  for (const c of center) best = Math.min(best, distance(mol.atoms[i].position, mol.atoms[c].position));
  return best;
}
