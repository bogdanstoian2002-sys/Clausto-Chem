import { type Molecule } from './molecule';
import { atomGrid } from './residues';
import { angleDeg, distance } from './vec';

/**
 * Hydrogen bonds from the geometry alone, the way a crystallographer reads them off a structure: a donor N, O or S
 * carrying a hydrogen, an acceptor with a lone pair, the donor–acceptor distance and the D–H···A angle.
 *
 * Deliberately separate from the donor/acceptor typing inside the docking score (packages/chem/src/pocketfit.ts),
 * which is tuned to reproduce AutoDock Vina's united-atom types and must not drift: this one is only for what is
 * drawn and listed, and works the same on a protein, a crystal structure with no hydrogens at all, and a molecule
 * built by hand.
 */
export interface HydrogenBond {
  /** The heavy atom (N, O, S) that carries the hydrogen, or, with no hydrogens in the file, the lower index. */
  donor: number;
  /** The hydrogen between them, when the file has one. */
  hydrogen: number | null;
  acceptor: number;
  /** Donor–acceptor distance in Å: the number quoted for a hydrogen bond. */
  distance: number;
  /** D–H···A angle in degrees, when there is a hydrogen (180° is a straight hydrogen bond). */
  angle: number | null;
  /** True when sulfur or fluorine is one of the ends: real, but weaker than the N/O ones. */
  weak: boolean;
}

export interface HBondOptions {
  /** Longest donor–acceptor distance, 3.5 Å by default (3.2 for a strict list, 4 for a generous one). */
  maxDistance?: number;
  /** Smallest D–H···A angle, 120° by default. Ignored for a structure with no hydrogens. */
  minAngle?: number;
  /** Keep only the bonds with at least one end among these atoms (the active site, the selection). */
  among?: Iterable<number> | null;
  /** Leave out hidden atoms (hidden waters, hidden elements): true by default. */
  skipHidden?: boolean;
  /** At most this many, the shortest first (a whole protein has hundreds). */
  limit?: number;
}

const DONOR = new Set(['N', 'O', 'S']);
const ACCEPTOR = new Set(['N', 'O', 'S', 'F']);
const WEAK = new Set(['S', 'F']);

/** Hydrogen bonds of a structure, shortest first. */
export function hydrogenBonds(mol: Molecule, opts: HBondOptions = {}): HydrogenBond[] {
  const maxD = opts.maxDistance ?? 3.5;
  const minAngle = opts.minAngle ?? 120;
  const skipHidden = opts.skipHidden ?? true;
  const n = mol.atoms.length;
  if (n < 2) return [];
  const among = opts.among ? new Set(opts.among) : null;
  const out = (i: number) => (skipHidden && mol.atoms[i].hidden) || mol.atoms[i].element === 'X' || mol.atoms[i].element === 'Bq';

  // adjacency and the sum of bond orders, in one pass (neighbors() walks every bond, which is too slow for a protein)
  const adj: number[][] = Array.from({ length: n }, () => []);
  const orderSum = new Float32Array(n);
  for (const b of mol.bonds) {
    if (b.a >= n || b.b >= n) continue;
    adj[b.a].push(b.b);
    adj[b.b].push(b.a);
    const order = typeof b.order === 'number' ? b.order : 1; // a dative bond counts as one
    orderSum[b.a] += order;
    orderSum[b.b] += order;
  }
  const hydrogensOn = (i: number) => adj[i].filter((j) => mol.atoms[j].element === 'H' && !out(j));

  /**
   * A lone pair to accept with: O and S always, F weakly. A nitrogen only when it carries no hydrogen and its
   * valence is already filled by what it is bonded to (pyridine, a tertiary amine, a nitrile: 3), since a nitrogen
   * short of that is a donor whose hydrogens the file left out, like every backbone N of a crystal structure.
   */
  const accepts = (i: number) => {
    const el = mol.atoms[i].element;
    if (!ACCEPTOR.has(el)) return false;
    if (el !== 'N') return true;
    return !adj[i].some((j) => mol.atoms[j].element === 'H') && orderSum[i] >= 2.9 && orderSum[i] <= 3.01;
  };

  /** Hydrogens the valence asks for that the file does not have: what makes a crystal structure's N or O a donor. */
  const FILLED: Record<string, number> = { N: 3, O: 2, S: 2 };
  const missingH = (i: number) => {
    const el = mol.atoms[i].element;
    if (!(el in FILLED) || adj[i].some((j) => mol.atoms[j].element === 'H')) return 0;
    return Math.max(0, FILLED[el] - orderSum[i]);
  };

  const donors: number[] = [];
  const acceptors: number[] = [];
  for (let i = 0; i < n; i++) {
    if (out(i)) continue;
    if (DONOR.has(mol.atoms[i].element)) donors.push(i);
    if (accepts(i)) acceptors.push(i);
  }
  if (!donors.length || !acceptors.length) return [];

  const positions = mol.atoms.map((a) => a.position);
  const isAcceptor = new Uint8Array(n);
  for (const i of acceptors) isAcceptor[i] = 1;
  const grid = atomGrid(positions, Math.max(2, maxD));
  /**
   * Atoms three bonds apart or closer are the molecule's own bonds, angles and torsions, not hydrogen bonds: a
   * hydrogen bond closes a ring of five atoms or more. This is what keeps the N and the O of one amino acid, 2.7 Å
   * apart along the backbone, out of the list.
   */
  const tooClose = (i: number, j: number) => {
    if (i === j) return true;
    for (const a of adj[i]) {
      if (a === j) return true;
      for (const b of adj[a]) {
        if (b === j) return true;
        if (adj[b].includes(j)) return true;
      }
    }
    return false;
  };

  const best = new Map<string, HydrogenBond>();
  for (const d of donors) {
    const hs = hydrogensOn(d);
    grid.near(positions[d], maxD, (a) => {
      if (a === d || !isAcceptor[a] || out(a) || tooClose(d, a)) return;
      if (among && !among.has(d) && !among.has(a)) return;
      const dist = distance(positions[d], positions[a]);
      const weak = WEAK.has(mol.atoms[d].element) || WEAK.has(mol.atoms[a].element);
      let hit: HydrogenBond | null = null;
      for (const h of hs) {
        const angle = angleDeg(positions[d], positions[h], positions[a]);
        // the hydrogen has to point at the acceptor, and sit between the two heavy atoms
        if (angle < minAngle || distance(positions[h], positions[a]) >= dist) continue;
        if (!hit || angle > hit.angle!) hit = { donor: d, hydrogen: h, acceptor: a, distance: dist, angle, weak };
      }
      // No hydrogen in the file (a crystal structure): the heavy-atom contact on its own, reported once, and only
      // when this end could carry the hydrogen at all - two carbonyl oxygens 3 Å apart have nothing to share.
      if (!hit && !hs.length && !hydrogensOn(a).length && missingH(d) > 0) {
        if (missingH(a) === 0 || d < a) hit = { donor: d, hydrogen: null, acceptor: a, distance: dist, angle: null, weak };
      }
      if (!hit) return;
      const key = `${Math.min(d, a)}-${Math.max(d, a)}`;
      const seen = best.get(key);
      if (!seen || (seen.hydrogen === null && hit.hydrogen !== null) || (seen.hydrogen !== null && hit.hydrogen !== null && hit.angle! > seen.angle!)) best.set(key, hit);
    });
  }
  const list = [...best.values()].sort((x, y) => x.distance - y.distance);
  return opts.limit === undefined ? list : list.slice(0, opts.limit);
}
