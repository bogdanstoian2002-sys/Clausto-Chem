import { type BondOrder, type Molecule, idealBondLength } from './molecule';
import { createGroup, findBond } from './edit';
import { deleteAtoms, neighbors } from './molecule';
import { type Vec3, add, cross, dot, length, normalize, perpendicular, rotateAbout, scale, sub } from './vec';

export interface Fragment {
  name: string;
  category: string;
  /** [element, x, y, z] */
  atoms: [string, number, number, number][];
  /** [atomA, atomB, order] with 1.5 = aromatic */
  bonds: [number, number, number][];
  /** Substituents only: index of the atom that bonds to the parent. */
  attach?: number;
  /** Substituents only: unit vector from the attach atom toward the parent. */
  capDir?: [number, number, number];
  /** Net charge added to the job when the fragment is placed (ions). */
  charge?: number;
}

const toOrder = (o: number): BondOrder => (o === 1.5 ? 1.5 : o >= 3 ? 3 : o >= 2 ? 2 : 1);

function appendFragment(mol: Molecule, frag: Fragment, positions: Vec3[]): { mol: Molecule; indices: number[] } {
  const base = mol.atoms.length;
  const atoms = [...mol.atoms, ...frag.atoms.map(([el], i) => ({ element: el, position: positions[i] }))];
  const bonds = [...mol.bonds, ...frag.bonds.map(([a, b, o]) => ({ a: a + base, b: b + base, order: toOrder(o) }))];
  const job = frag.charge ? { ...mol.job, charge: mol.job.charge + frag.charge } : mol.job;
  const indices = frag.atoms.map((_, i) => base + i);
  return { mol: { ...mol, atoms, bonds, job }, indices };
}

function uniqueName(mol: Molecule, name: string) {
  const base = name.replace(/[^A-Za-z0-9+-]+/g, '_');
  let n = 1;
  while (mol.groups.some((g) => g.name === `${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** Place a fragment as a new group with its centre at `center`. */
export function placeFragment(mol: Molecule, frag: Fragment, center: Vec3): { mol: Molecule; indices: number[] } {
  const n = frag.atoms.length;
  const c: Vec3 = [0, 1, 2].map((k) => frag.atoms.reduce((s, a) => s + (a[k + 1] as number), 0) / n) as Vec3;
  const pos = frag.atoms.map(([, x, y, z]) => add(sub([x, y, z], c), center));
  const r = appendFragment(mol, frag, pos);
  return { mol: createGroup(r.mol, r.indices, uniqueName(mol, frag.name)), indices: r.indices };
}

/** A position clear of the existing atoms, for spawning a new fragment. */
export function freeSpot(mol: Molecule): Vec3 {
  if (!mol.atoms.length) return [0, 0, 0];
  const maxX = Math.max(...mol.atoms.map((a) => a.position[0]));
  const cy = mol.atoms.reduce((s, a) => s + a.position[1], 0) / mol.atoms.length;
  const cz = mol.atoms.reduce((s, a) => s + a.position[2], 0) / mol.atoms.length;
  return [maxX + 4, cy, cz];
}

/**
 * Replace the terminal atom `h` (usually a hydrogen bonded to exactly one atom) with a substituent,
 * GaussView style: the fragment is rotated so its bond points at the parent and placed at a sensible bond length.
 */
export function attachFragment(mol: Molecule, frag: Fragment, h: number): { mol: Molecule; indices: number[] } {
  if (frag.attach === undefined || !frag.capDir) throw new Error(`${frag.name} cannot be attached; it is a whole molecule`);
  const nb = neighbors(mol, h);
  if (nb.length !== 1) throw new Error('Select one terminal atom (for example an H) bonded to exactly one other atom');
  const parent = nb[0];
  const P = mol.atoms[parent].position;
  const out = normalize(sub(mol.atoms[h].position, P)); // parent → H
  const A0: Vec3 = [frag.atoms[frag.attach][1], frag.atoms[frag.attach][2], frag.atoms[frag.attach][3]];
  // rotate so that capDir (attach → parent) lines up with -out
  const u = normalize(frag.capDir);
  const v = scale(out, -1);
  let axis = cross(u, v);
  let angle = Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
  if (length(axis) < 1e-8) axis = angle > 1 ? perpendicular(u) : [0, 0, 1];
  axis = normalize(axis);
  const target = add(P, scale(out, idealBondLength(mol.atoms[parent].element, frag.atoms[frag.attach][0])));
  const pos = frag.atoms.map(([, x, y, z]) => add(sub(rotateAbout([x, y, z], A0, axis, angle), A0), target));
  let r = appendFragment(mol, frag, pos);
  const attachIdx = r.indices[frag.attach];
  let next: Molecule = { ...r.mol, bonds: [...r.mol.bonds, { a: parent, b: attachIdx, order: 1 }] };
  next = createGroup(next, r.indices, uniqueName(mol, frag.name));
  next = deleteAtoms(next, [h]);
  const indices = r.indices.map((i) => (i > h ? i - 1 : i));
  void findBond;
  return { mol: next, indices };
}
