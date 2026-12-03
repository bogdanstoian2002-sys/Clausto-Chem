import { type Molecule, addAtom, deleteAtoms, idealBondLength, neighbors } from './molecule';
import { element, isDummySymbol } from './elements';
import { type Vec3, add, cross, dot, normalize, perpendicular, scale, sub } from './vec';

/**
 * GaussView-style atom types: an element plus a bonding geometry. Each free valence ("site") is capped with
 * a hydrogen, so placing "Carbon Tetrahedral" in empty space gives CH4, and clicking one of its H atoms
 * grows the next atom there.
 */
export type Geometry = 'atom' | 'single' | 'linear' | 'bent' | 'trigonal' | 'pyramidal' | 'tetrahedral' | 'square' | 'tbp' | 'octahedral';

export interface AtomType {
  /** e.g. "C:tetrahedral" */
  id: string;
  element: string;
  geometry: Geometry;
  /** Shown in the picker, e.g. "Tetrahedral". */
  label: string;
  /** Short hint, e.g. "sp³ · CH₄". */
  hint: string;
}

const T = 1 / Math.sqrt(3);
const c120 = -0.5;
const s120 = Math.sqrt(3) / 2;
const BENT = (109.47 * Math.PI) / 180;

/** Unit vectors of the free valences; the first one always points along +x. */
export function siteVectors(g: Geometry): Vec3[] {
  switch (g) {
    case 'atom':
      return [];
    case 'single':
      return [[1, 0, 0]];
    case 'linear':
      return [[1, 0, 0], [-1, 0, 0]];
    case 'bent':
      return [[1, 0, 0], [Math.cos(BENT), Math.sin(BENT), 0]];
    case 'trigonal':
      return [[1, 0, 0], [c120, s120, 0], [c120, -s120, 0]];
    case 'pyramidal':
      return tetra().slice(0, 3);
    case 'tetrahedral':
      return tetra();
    case 'square':
      return [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]];
    case 'tbp':
      return [[1, 0, 0], [c120, s120, 0], [c120, -s120, 0], [0, 0, 1], [0, 0, -1]];
    case 'octahedral':
      return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  }
}

/** Regular tetrahedron with its first vertex on +x. */
function tetra(): Vec3[] {
  const raw: Vec3[] = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => scale(v as Vec3, T));
  // rotate so raw[0] lands on +x: basis (u, p, q) -> (x, y, z)
  const u = raw[0];
  const p = normalize(perpendicular(u));
  const q = cross(u, p);
  return raw.map((v) => [dot(v, u), dot(v, p), dot(v, q)] as Vec3);
}

const NAMES: Record<Geometry, string> = {
  atom: 'Atom only',
  single: 'Monovalent',
  linear: 'Linear',
  bent: 'Bent',
  trigonal: 'Trigonal planar',
  pyramidal: 'Pyramidal',
  tetrahedral: 'Tetrahedral',
  square: 'Square planar',
  tbp: 'Trigonal bipyramidal',
  octahedral: 'Octahedral',
};

const HYB: Partial<Record<Geometry, string>> = { tetrahedral: 'sp³', pyramidal: 'sp³', bent: 'sp³', trigonal: 'sp²', linear: 'sp' };

const GROUP14 = ['C', 'Si', 'Ge', 'Sn', 'Pb'];
const GROUP15 = ['N', 'P', 'As', 'Sb', 'Bi'];
const GROUP16 = ['O', 'S', 'Se', 'Te'];
const HALOGENS = ['F', 'Cl', 'Br', 'I'];
const NOBLE = ['He', 'Ne', 'Ar', 'Kr', 'Xe'];
const ALKALI = ['Li', 'Na', 'K', 'Rb', 'Cs'];
const ALKALINE = ['Be', 'Mg', 'Ca', 'Sr', 'Ba'];
const GROUP13 = ['B', 'Al', 'Ga', 'In', 'Tl'];

function geometriesFor(sym: string): Geometry[] {
  if (sym === 'H') return ['single', 'atom'];
  if (isDummySymbol(sym) || NOBLE.includes(sym)) return ['atom'];
  if (GROUP14.includes(sym)) return ['tetrahedral', 'trigonal', 'linear', 'bent', 'atom'];
  if (sym === 'N') return ['pyramidal', 'trigonal', 'bent', 'single', 'tetrahedral', 'atom'];
  if (GROUP15.includes(sym)) return ['pyramidal', 'tetrahedral', 'tbp', 'octahedral', 'atom'];
  if (sym === 'O') return ['bent', 'single', 'pyramidal', 'atom'];
  if (GROUP16.includes(sym)) return ['bent', 'single', 'pyramidal', 'tetrahedral', 'octahedral', 'atom'];
  if (HALOGENS.includes(sym)) return ['single', 'atom'];
  if (ALKALI.includes(sym)) return ['single', 'atom'];
  if (ALKALINE.includes(sym)) return ['linear', 'tetrahedral', 'atom'];
  if (GROUP13.includes(sym)) return ['trigonal', 'tetrahedral', 'atom'];
  // transition metals and the rest
  return ['octahedral', 'square', 'tetrahedral', 'tbp', 'linear', 'atom'];
}

function formulaHint(sym: string, n: number): string {
  if (sym === 'H') return n ? 'H₂' : 'H';
  const sub = '₀₁₂₃₄₅₆₇₈₉';
  return n === 0 ? sym : `${sym}H${n > 1 ? sub[n] : ''}`;
}

/** The atom types offered for an element, most common first (the first one is the default). */
export function atomTypesFor(symbol: string): AtomType[] {
  return geometriesFor(symbol).map((g) => {
    const n = siteVectors(g).length;
    const hyb = HYB[g];
    return { id: `${symbol}:${g}`, element: symbol, geometry: g, label: NAMES[g], hint: [hyb, formulaHint(symbol, n)].filter(Boolean).join(' · ') };
  });
}

export function atomType(id: string): AtomType {
  const [sym, g] = id.split(':');
  return atomTypesFor(sym).find((t) => t.geometry === g) ?? atomTypesFor(sym)[0];
}

/** Map +x to `d` (and +y to something perpendicular), so site 0 points along d. */
function orient(sites: Vec3[], d: Vec3, up?: Vec3): Vec3[] {
  const u = normalize(d);
  let p = up ? sub(up, scale(u, dot(up, u))) : perpendicular(u);
  if (Math.hypot(...p) < 1e-6) p = perpendicular(u);
  p = normalize(p);
  const q = cross(u, p);
  return sites.map((v) => add(add(scale(u, v[0]), scale(p, v[1])), scale(q, v[2])));
}

/** Usual maximum number of bonds, used to decide whether a target needs an H removed first. */
function maxValence(sym: string): number {
  if (sym === 'H' || HALOGENS.includes(sym) || ALKALI.includes(sym)) return 1;
  if (sym === 'O') return 2;
  if (sym === 'N') return 3;
  if (GROUP14.includes(sym)) return 4;
  if (GROUP13.includes(sym)) return 3;
  if (GROUP16.includes(sym)) return 2;
  if (GROUP15.includes(sym)) return 3;
  return 6;
}

function capWithHydrogens(mol: Molecule, center: number, dirs: Vec3[]): Molecule {
  const sym = mol.atoms[center].element;
  for (const v of dirs) {
    const len = idealBondLength(sym, 'H');
    mol = addAtom(mol, { element: 'H', position: add(mol.atoms[center].position, scale(v, len)) }, center);
  }
  return mol;
}

/** Place an atom type as a new separate piece (atom plus its hydrogens). Returns the new heavy atom's index. */
export function placeAtomType(mol: Molecule, typeId: string, position: Vec3): { mol: Molecule; index: number } {
  const t = atomType(typeId);
  let next = addAtom(mol, { element: t.element, position });
  const index = next.atoms.length - 1;
  next = capWithHydrogens(next, index, siteVectors(t.geometry));
  return { mol: next, index };
}

/**
 * Grow an atom type from atom `target`, GaussView-style:
 * - target is a terminal H (or other monovalent atom): it is replaced, and the new atom bonds where it was;
 * - target is a full heavy atom (all valences used): the H nearest the new direction is replaced;
 * - otherwise the new atom just bonds to the target.
 * `position` (optional) sets where the new atom goes, e.g. where the user dragged to; the bond length follows it.
 */
export function attachAtomType(mol: Molecule, typeId: string, target: number, position?: Vec3): { mol: Molecule; index: number } {
  const t = atomType(typeId);
  const tgt = mol.atoms[target];
  if (!tgt) return placeAtomType(mol, typeId, position ?? [0, 0, 0]);
  let parent = target;
  let remove: number | null = null;
  const nb = neighbors(mol, target);
  const isTerminal = nb.length === 1 && maxValence(tgt.element) === 1;
  if (isTerminal) {
    // replace the terminal atom: grow from its partner
    parent = nb[0];
    remove = target;
  }
  const pp = mol.atoms[parent].position;
  let dir: Vec3;
  if (position) dir = normalize(sub(position, pp));
  else if (remove !== null) dir = normalize(sub(mol.atoms[remove].position, pp));
  else dir = freeDirection(mol, parent);
  if (Math.hypot(...dir) < 1e-6) dir = [1, 0, 0];

  // a saturated heavy parent gives up the H closest to the new bond
  if (remove === null) {
    const pnb = neighbors(mol, parent);
    if (pnb.length >= maxValence(mol.atoms[parent].element)) {
      const hs = pnb.filter((j) => mol.atoms[j].element === 'H' && neighbors(mol, j).length === 1);
      let best = -Infinity;
      for (const h of hs) {
        const c = dot(normalize(sub(mol.atoms[h].position, pp)), dir);
        if (c > best) [best, remove] = [c, h];
      }
      if (remove !== null && !position) dir = normalize(sub(mol.atoms[remove].position, pp));
    }
  }

  const len = position ? Math.max(0.5, Math.hypot(...sub(position, pp))) : idealBondLength(mol.atoms[parent].element, t.element);
  const newPos = add(pp, scale(dir, len));
  let next = addAtom(mol, { element: t.element, position: newPos }, parent);
  let index = next.atoms.length - 1;
  // sites: site 0 points back at the parent, the rest get hydrogens; keep the parent's other neighbours staggered
  const others = neighbors(mol, parent).filter((j) => j !== remove);
  const up = others.length ? sub(mol.atoms[others[0]].position, pp) : undefined;
  const sites = orient(siteVectors(t.geometry), scale(dir, -1), up);
  if (t.geometry !== 'atom') next = capWithHydrogens(next, index, sites.slice(1));
  if (remove !== null) {
    next = deleteAtoms(next, [remove]);
    if (remove < index) index--;
  }
  return { mol: next, index };
}

/** Direction away from an atom's neighbours (for a new bond). */
function freeDirection(mol: Molecule, i: number): Vec3 {
  const p = mol.atoms[i].position;
  const nb = neighbors(mol, i).map((j) => mol.atoms[j].position);
  if (!nb.length) return [1, 0, 0];
  if (nb.length === 1) {
    const u = normalize(sub(nb[0], p));
    return normalize(add(scale(u, -0.334), scale(perpendicular(u), 0.943)));
  }
  let s: Vec3 = [0, 0, 0];
  for (const q of nb) s = add(s, normalize(sub(q, p)));
  if (Math.hypot(...s) < 1e-3) return normalize(cross(sub(nb[0], p), sub(nb[1], p)));
  return normalize(scale(s, -1));
}

/** Whether the element has data (some periodic-table cells are greyed out). */
export const hasElement = (sym: string) => !!element(sym);

/**
 * Bond two atoms by dragging one onto the other (e.g. close a ring). A terminal H (or other monovalent atom)
 * at either end is removed and its partner bonds instead; a heavy end that is already full gives up the H
 * pointing most toward the other end. Returns null (with a reason) when there is nothing to join.
 */
export function joinAtoms(mol: Molecule, from: number, to: number): { mol: Molecule; a: number; b: number } | { error: string } {
  const remove = new Set<number>();
  const resolve = (i: number) => {
    const nb = neighbors(mol, i);
    if (nb.length === 1 && maxValence(mol.atoms[i].element) === 1) {
      remove.add(i);
      return nb[0];
    }
    return i;
  };
  const a = resolve(from);
  const b = resolve(to);
  if (a === b) return { error: 'Those atoms are on the same atom: nothing to join' };
  if (neighbors(mol, a).includes(b)) return { error: 'Those atoms are already bonded' };
  const freeUp = (x: number, other: number) => {
    const nb = neighbors(mol, x).filter((j) => !remove.has(j));
    if (nb.length < maxValence(mol.atoms[x].element)) return;
    const dir = normalize(sub(mol.atoms[other].position, mol.atoms[x].position));
    let best = -Infinity;
    let pick = -1;
    for (const h of nb) {
      if (mol.atoms[h].element !== 'H' || neighbors(mol, h).length !== 1) continue;
      const c = dot(normalize(sub(mol.atoms[h].position, mol.atoms[x].position)), dir);
      if (c > best) [best, pick] = [c, h];
    }
    if (pick >= 0) remove.add(pick);
  };
  freeUp(a, b);
  freeUp(b, a);
  let next: Molecule = { ...mol, bonds: [...mol.bonds, { a, b, order: 1 }] };
  const gone = [...remove];
  next = deleteAtoms(next, gone);
  const shift = (i: number) => i - gone.filter((g) => g < i).length;
  return { mol: next, a: shift(a), b: shift(b) };
}
