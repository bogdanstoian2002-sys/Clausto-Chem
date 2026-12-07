import { element, isDummySymbol } from './elements';
import { type BondOrder, type Molecule, addAtom, centroid } from './molecule';
import { type Vec3, scale } from './vec';

/** Mass-weighted centre. Falls back to the geometric centre when no atom has a mass (e.g. only dummies). */
export function centerOfMass(mol: Molecule, indices: number[]): Vec3 {
  let m = 0;
  const c: Vec3 = [0, 0, 0];
  for (const i of indices) {
    const a = mol.atoms[i];
    const w = isDummySymbol(a.element) ? 0 : (element(a.element)?.mass ?? 0);
    m += w;
    c[0] += a.position[0] * w;
    c[1] += a.position[1] * w;
    c[2] += a.position[2] * w;
  }
  return m > 0 ? scale(c, 1 / m) : centroid(mol.atoms, indices);
}

/** Add a dummy atom (X) at the geometric centre or centre of mass of the given atoms. */
export function addDummyAtCenter(mol: Molecule, indices: number[], kind: 'centroid' | 'mass' = 'centroid'): Molecule {
  if (!indices.length) return mol;
  const position = kind === 'mass' ? centerOfMass(mol, indices) : centroid(mol.atoms, indices);
  return addAtom(mol, { element: 'X', position });
}

export function findBond(mol: Molecule, a: number, b: number): number {
  return mol.bonds.findIndex((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
}

/** Set the bond between two atoms; `null` removes it. */
export function setBond(mol: Molecule, a: number, b: number, order: BondOrder | null): Molecule {
  if (a === b) return mol;
  const k = findBond(mol, a, b);
  const bonds = [...mol.bonds];
  if (order === null) {
    if (k < 0) return mol;
    bonds.splice(k, 1);
  } else if (k < 0) bonds.push({ a, b, order });
  else bonds[k] = { ...bonds[k], order };
  return { ...mol, bonds };
}

export const BOND_CYCLE: (BondOrder | null)[] = [1, 2, 3, 1.5, 'dative', null];

/** No bond → single → double → triple → aromatic → dative → no bond. */
export function cycleBond(mol: Molecule, a: number, b: number): { mol: Molecule; order: BondOrder | null } {
  const k = findBond(mol, a, b);
  const current = k < 0 ? null : mol.bonds[k].order;
  const next = k < 0 ? 1 : BOND_CYCLE[(BOND_CYCLE.indexOf(current) + 1) % BOND_CYCLE.length];
  return { mol: setBond(mol, a, b, next), order: next };
}

export function bondOrderName(order: BondOrder | null): string {
  if (order === null) return 'no bond';
  return order === 1 ? 'single' : order === 2 ? 'double' : order === 3 ? 'triple' : order === 1.5 ? 'aromatic' : 'dative';
}

// ---------- groups ----------

/** Which group (index) an atom belongs to, or -1. */
export function groupOf(mol: Molecule, atom: number): number {
  return mol.groups.findIndex((g) => g.atoms.includes(atom));
}

/** Group atoms into a new named object. Atoms are taken out of any group they were in. */
export function createGroup(mol: Molecule, indices: number[], name?: string): Molecule {
  if (!indices.length) return mol;
  const set = new Set(indices);
  const groups = mol.groups.map((g) => ({ ...g, atoms: g.atoms.filter((i) => !set.has(i)) })).filter((g) => g.atoms.length > 0);
  let n = mol.groups.length + 1;
  const taken = new Set(groups.map((g) => g.name));
  while (!name && taken.has(`Group_${n}`)) n++;
  groups.push({ name: name?.trim() || `Group_${n}`, atoms: [...set].sort((a, b) => a - b) });
  return { ...mol, groups };
}

/**
 * Put atoms into group `groupIndex` (taking them out of any other group), or out of every group with -1.
 * Groups left empty are removed.
 */
export function moveAtomsToGroup(mol: Molecule, indices: number[], groupIndex: number): Molecule {
  const set = new Set(indices);
  const target = mol.groups[groupIndex];
  const groups = mol.groups
    .map((g, i) => ({ ...g, atoms: i === groupIndex ? [...new Set([...g.atoms, ...indices])].sort((a, b) => a - b) : g.atoms.filter((j) => !set.has(j)) }))
    .filter((g) => g.atoms.length > 0);
  if (!target && groupIndex >= 0) return mol;
  return { ...mol, groups };
}

export function removeGroup(mol: Molecule, groupIndex: number): Molecule {
  return { ...mol, groups: mol.groups.filter((_, i) => i !== groupIndex) };
}

export function renameGroup(mol: Molecule, groupIndex: number, name: string): Molecule {
  return { ...mol, groups: mol.groups.map((g, i) => (i === groupIndex ? { ...g, name: name.trim() || g.name } : g)) };
}

/** In Object mode a click on any atom of a group picks the whole group. */
export function expandToGroups(mol: Molecule, indices: number[]): number[] {
  const out = new Set<number>();
  for (const i of indices) {
    const g = groupOf(mol, i);
    if (g < 0) out.add(i);
    else for (const j of mol.groups[g].atoms) out.add(j);
  }
  return [...out];
}
