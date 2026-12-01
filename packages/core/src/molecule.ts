import { element, isDummySymbol, normalizeSymbol } from './elements';
import { assignBondOrders } from './bondorders';
import { type Vec3, add, distance, normalize, perpendicular, scale, sub, cross } from './vec';

/** 1.5 = aromatic, 'dative' = coordination / dative bond. */
export type BondOrder = 1 | 1.5 | 2 | 3 | 'dative';

export interface Atom {
  /** Element symbol, or `X` / `Bq` for dummy atoms. */
  element: string;
  position: Vec3;
  /** Held in place by the broom; written as Gaussian freeze code -1. */
  frozen?: boolean;
  /** Hidden in the view (the outliner's eye, H / Alt+H). Still written to structure files. */
  hidden?: boolean;
  /** How this atom is drawn when it differs from the view's style (one look per part of the molecule). Display only. */
  look?: AtomLook;
  /** Atom name from a PDB/mmCIF file or a .gjf with PDBName (CA, OD1, NZ…). */
  name?: string;
  /** The residue (amino acid, nucleotide, ligand, water, ion) this atom belongs to; the same object for all its atoms. */
  res?: Residue;
  /** ONIOM layer (H high, M medium, L low), written to the Gaussian input when any atom has one. */
  layer?: 'H' | 'M' | 'L';
  /**
   * Which fragment this atom belongs to for a counterpoise job, numbered from 1 as Gaussian numbers them.
   * Written as `C(Fragment=1)`; see counterpoise.ts for what the fragments are for.
   */
  fragment?: number;
}

/** A way to draw part of a molecule: the usual styles, or the cartoon (helices, sheets and loops) of a protein chain. */
export type AtomLook = 'ballstick' | 'spacefill' | 'tube' | 'wireframe' | 'cartoon';

/** Residue information read from a PDB/mmCIF file (author numbering, as biochemists use it). */
export interface Residue {
  /** Three-letter name: HIS, HOH, ATP… */
  name: string;
  /** Residue number (the author's, e.g. His57 in chymotrypsin numbering). */
  seq: number;
  /** Chain identifier (A, B…). */
  chain: string;
  /** Insertion code (184A). */
  icode?: string;
  /** From a HETATM record (ligands, waters, ions, modified residues). */
  het?: boolean;
  /** Secondary structure: H helix, E strand (sheet); none for loops. */
  ss?: 'H' | 'E';
}

export interface Bond {
  a: number;
  b: number;
  order: BondOrder;
  /** Display only, while an animation plays: how much of the bond is drawn as it forms or breaks (0 to 1). */
  fade?: number;
}

/** Gaussian job metadata that is carried through a read/write round trip. */
export interface GaussianJob {
  link0: string[];
  route: string;
  title: string;
  charge: number;
  multiplicity: number;
  /** Everything after the molecule specification, kept verbatim (connectivity, basis sets, ModRedundant...). */
  trailing: string;
  /** ONIOM: charge of the high layer (the model system); the real system's charge is `charge`. */
  modelCharge?: number;
  /**
   * Counterpoise: the charge and multiplicity of each fragment, in fragment order. Gaussian wants them on the
   * charge-multiplicity line after the whole complex's own pair, and the fragment charges have to add up to the
   * complex's charge or it is not the same system.
   */
  fragments?: { charge: number; multiplicity: number }[];
}

/** A named set of atoms that moves as one rigid object in Object mode. */
export interface Group {
  name: string;
  atoms: number[];
}

/**
 * The box a crystal structure is built from: three edge lengths in angstroms and three angles in degrees.
 * Carried on the molecule so that the view can draw it and the packing can be built from it; the geometry that
 * goes with it (the edge vectors, the volume, fractional coordinates) is in @clausto/io's crystal module.
 */
export interface UnitCell {
  a: number;
  b: number;
  c: number;
  alpha: number;
  beta: number;
  gamma: number;
}

export interface Molecule {
  atoms: Atom[];
  bonds: Bond[];
  groups: Group[];
  job: GaussianJob;
  /** Where this structure came from, when it came out of a crystal file: the cell it was measured in. */
  cell?: UnitCell;
}

export const defaultJob = (): GaussianJob => ({
  link0: ['%nprocshared=4', '%mem=4GB'],
  route: '#p B3LYP/6-31G(d) opt freq',
  title: 'Created with Clausto',
  charge: 0,
  multiplicity: 1,
  trailing: '',
});

export const emptyMolecule = (): Molecule => ({ atoms: [], bonds: [], groups: [], job: defaultJob() });

/** Residue names used for water in PDB files and simulation packages. */
export const WATER_NAMES = new Set(['HOH', 'WAT', 'H2O', 'DOD', 'D2O', 'SOL', 'TIP', 'TIP3', 'TIP4', 'TIP5', 'T3P', 'T4P', 'SPC', 'SPCE']);

/** Bond tolerance factor applied to the sum of covalent radii. */
export const BOND_TOLERANCE = 1.15;

/**
 * Guess single bonds from interatomic distances. Dummy atoms never bond. Small molecules check every pair; big
 * ones (proteins) only nearby atoms, through a grid of 3 Å cells. Atoms of different alternate locations or
 * different PDB models never bond, nor do waters with anything else.
 */
export function perceiveBonds(atoms: Atom[], tolerance = BOND_TOLERANCE): Bond[] {
  const bonds: Bond[] = [];
  const radii = atoms.map((a) => (isDummySymbol(a.element) ? -1 : (element(a.element)?.covalentRadius ?? 0.77)));
  if (atoms.length > 300) {
    const cell = 3;
    const grid = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const cellOf = (p: Vec3) => [Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell)];
    atoms.forEach((a, i) => {
      if (radii[i] < 0) return;
      const k = key(...(cellOf(a.position) as [number, number, number]));
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    });
    const water = (a: Atom) => !!a.res && WATER_NAMES.has(a.res.name);
    for (let i = 0; i < atoms.length; i++) {
      if (radii[i] < 0) continue;
      const [cx, cy, cz] = cellOf(atoms[i].position);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const list = grid.get(key(cx + dx, cy + dy, cz + dz));
            if (!list) continue;
            for (const j of list) {
              if (j <= i) continue;
              const d = distance(atoms[i].position, atoms[j].position);
              if (!(d > 0.1 && d <= (radii[i] + radii[j]) * tolerance)) continue;
              const ri = atoms[i].res;
              const rj = atoms[j].res;
              // a water's O–H only within the same water
              if ((water(atoms[i]) || water(atoms[j])) && (ri?.seq !== rj?.seq || ri?.chain !== rj?.chain || ri?.name !== rj?.name)) continue;
              bonds.push({ a: i, b: j, order: 1 });
            }
          }
    }
    return bonds.sort((p, q) => p.a - q.a || p.b - q.b);
  }
  for (let i = 0; i < atoms.length; i++) {
    if (radii[i] < 0) continue;
    for (let j = i + 1; j < atoms.length; j++) {
      if (radii[j] < 0) continue;
      const d = distance(atoms[i].position, atoms[j].position);
      if (d > 0.1 && d <= (radii[i] + radii[j]) * tolerance) bonds.push({ a: i, b: j, order: 1 });
    }
  }
  return bonds;
}

export function centroid(atoms: Atom[], indices: Iterable<number>): Vec3 {
  let c: Vec3 = [0, 0, 0];
  let n = 0;
  for (const i of indices) {
    c = add(c, atoms[i].position);
    n++;
  }
  return n ? scale(c, 1 / n) : c;
}

/** Remove atoms and any bonds touching them, renumbering the remaining bonds. */
export function deleteAtoms(mol: Molecule, indices: Iterable<number>): Molecule {
  const remove = new Set(indices);
  const map = new Map<number, number>();
  const atoms: Atom[] = [];
  mol.atoms.forEach((a, i) => {
    if (!remove.has(i)) {
      map.set(i, atoms.length);
      atoms.push(a);
    }
  });
  const bonds = mol.bonds
    .filter((b) => map.has(b.a) && map.has(b.b))
    .map((b) => ({ ...b, a: map.get(b.a)!, b: map.get(b.b)! }));
  const groups = mol.groups
    .map((g) => ({ ...g, atoms: g.atoms.filter((i) => map.has(i)).map((i) => map.get(i)!) }))
    .filter((g) => g.atoms.length > 0);
  return { ...mol, atoms, bonds, groups };
}

export function addAtom(mol: Molecule, atom: Atom, bondTo?: number): Molecule {
  const atoms = [...mol.atoms, { element: normalizeSymbol(atom.element), position: atom.position }];
  const bonds = [...mol.bonds];
  if (bondTo !== undefined && bondTo >= 0 && !isDummySymbol(atom.element)) {
    bonds.push({ a: bondTo, b: atoms.length - 1, order: 1 });
  }
  return { ...mol, atoms, bonds };
}

export function neighbors(mol: Molecule, i: number): number[] {
  const out: number[] = [];
  for (const b of mol.bonds) {
    if (b.a === i) out.push(b.b);
    else if (b.b === i) out.push(b.a);
  }
  return out;
}

/** Ideal bond length guess between two elements. */
export function idealBondLength(e1: string, e2: string): number {
  return (element(e1)?.covalentRadius ?? 0.77) + (element(e2)?.covalentRadius ?? 0.77);
}

/**
 * Pick a position for a new atom bonded to atom `i`, pointing away from its existing neighbours.
 * Good enough for building; the broom (Phase 3) cleans up the geometry.
 */
export function suggestBondedPosition(mol: Molecule, i: number, newElement: string): Vec3 {
  const p = mol.atoms[i].position;
  const nb = neighbors(mol, i).map((j) => mol.atoms[j].position);
  const len = idealBondLength(mol.atoms[i].element, newElement);
  let dir: Vec3;
  if (nb.length === 0) dir = [1, 0, 0];
  else if (nb.length === 1) {
    // ~109.5° from the existing bond
    const u = normalize(sub(nb[0], p));
    const perp = perpendicular(u);
    dir = normalize(add(scale(u, -0.334), scale(perp, 0.943)));
  } else {
    let s: Vec3 = [0, 0, 0];
    for (const q of nb) s = add(s, normalize(sub(q, p)));
    dir = scale(s, -1);
    if (Math.hypot(...dir) < 1e-3) {
      // neighbours cancel out (e.g. linear or planar): go perpendicular to the first two
      dir = cross(sub(nb[0], p), sub(nb[1], p));
      if (Math.hypot(...dir) < 1e-6) dir = perpendicular(sub(nb[0], p));
    }
    dir = normalize(dir);
  }
  return add(p, scale(dir, len));
}

export function moleculeFromAtoms(atoms: Atom[], job: Partial<GaussianJob> = {}): Molecule {
  return assignBondOrders({ atoms, bonds: perceiveBonds(atoms), groups: [], job: { ...defaultJob(), ...job } });
}

/** Connected pieces of the molecule (separate molecules, ions, solvent), each as a list of atom indices. */
export function components(mol: Molecule): number[][] {
  const hit = componentCache.get(mol.bonds);
  if (hit && hit.n === mol.atoms.length) return hit.out.map((c) => [...c]);
  const adj: number[][] = mol.atoms.map(() => []);
  for (const b of mol.bonds) {
    adj[b.a]?.push(b.b);
    adj[b.b]?.push(b.a);
  }
  const seen = new Uint8Array(mol.atoms.length);
  const out: number[][] = [];
  for (let s = 0; s < mol.atoms.length; s++) {
    if (seen[s]) continue;
    const comp: number[] = [];
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      comp.push(i);
      for (const j of adj[i]) if (!seen[j]) (seen[j] = 1, stack.push(j));
    }
    out.push(comp.sort((a, b) => a - b));
  }
  componentCache.set(mol.bonds, { n: mol.atoms.length, out });
  return out.map((c) => [...c]);
}
const componentCache = new WeakMap<Bond[], { n: number; out: number[][] }>();

/** Hill formula (C first, then H, then alphabetical) of a set of atoms; dummies are skipped. */
export function formula(mol: Molecule, indices: number[]): string {
  const count = new Map<string, number>();
  for (const i of indices) {
    const e = mol.atoms[i].element;
    if (isDummySymbol(e)) continue;
    count.set(e, (count.get(e) ?? 0) + 1);
  }
  const keys = [...count.keys()].sort((a, b) => {
    if (count.has('C')) {
      const rank = (x: string) => (x === 'C' ? 0 : x === 'H' ? 1 : 2);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    return a.localeCompare(b);
  });
  return keys.map((k) => k + (count.get(k)! > 1 ? count.get(k) : '')).join('');
}

/** Molar mass (g/mol, average isotopic masses) and electron count of the neutral atoms; dummies count zero. */
export function massAndElectrons(mol: Molecule, indices?: number[]): { mass: number; electrons: number } {
  let mass = 0;
  let electrons = 0;
  for (const i of indices ?? mol.atoms.keys()) {
    const e = mol.atoms[i]?.element;
    if (!e || isDummySymbol(e)) continue;
    const info = element(e);
    mass += info?.mass ?? 0;
    electrons += info?.z ?? 0;
  }
  return { mass, electrons };
}

/** Gaussian refuses a multiplicity whose parity does not match the electron count (e.g. a singlet with an odd count). */
export function spinMismatch(mol: Molecule): string | null {
  if (!mol.atoms.length) return null;
  const n = massAndElectrons(mol).electrons - mol.job.charge;
  const m = mol.job.multiplicity;
  if (n < 0) return `A charge of ${mol.job.charge} leaves no electrons`;
  if (m - 1 > n) return `Multiplicity ${m} needs at least ${m - 1} unpaired electrons, but there are only ${n} electrons`;
  if ((n % 2 === 0) !== (m % 2 === 1)) return `${n} electrons cannot be a ${spinName(m)}: use multiplicity ${n % 2 ? '2 (doublet)' : '1 (singlet)'} or change the charge`;
  return null;
}

export function spinName(m: number): string {
  return ['', 'singlet', 'doublet', 'triplet', 'quartet', 'quintet', 'sextet', 'septet', 'octet'][m] ?? `multiplicity ${m}`;
}

/** True when two versions of a molecule differ at most in which atoms are hidden (hiding is not an edit worth saving). */
export function sameApartFromHidden(a: Molecule, b: Molecule): boolean {
  if (a === b) return true;
  if (a.bonds !== b.bonds || a.job !== b.job || a.groups !== b.groups || a.atoms.length !== b.atoms.length) return false;
  return a.atoms.every((x, i) => {
    const y = b.atoms[i];
    return x === y || (x.element === y.element && x.position === y.position && !!x.frozen === !!y.frozen && x.layer === y.layer);
  });
}

/** Indices of the atoms that are not hidden. */
export function visibleAtoms(mol: Molecule): number[] {
  return mol.atoms.flatMap((a, i) => (a.hidden ? [] : [i]));
}
