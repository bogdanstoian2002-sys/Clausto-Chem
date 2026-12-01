import { element, isDummySymbol } from './elements';
import { BOND_TOLERANCE, type Atom, type Molecule } from './molecule';
import { superpose } from './rmsd';
import { add, scale, type Vec3 } from './vec';

/**
 * Setting up a transition-state search from the two ends of a reaction. Gaussian's QST2 takes the reactant and the
 * product and looks for the saddle point between them, which is much more likely to work than guessing a geometry
 * by hand — but it insists that the two files list **the same atoms in the same order**, and getting that right by
 * hand is where most people give up. So: check the pairing, say exactly which atoms do not line up, offer to put
 * the second structure into the first one's order, and interpolate between them for a QST3 guess.
 *
 * Nothing here is a calculation: it is the bookkeeping around one, which is the part that wastes an afternoon.
 */

export type PairingProblem = 'count' | 'formula' | 'order' | null;

export interface Pairing {
  /** null when the two can go into a QST2 as they are. */
  problem: PairingProblem;
  /** In plain words, for the panel. */
  say: string;
  /** Atom indices (of the reactant) whose element differs from the product's at the same index. */
  mismatched: number[];
}

const real = (mol: Molecule) => mol.atoms.filter((a) => !isDummySymbol(a.element));

const counts = (mol: Molecule) => {
  const m = new Map<string, number>();
  for (const a of real(mol)) m.set(a.element, (m.get(a.element) ?? 0) + 1);
  return m;
};

/** Whether the reactant and the product can go into one QST2 input as they stand, and what is wrong when they cannot. */
export function qstPairing(reactant: Molecule, product: Molecule): Pairing {
  const a = real(reactant);
  const b = real(product);
  if (!a.length || !b.length) return { problem: 'count', say: 'One of the two structures is empty.', mismatched: [] };
  if (a.length !== b.length) return { problem: 'count', say: `They have different numbers of atoms (${a.length} and ${b.length}). A reaction keeps every atom, so one of the two is missing something.`, mismatched: [] };
  const [ca, cb] = [counts(reactant), counts(product)];
  for (const [el, n] of ca) if ((cb.get(el) ?? 0) !== n) return { problem: 'formula', say: `They are not the same atoms: ${n} ${el} in the first and ${cb.get(el) ?? 0} in the second.`, mismatched: [] };
  const mismatched: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i].element !== b[i].element) mismatched.push(i);
  if (mismatched.length) return { problem: 'order', say: `The same atoms, but in a different order: ${mismatched.length} of ${a.length} do not line up. Gaussian reads the two lists position by position, so they must be put in the same order first.`, mismatched };
  return { problem: null, say: `${a.length} atoms, in the same order in both. Ready for a QST2.`, mismatched: [] };
}

/**
 * Put the product's atoms into the reactant's order: the closest free atom of the same element, once the two are
 * superposed. This is a guess — two atoms of the same element that swap places over the reaction (a hydride
 * shift, a rotating methyl) can be paired the wrong way round, and the caller is expected to say so. Returns the
 * product atom to take for each reactant atom, or null when the two are not the same atoms at all.
 */
export function matchOrder(reactant: Molecule, product: Molecule): { order: number[]; worst: number } | null {
  const pairing = qstPairing(reactant, product);
  if (pairing.problem === 'count' || pairing.problem === 'formula') return null;
  const a = reactant.atoms;
  const b = product.atoms;

  /** Take the closest free partner of the same element, closest pair first, so a clear pairing is made before a doubtful one takes its partner. */
  const assign = (at: (j: number) => Vec3) => {
    const options: { from: number; to: number; d: number }[] = [];
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (a[i].element === b[j].element) options.push({ from: i, to: j, d: dist(a[i].position, at(j)) });
    options.sort((p, q) => p.d - q.d);
    const order: number[] = new Array(a.length).fill(-1);
    const taken = new Set<number>();
    let worst = 0;
    let score = 0;
    for (const o of options) {
      if (order[o.from] !== -1 || taken.has(o.to)) continue;
      order[o.from] = o.to;
      taken.add(o.to);
      worst = Math.max(worst, o.d);
      score += o.d * o.d;
    }
    return order.some((o) => o === -1) ? null : { order, worst, score };
  };

  // Where the two were drawn in one frame (the usual case: the product was made by editing a copy of the reactant)
  // the positions can be compared as they are. Where they were not, the pairing found that way is still good enough
  // to superpose on, and pairing again in the common frame then does better; keep whichever fits more closely.
  let best = assign((j) => b[j].position);
  for (let round = 0; round < 2 && best; round++) {
    const fit = superpose(
      best.order.map((j) => b[j].position),
      a.map((x) => x.position),
    );
    if (!fit) break;
    const again = assign((j) => fit.apply(b[j].position));
    if (!again || again.score >= best.score - 1e-12) break;
    best = again;
  }
  return best && { order: best.order, worst: best.worst };
}

/** The product with its atoms in `order` (as `matchOrder` gives it), so the two files line up position by position. */
export function reorder(mol: Molecule, order: number[]): Molecule {
  const back = new Map(order.map((from, to) => [from, to]));
  return {
    ...mol,
    atoms: order.map((i) => mol.atoms[i]),
    bonds: mol.bonds.map((b) => ({ ...b, a: back.get(b.a) ?? b.a, b: back.get(b.b) ?? b.b })),
    groups: mol.groups.map((g) => ({ ...g, atoms: g.atoms.map((i) => back.get(i) ?? i) })),
  };
}

const dist = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/**
 * A geometry `t` of the way from the reactant (0) to the product (1), after putting the product on the reactant so
 * the two are not simply in different places. At t = 0.5 this is the midpoint, which is the usual QST3 guess.
 *
 * Straight lines between the two ends are a crude path — the real one curves — but for a saddle point that lies
 * between two minima the midpoint is close enough to start an optimisation from, and it is what QST2 builds its
 * own first guess out of.
 */
export function interpolate(reactant: Molecule, product: Molecule, t: number): Vec3[] | null {
  const a = reactant.atoms;
  const b = product.atoms;
  if (a.length !== b.length || !a.length) return null;
  const fit = superpose(
    b.map((x) => x.position),
    a.map((x) => x.position),
  );
  return a.map((x, i) => add(scale(x.position, 1 - t), scale(fit ? fit.apply(b[i].position) : b[i].position, t)));
}

export interface ChangingBond {
  i: number;
  j: number;
  /** Å in the reactant and in the product. */
  from: number;
  to: number;
  /** Bonded (within the usual tolerance) at each end. */
  bondedBefore: boolean;
  bondedAfter: boolean;
  kind: 'breaks' | 'forms' | 'changes';
}

/**
 * The distances that change most between the two ends: the bonds that break and form, which are the reaction. They
 * are also what to check the transition state against afterwards — its one imaginary frequency should move exactly
 * these atoms, and if it moves something else the search found the wrong saddle point.
 *
 * Pairs are judged bonded by the same covalent-radius rule the rest of the app uses, so this needs no bond list and
 * works on two geometries that were never drawn with bonds.
 */
export function changingBonds(reactant: { atoms: Atom[] }, product: { atoms: Atom[] }, opts: { minChange?: number; limit?: number } = {}): ChangingBond[] {
  const minChange = opts.minChange ?? 0.4;
  const a = reactant.atoms;
  const b = product.atoms;
  if (a.length !== b.length) return [];
  const radius = (el: string) => (isDummySymbol(el) ? -1 : (element(el)?.covalentRadius ?? 0.77));
  const out: ChangingBond[] = [];
  for (let i = 0; i < a.length; i++) {
    const ri = radius(a[i].element);
    if (ri < 0) continue;
    for (let j = i + 1; j < a.length; j++) {
      const rj = radius(a[j].element);
      if (rj < 0) continue;
      const cut = (ri + rj) * BOND_TOLERANCE;
      const from = dist(a[i].position, a[j].position);
      const to = dist(b[i].position, b[j].position);
      const bondedBefore = from <= cut;
      const bondedAfter = to <= cut;
      // only a pair that is bonded at one end is a bond breaking or forming; the rest is the molecule moving about
      if (!bondedBefore && !bondedAfter) continue;
      if (Math.abs(to - from) < minChange) continue;
      out.push({ i, j, from, to, bondedBefore, bondedAfter, kind: bondedBefore && !bondedAfter ? 'breaks' : !bondedBefore && bondedAfter ? 'forms' : 'changes' });
    }
  }
  out.sort((p, q) => Math.abs(q.to - q.from) - Math.abs(p.to - p.from));
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** How far the two ends are apart overall, after superposition: a sanity check that they are the same reaction. */
export function endsApart(reactant: Molecule, product: Molecule): number {
  const moved = interpolate(reactant, product, 1);
  if (!moved) return Number.NaN;
  return Math.sqrt(reactant.atoms.reduce((s, x, i) => s + dist(x.position, moved[i]) ** 2, 0) / reactant.atoms.length);
}

