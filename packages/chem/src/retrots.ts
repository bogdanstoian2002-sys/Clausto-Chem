import type * as OCLNamespace from 'openchemlib';
import { element, moleculeFromAtoms, superpose, reorder, qstPairing, type Atom, type Molecule, type Vec3 } from '@clausto/core';
import { broom } from './broom';
import type { OCLModule } from './ocl';

/**
 * The two ends of one step, ready for a transition-state search (Gaussian's opt=QST2, ORCA's NEB-TS).
 *
 * Both want the reactants and the products as **one structure each, with the same atoms in the same order**, and
 * placed so that the atoms that react are near each other: a QST2 between two molecules that sit 10 Å apart
 * spends its time bringing them together and usually fails. So the step comes in as an atom-mapped reaction
 * SMILES (each heavy atom numbered the same on both sides), and:
 *
 * 1. every fragment gets a 3D shape (OpenChemLib's conformer, cleaned with the force field);
 * 2. the main product goes at the origin, and each reactant is laid onto the product atoms it becomes, so the
 *    reactants meet where the new bonds form; the by-products are then laid onto the reactant atoms they came from;
 * 3. fragments that end up on top of each other are pushed apart to a contact distance (a reactant complex, not
 *    the transition state itself);
 * 4. the product atoms are put into the reactants' order: heavy atoms by their map number, hydrogens by the heavy
 *    atom they sit on (and, for a hydrogen that moves, by distance).
 *
 * The result is a starting point for the search, not a transition state.
 */

export interface StepEnds {
  reactants: Molecule;
  products: Molecule;
  /** Bonds made and broken, as "C12–N9", for the notes. */
  formed: string[];
  broken: string[];
  notes: string[];
}

interface Piece {
  atoms: Atom[];
  /** Map number of each atom (0 for hydrogens and anything unmapped). */
  maps: number[];
  /** The heavy atom each hydrogen sits on (index in this piece), -1 for heavy atoms. */
  host: number[];
  charge: number;
}

/** A fragment of the reaction in 3D, its atom-map numbers kept. */
function piece(OCL: OCLModule, frag: OCLNamespace.Molecule): Piece {
  const m = frag.getCompactCopy();
  m.addImplicitHydrogens();
  m.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  if (m.getAllAtoms() > 1) new OCL.ConformerGenerator(1).getOneConformerAsMolecule(m);
  const atoms: Atom[] = [];
  const maps: number[] = [];
  const host: number[] = [];
  let charge = 0;
  for (let i = 0; i < m.getAllAtoms(); i++) {
    atoms.push({ element: m.getAtomLabel(i), position: [m.getAtomX(i), m.getAtomY(i), m.getAtomZ(i)] });
    maps.push(m.getAtomicNo(i) === 1 ? 0 : m.getAtomMapNo(i));
    host.push(m.getAtomicNo(i) === 1 && m.getAllConnAtoms(i) ? m.getConnAtom(i, 0) : -1);
    charge += m.getAtomCharge(i);
  }
  if (atoms.length > 2) {
    try {
      const cleaned = broom(OCL, moleculeFromAtoms(atoms)).mol;
      if (cleaned.atoms.length === atoms.length && cleaned.atoms.every((a, i) => a.element === atoms[i].element)) cleaned.atoms.forEach((a, i) => (atoms[i] = { ...atoms[i], position: a.position }));
    } catch {
      /* the conformer is good enough to start from */
    }
  }
  return { atoms, maps, host, charge };
}

const centroid = (ps: Vec3[]): Vec3 => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / Math.max(1, ps.length)) as Vec3;
const dist = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const radius = (p: Piece) => {
  const c = centroid(p.atoms.map((a) => a.position));
  return Math.max(0.8, ...p.atoms.map((a) => dist(a.position, c)));
};
const shift = (p: Piece, d: Vec3) => p.atoms.forEach((a, i) => (p.atoms[i] = { ...a, position: [a.position[0] + d[0], a.position[1] + d[1], a.position[2] + d[2]] }));

/** Lay `p` onto the positions its mapped atoms have in `at` (map number -> position). Returns how many atoms it was laid on. */
function layOnto(p: Piece, at: Map<number, Vec3>): number {
  const from: Vec3[] = [];
  const onto: Vec3[] = [];
  p.maps.forEach((m, i) => {
    const q = m ? at.get(m) : undefined;
    if (q) {
      from.push(p.atoms[i].position);
      onto.push(q);
    }
  });
  if (!from.length) return 0;
  if (from.length === 1) {
    shift(p, [onto[0][0] - from[0][0], onto[0][1] - from[0][1], onto[0][2] - from[0][2]]);
    return 1;
  }
  const fit = superpose(from, onto);
  if (!fit) return 0;
  p.atoms.forEach((a, i) => (p.atoms[i] = { ...a, position: fit.apply(a.position) }));
  return from.length;
}

/** Push pieces apart until no two atoms of different pieces are closer than a contact: 2.0 Å, 2.6 Å between heavy atoms. */
function separate(pieces: Piece[], fixed: Set<number>) {
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (let i = 0; i < pieces.length; i++)
      for (let j = i + 1; j < pieces.length; j++) {
        const [a, b] = [pieces[i], pieces[j]];
        let clash = false;
        for (const x of a.atoms) {
          for (const y of b.atoms) {
            const heavy = x.element !== 'H' && y.element !== 'H';
            if (dist(x.position, y.position) < (heavy ? 2.6 : 2.0)) {
              clash = true;
              break;
            }
          }
          if (clash) break;
        }
        if (!clash) continue;
        // move the one that is not held, the smaller one when neither is
        const moveB = fixed.has(i) || (!fixed.has(j) && b.atoms.length <= a.atoms.length);
        const [mover, other] = moveB ? [b, a] : [a, b];
        const cm = centroid(mover.atoms.map((x) => x.position));
        const co = centroid(other.atoms.map((x) => x.position));
        let d: Vec3 = [cm[0] - co[0], cm[1] - co[1], cm[2] - co[2]];
        const len = Math.hypot(...d);
        d = len > 1e-3 ? (d.map((v) => (v / len) * 0.1) as Vec3) : [0.1, 0, 0];
        shift(mover, d);
        moved = true;
      }
    if (!moved) return;
  }
}

/** The map number -> position of every mapped atom of these pieces. */
const positions = (pieces: Piece[]) => {
  const at = new Map<number, Vec3>();
  for (const p of pieces) p.maps.forEach((m, i) => m && at.set(m, p.atoms[i].position));
  return at;
};

/** Put pieces with nothing to be laid onto beside the others, in a row along x. */
function besides(placed: Piece[], loose: Piece[]) {
  const all = placed.flatMap((p) => p.atoms.map((a) => a.position));
  let x = all.length ? Math.max(...all.map((p) => p[0])) + 2.5 : 0;
  for (const p of loose) {
    const c = centroid(p.atoms.map((a) => a.position));
    const r = radius(p);
    shift(p, [x + r - c[0], -c[1], -c[2]]);
    x += 2 * r + 2.5;
  }
}

function fragmentsOf(r: OCLNamespace.Reaction, side: 'reactants' | 'products'): OCLNamespace.Molecule[] {
  const n = side === 'reactants' ? r.getReactants() : r.getProducts();
  const out: OCLNamespace.Molecule[] = [];
  for (let k = 0; k < n; k++) out.push(...(side === 'reactants' ? r.getReactant(k) : r.getProduct(k)).getFragments());
  return out;
}

/** Check the atom map: every heavy atom numbered, each number once per side, the same numbers and elements on both sides. */
function checkMap(reactants: OCLNamespace.Molecule[], products: OCLNamespace.Molecule[]): string | null {
  const side = (mols: OCLNamespace.Molecule[], name: string) => {
    const els = new Map<number, string>();
    for (const m of mols)
      for (let i = 0; i < m.getAllAtoms(); i++) {
        if (m.getAtomicNo(i) === 1) continue;
        const n = m.getAtomMapNo(i);
        if (!n) return `the ${name} have a ${m.getAtomLabel(i)} without a map number`;
        if (els.has(n)) return `map number ${n} is used twice in the ${name}`;
        els.set(n, m.getAtomLabel(i));
      }
    return els;
  };
  const a = side(reactants, 'reactants');
  if (typeof a === 'string') return a;
  const b = side(products, 'products');
  if (typeof b === 'string') return b;
  for (const [n, el] of a) {
    if (!b.has(n)) return `map number ${n} (${el}) is on the left but not on the right; add the by-product that takes it`;
    if (b.get(n) !== el) return `map number ${n} is ${el} on the left and ${b.get(n)} on the right`;
  }
  for (const [n, el] of b) if (!a.has(n)) return `map number ${n} (${el}) is on the right but not on the left`;
  return null;
}

/** Heavy-atom bonds as "n1-n2" (map numbers, smaller first), with the atom labels for the notes. */
function bondsOf(mols: OCLNamespace.Molecule[]) {
  const out = new Map<string, string>();
  for (const m of mols)
    for (let b = 0; b < m.getAllBonds(); b++) {
      const [i, j] = [m.getBondAtom(0, b), m.getBondAtom(1, b)];
      const [p, q] = [m.getAtomMapNo(i), m.getAtomMapNo(j)];
      if (!p || !q) continue;
      const [lo, hi] = p < q ? [[p, i], [q, j]] : [[q, j], [p, i]];
      out.set(`${lo[0]}-${hi[0]}`, `${m.getAtomLabel(lo[1])}${lo[0]}–${m.getAtomLabel(hi[1])}${hi[0]}`);
    }
  return out;
}

/**
 * Both ends of a step from its atom-mapped reaction SMILES, e.g.
 * `[CH3:1][C:2](=[O:3])[Cl:4].[OH:5][CH3:6]>>[CH3:1][C:2](=[O:3])[O:5][CH3:6].[ClH:4]`.
 * Throws, in plain words, when the map cannot be used.
 */
export function stepEnds(OCL: OCLModule, mapped: string): StepEnds {
  let r: OCLNamespace.Reaction;
  try {
    r = OCL.Reaction.fromSmiles(mapped.trim());
  } catch (e) {
    throw new Error(`the mapped SMILES is not a reaction SMILES OpenChemLib can read (${(e as Error).message})`);
  }
  const left = fragmentsOf(r, 'reactants');
  const right = fragmentsOf(r, 'products');
  if (!left.length || !right.length) throw new Error('the mapped SMILES needs reactants >> products');
  const problem = checkMap(left, right);
  if (problem) throw new Error(problem);

  const before = bondsOf(left);
  const after = bondsOf(right);
  const formed = [...after].filter(([k]) => !before.has(k)).map(([, v]) => v);
  const broken = [...before].filter(([k]) => !after.has(k)).map(([, v]) => v);

  const L = left.map((m) => piece(OCL, m));
  const R = right.map((m) => piece(OCL, m));

  // the main product (the biggest) at the origin; the reactants onto it; the by-products onto the reactants
  const main = R.reduce((best, p, i) => (p.atoms.length > R[best].atoms.length ? i : best), 0);
  const c0 = centroid(R[main].atoms.map((a) => a.position));
  shift(R[main], [-c0[0], -c0[1], -c0[2]]);
  const onMain = positions([R[main]]);
  const laidL = L.filter((p) => layOnto(p, onMain) > 0);
  besides(laidL, L.filter((p) => !laidL.includes(p)));
  separate(L, new Set());
  const onLeft = positions(L);
  const others = R.filter((_, i) => i !== main);
  const laidR = others.filter((p) => layOnto(p, onLeft) > 0);
  besides([R[main], ...laidR], others.filter((p) => !laidR.includes(p)));
  separate(R, new Set([main]));

  // the products in the reactants' order
  const flat = (ps: Piece[]) => {
    const atoms: Atom[] = [];
    const maps: number[] = [];
    const host: number[] = [];
    for (const p of ps) {
      const base = atoms.length;
      atoms.push(...p.atoms);
      maps.push(...p.maps);
      host.push(...p.host.map((h) => (h < 0 ? -1 : base + h)));
    }
    return { atoms, maps, host, charge: ps.reduce((s, p) => s + p.charge, 0) };
  };
  const a = flat(L);
  const b = flat(R);
  if (a.atoms.length !== b.atoms.length) throw new Error(`the two sides have different numbers of atoms once hydrogens are added (${a.atoms.length} and ${b.atoms.length}); check the hydrogens and charges`);
  const order = new Array<number>(a.atoms.length).fill(-1);
  const taken = new Set<number>();
  const byMap = new Map(b.maps.map((m, j) => [m, j] as const).filter(([m]) => m));
  a.maps.forEach((m, i) => {
    if (!m) return;
    const j = byMap.get(m)!;
    order[i] = j;
    taken.add(j);
  });
  // hydrogens: on the same heavy atom on both sides first, closest first
  const hOptions: { i: number; j: number; d: number; same: boolean }[] = [];
  a.atoms.forEach((x, i) => {
    if (order[i] !== -1) return;
    b.atoms.forEach((y, j) => {
      if (taken.has(j) || y.element !== x.element) return;
      const same = a.host[i] >= 0 && b.host[j] >= 0 && a.maps[a.host[i]] !== 0 && a.maps[a.host[i]] === b.maps[b.host[j]];
      hOptions.push({ i, j, d: dist(x.position, y.position), same });
    });
  });
  hOptions.sort((p, q) => Number(q.same) - Number(p.same) || p.d - q.d);
  for (const o of hOptions) {
    if (order[o.i] !== -1 || taken.has(o.j)) continue;
    order[o.i] = o.j;
    taken.add(o.j);
  }
  if (order.some((j) => j === -1)) throw new Error('some atoms could not be paired between the two sides');

  const electrons = a.atoms.reduce((s, x) => s + (element(x.element)?.z ?? 0), 0) - a.charge;
  const job = { charge: a.charge, multiplicity: electrons % 2 ? 2 : 1 };
  const reactants = moleculeFromAtoms(a.atoms, { ...job, title: 'Reactants' });
  const products = reorder(moleculeFromAtoms(b.atoms, { ...job, title: 'Products' }), order);
  const notes: string[] = [];
  const pairing = qstPairing(reactants, products);
  if (pairing.problem) notes.push(pairing.say);
  const movedH = a.atoms.filter((x, i) => x.element === 'H' && !(a.host[i] >= 0 && a.maps[a.host[i]] && a.maps[a.host[i]] === b.maps[b.host[order[i]]])).length;
  if (movedH) notes.push(`${movedH === 1 ? 'One hydrogen moves' : `${movedH} hydrogens move`} from one atom to another; ${movedH === 1 ? 'it was' : 'they were'} paired by distance, so check ${movedH === 1 ? 'it' : 'them'} before running.`);
  return { reactants, products, formed, broken, notes };
}
